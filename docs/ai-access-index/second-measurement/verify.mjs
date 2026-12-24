// Recomputes every figure published on this page from the two JSON files and fails if one stops
// following. Run: node verify.mjs   (exit 0 = every figure matches, exit 1 = at least one does not)

import fs from 'node:fs';
import path from 'node:path';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const nov = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'ai-access-index.json'), 'utf8'));
const dec = JSON.parse(fs.readFileSync(path.join(HERE, 'wave-2026-12.json'), 'utf8'));

const AI = ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'PerplexityBot', 'CCBot', 'meta-externalagent'];
const ok = (row) => row.robotsStatus >= 200 && row.robotsStatus < 300;
const pct = (n, d) => ((100 * n) / d).toFixed(1);

const N = new Map(nov.rows.map((r) => [r.domain, r]));
const D = new Map(dec.rows.map((r) => [r.domain, r]));
if (nov.rows.length !== dec.rows.length) throw new Error(`row counts differ: ${nov.rows.length} vs ${dec.rows.length}`);
for (const domain of N.keys()) if (!D.has(domain)) throw new Error(`domain missing from December run: ${domain}`);

const both = [...N.keys()].filter((d) => ok(N.get(d)) && ok(D.get(d)));
const lost = [...N.keys()].filter((d) => ok(N.get(d)) && !ok(D.get(d)));
const gained = [...N.keys()].filter((d) => !ok(N.get(d)) && ok(D.get(d)));

const changes = [];
for (const d of both) {
  for (const bot of [...AI, 'Googlebot', 'baseline']) {
    const a = N.get(d).blocked[bot];
    const b = D.get(d).blocked[bot];
    if (a !== b) changes.push(`${d} ${bot}: ${a} -> ${b}`);
  }
}
const count = (map, set, test) => set.filter((d) => test(map.get(d))).length;
const anyAi = (r) => AI.some((b) => r.blocked[b] === true);
const allAi = (r) => AI.every((r2) => r.blocked[r2] === true);

const computed = {
  comparable: both.length,
  changed: new Set(changes.map((c) => c.split(' ')[0])).size,
  any: count(D, both, anyAi),
  all: count(D, both, allAi),
  anyNov: count(N, both, anyAi),
  allNov: count(N, both, allAi),
  answeredNov: count(N, [...N.keys()], ok),
  answeredDec: count(D, [...D.keys()], ok),
  anyAnsweredNov: count(N, [...N.keys()].filter((d) => ok(N.get(d))), anyAi),
  anyAnsweredDec: count(D, [...D.keys()].filter((d) => ok(D.get(d))), anyAi),
};

const problems = [];
if (computed.any !== computed.anyNov) problems.push(`any-blocked differs between dates: ${computed.anyNov} vs ${computed.any}`);
if (computed.all !== computed.allNov) problems.push(`all-blocked differs between dates: ${computed.allNov} vs ${computed.all}`);
if (computed.changed !== 1 || changes.length !== 1) problems.push(`expected exactly one changed verdict, found ${changes.join('; ')}`);

// the figures printed on the page, as data-figure attributes
const html = fs.readFileSync(path.join(HERE, 'index.html'), 'utf8');
const printed = Object.fromEntries([...html.matchAll(/data-figure="([a-z-]+)">(\d+)</g)].map((m) => [m[1], Number(m[2])]));
for (const [key, value] of Object.entries(printed)) {
  if (computed[key] === undefined) problems.push(`page prints ${key}, verifier does not compute it`);
  else if (computed[key] !== value) problems.push(`${key}: page says ${value}, the two files give ${computed[key]}`);
}

// the per-crawler table: one row per crawler, both dates
for (const bot of AI) {
  const a = count(N, both, (r) => r.blocked[bot] === true);
  const b = count(D, both, (r) => r.blocked[bot] === true);
  const row = `<tr><td>${bot}</td><td>${a}</td><td>${b}</td></tr>`;
  if (!html.includes(row)) problems.push(`table row missing or wrong: ${row}`);
}

// the sentences that carry a number must carry the same one
const googlebot = [count(N, both, (r) => r.blocked.Googlebot === true), count(D, both, (r) => r.blocked.Googlebot === true)];
const baseline = [count(N, both, (r) => r.blocked.baseline === true), count(D, both, (r) => r.blocked.baseline === true)];
if (googlebot[0] !== googlebot[1] || baseline[0] !== baseline[1]) problems.push(`Googlebot or browser baseline differs: ${googlebot} / ${baseline}`);
const claims = [
  `Googlebot was blocked by ${googlebot[0]} of the ${both.length} on both dates, and a plain browser name by ${baseline[0]} on both.`,
  `164 on 4 November and 164 on 24 December`,
  `${computed.anyAnsweredNov} (${pct(computed.anyAnsweredNov, computed.answeredNov)}%) blocked at least one AI crawler in November and ${computed.anyAnsweredDec} (${pct(computed.anyAnsweredDec, computed.answeredDec)}%) in December`,
];
for (const needle of claims) if (!html.includes(needle)) problems.push(`page is missing: "${needle}"`);
if (computed.answeredNov !== 164 || computed.answeredDec !== 164) problems.push(`answered counts moved: ${computed.answeredNov}/${computed.answeredDec}`);
if (lost.sort().join(',') !== 'meraki.com,nature.com' || gained.sort().join(',') !== 'ubuntu.com,webex.com')
  problems.push(`domains that answered on one date only changed: lost ${lost}, gained ${gained}`);

if (problems.length) {
  for (const p of problems) console.error('FAIL ' + p);
  process.exit(1);
}
console.log(
  `ok: ${both.length} comparable of ${nov.rows.length}; ${computed.changed} changed (${changes[0]}); any ${computed.any}, all ${computed.all}; answered ${computed.answeredNov}/${computed.answeredDec}`,
);
