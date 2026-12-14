// The missing control client for the AI Access Index.
// One address, one URL, three requests at the same moment:
//   1. browser   — a desktop Chrome user agent with browser headers
//   2. gptbot    — the same headers, user agent GPTBot/1.2
//   3. curl      — the same headers, user agent curl/8.4.0 (a plain HTTP client)
// What it measures: whether a refusal is about the *name* or about *being a script*.
// What it cannot measure: what OpenAI's own crawlers receive from OpenAI's own addresses.
//
// Resumable: appends one JSON line per domain to rows.jsonl and skips what is already there.

import fs from 'node:fs';
import path from 'node:path';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const OUT = path.join(HERE, process.env.OUT_FILE ?? 'rows.jsonl');
const DOMAINS_FILE = process.env.DOMAINS_FILE ?? 'domains.csv';
const BUDGET_MS = Number(process.env.BUDGET_MS ?? 500000);
const CONCURRENCY = Number(process.env.CONCURRENCY ?? 3);

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const GPTBOT_UA =
  'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)';
const CURL_UA = 'curl/8.4.0';

const HEADERS = {
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'accept-language': 'en-US,en;q=0.9',
  'cache-control': 'no-cache',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function classOf(status, bodyHead, headers) {
  if (status === 0) return 'unreachable';
  const text = (bodyHead || '').toLowerCase();
  const isChallenge =
    headers['cf-mitigated'] === 'challenge' ||
    /just a moment|attention required|enable javascript and cookies|checking your browser|_cf_chl|akamai bot manager|captcha/.test(
      text,
    );
  if (isChallenge) return 'challenge';
  if (status >= 200 && status < 400) return 'served';
  return `refused-${status}`;
}

async function once(url, ua) {
  const started = Date.now();
  try {
    const res = await fetch(url, {
      headers: { ...HEADERS, 'user-agent': ua },
      redirect: 'follow',
      signal: AbortSignal.timeout(15000),
    });
    const buf = await res.arrayBuffer();
    const head = new TextDecoder('utf-8', { fatal: false }).decode(buf.slice(0, 4096));
    const hdrs = {};
    for (const [k, v] of res.headers) hdrs[k.toLowerCase()] = v;
    return {
      status: res.status,
      final_url: res.url,
      bytes: buf.byteLength,
      content_type: hdrs['content-type'] ?? null,
      class: classOf(res.status, head, hdrs),
      ms: Date.now() - started,
    };
  } catch (err) {
    const code = err?.cause?.code ?? err?.code ?? err?.name ?? 'error';
    return { status: 0, error: String(code), class: 'unreachable', ms: Date.now() - started };
  }
}

async function measureDomain(domain) {
  let scheme = 'https://';
  const ask = () =>
    Promise.all([
      once(scheme + domain + '/', BROWSER_UA),
      once(scheme + domain + '/', GPTBOT_UA),
      once(scheme + domain + '/', CURL_UA),
    ]);
  let [browser, gptbot, curl] = await ask();
  if (browser.status === 0 && gptbot.status === 0 && curl.status === 0) {
    scheme = 'http://';
    [browser, gptbot, curl] = await ask();
  }
  return { domain, scheme, browser, gptbot, curl };
}

const done = new Set();
if (fs.existsSync(OUT)) {
  for (const line of fs.readFileSync(OUT, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line);
      if (row.ok) done.add(row.domain);
    } catch {}
  }
}

const csv = fs.readFileSync(path.join(HERE, DOMAINS_FILE), 'utf8').trim().split('\n').slice(1);
const domains = csv.map((l) => l.split(',')[0].trim()).filter(Boolean);
const todo = domains.filter((d) => !done.has(d));
const t0 = Date.now();
let written = 0;
let index = 0;

async function worker() {
  while (true) {
    if (Date.now() - t0 > BUDGET_MS) return;
    const i = index++;
    if (i >= todo.length) return;
    const domain = todo[i];
    const row = { ok: true, measured_at: new Date().toISOString(), ...(await measureDomain(domain)) };
    fs.appendFileSync(OUT, JSON.stringify(row) + '\n');
    written += 1;
    await sleep(150);
  }
}

await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
console.log(`done: ${written} new, ${done.size + written} total of ${domains.length}`);

process.exit(0);
