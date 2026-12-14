// Recomputes every figure published on this page from rows.csv, and fails if one stops following.
// Run: node verify.mjs   (exit 0 = every figure matches, exit 1 = at least one does not)

import fs from 'node:fs';
import path from 'node:path';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const rows = fs
  .readFileSync(path.join(HERE, 'rows.csv'), 'utf8')
  .trim()
  .split('\n')
  .slice(1)
  .map((line) => {
    // company names contain commas only inside quotes, which none of the samples do; reject loudly if they do
    const parts = line.split(',');
    if (parts.length !== 14) throw new Error(`row has ${parts.length} fields: ${line.slice(0, 80)}`);
    const [
      domain,
      company,
      sample,
      measured_at,
      browser_outcome,
      browser_status,
      gptbot_outcome,
      gptbot_status,
      gptbot_error,
      curl_outcome,
      curl_status,
      curl_error,
      verdict,
      repeat_pass,
    ] = parts;
    return { domain, company, sample, measured_at, browser_outcome, browser_status, gptbot_outcome, gptbot_status, gptbot_error, curl_outcome, curl_status, curl_error, verdict, repeat_pass };
  });

const pct = (n, d) => String(Math.round((100 * n) / d));
const all = (v) => rows.filter((r) => r.verdict === v);
const refusedAi = [...all('ai-name-refused'), ...all('any-script-refused')];
const repeated = refusedAi.filter((r) => r.repeat_pass === 'same');
const inverse = all('ai-served-script-refused');

const computed = {
  measured: rows.length,
  'browser-served': rows.filter((r) => r.verdict !== 'browser-not-served').length,
  'refused-ai': refusedAi.length,
  'ai-name': all('ai-name-refused').length,
  aiNamePct: pct(all('ai-name-refused').length, refusedAi.length),
  anyScript: all('any-script-refused').length,
  repeated: repeated.length,
  repeatedAiName: repeated.filter((r) => r.verdict === 'ai-name-refused').length,
  repeatedAnyScript: repeated.filter((r) => r.verdict === 'any-script-refused').length,
  anyRefused: all('any-script-refused').filter((r) => r.curl_outcome === 'refused').length,
  anyDropped: all('any-script-refused').filter((r) => r.curl_outcome === 'dropped').length,
  anyChallenged: all('any-script-refused').filter((r) => r.curl_outcome === 'challenged').length,
  inverse: inverse.length,
  inverseRepeated: inverse.filter((r) => r.repeat_pass === 'same').length,
  browserChallenged: rows.filter((r) => r.browser_outcome === 'challenged').length,
};

// every verdict must describe the row it sits on
for (const r of rows) {
  const b = r.browser_outcome;
  const g = r.gptbot_outcome;
  const c = r.curl_outcome;
  const expected =
    b !== 'served'
      ? 'browser-not-served'
      : g !== 'served' && c === 'served'
        ? 'ai-name-refused'
        : g !== 'served' && c !== 'served'
          ? 'any-script-refused'
          : g === 'served' && c !== 'served'
            ? 'ai-served-script-refused'
            : 'all-three-served';
  if (expected !== r.verdict) throw new Error(`${r.domain}: verdict ${r.verdict} does not follow from its outcomes (${expected})`);
  if (r.repeat_pass !== 'same' && r.repeat_pass !== 'changed' && r.repeat_pass !== 'not-repeated')
    throw new Error(`${r.domain}: repeat_pass "${r.repeat_pass}"`);
}

// the figures printed on the page, as data-figure attributes
const html = fs.readFileSync(path.join(HERE, 'index.html'), 'utf8');
const printed = Object.fromEntries([...html.matchAll(/data-figure="([a-z-]+)">(\d+)</g)].map((m) => [m[1], Number(m[2])]));
const problems = [];
for (const [key, value] of Object.entries(printed)) {
  if (computed[key] === undefined) problems.push(`page prints ${key}, verifier does not compute it`);
  else if (computed[key] !== value) problems.push(`${key}: page says ${value}, rows.csv gives ${computed[key]}`);
}

// the sentences that carry a number must carry the same one
const claims = [
  `${computed['ai-name']} of the ${computed['refused-ai']} companies that refused`,
  `The other ${computed.anyScript} did not serve it either: ${computed.anyRefused} with a refusal status, ${computed.anyDropped} by dropping the connection, ${computed.anyChallenged} with a challenge page`,
  `${computed.repeated} of ${computed['refused-ai']} behaved the same way`,
];
for (const needle of claims) if (!html.includes(needle)) problems.push(`page is missing: "${needle}"`);
const splitLine = `in that repeated set ${computed.repeatedAiName} refused the name and ${computed.repeatedAnyScript} refused every script`;
if (!html.includes(splitLine)) problems.push(`page is missing: "${splitLine}"`);
const inverseLine = `${computed.inverseRepeated} of ${computed.inverse} repeated in the second pass`;
if (!html.includes(inverseLine)) problems.push(`page is missing: "${inverseLine}"`);

if (problems.length) {
  for (const p of problems) console.error('FAIL ' + p);
  process.exit(1);
}
console.log(
  `ok: ${computed.measured} rows; browser-served ${computed['browser-served']}, refused AI ${computed['refused-ai']} (${computed['ai-name']} by name / ${computed.anyScript} every script), repeated ${computed.repeated}, inverse ${computed.inverse}`,
);
