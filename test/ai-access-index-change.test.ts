import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";

const AI = ["GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "PerplexityBot", "CCBot", "meta-externalagent"];

type Row = { domain: string; robotsStatus: number | null; blocked: Record<string, boolean | undefined> };
type Saved = { rows: Row[] };

const answered = (row: Row): boolean => row.robotsStatus !== null && row.robotsStatus >= 200 && row.robotsStatus < 300;
const anyAi = (row: Row): boolean => AI.some((bot) => row.blocked[bot] === true);
const allAi = (row: Row): boolean => AI.every((bot) => row.blocked[bot] === true);

test("second measurement: the two saved runs give the figures the page prints", async () => {
  const nov = JSON.parse(await readFile("docs/ai-access-index/ai-access-index.json", "utf8")) as Saved;
  const dec = JSON.parse(await readFile("docs/ai-access-index/second-measurement/wave-2026-12.json", "utf8")) as Saved;
  const html = await readFile("docs/ai-access-index/second-measurement/index.html", "utf8");

  assert.equal(nov.rows.length, 300);
  assert.deepEqual(
    dec.rows.map((r) => r.domain),
    nov.rows.map((r) => r.domain),
    "the second run must ask the same 300 domains, in the same order",
  );

  const N = new Map<string, Row>(nov.rows.map((r) => [r.domain, r]));
  const D = new Map<string, Row>(dec.rows.map((r) => [r.domain, r]));
  const both = nov.rows.map((r) => r.domain).filter((d) => answered(N.get(d)!) && answered(D.get(d)!));
  assert.equal(both.length, 162);

  const changes: string[] = [];
  for (const d of both) {
    for (const bot of [...AI, "Googlebot", "baseline"]) {
      if (N.get(d)!.blocked[bot] !== D.get(d)!.blocked[bot]) changes.push(`${d} ${bot}`);
    }
  }
  assert.deepEqual(changes, ["amazonvideo.com ChatGPT-User"], "exactly one verdict changed");
  assert.equal(N.get("amazonvideo.com")!.blocked["ChatGPT-User"], true);
  assert.equal(D.get("amazonvideo.com")!.blocked["ChatGPT-User"], false);

  const blockedAny = (map: Map<string, Row>): number => both.filter((d) => anyAi(map.get(d)!)).length;
  const blockedAll = (map: Map<string, Row>): number => both.filter((d) => allAi(map.get(d)!)).length;
  assert.equal(blockedAny(N), 44);
  assert.equal(blockedAny(D), 44);
  assert.equal(blockedAll(N), 19);
  assert.equal(blockedAll(D), 19);
  assert.equal(nov.rows.filter(answered).length, 164);
  assert.equal(dec.rows.filter(answered).length, 164);

  assert.match(html, /data-figure="comparable">162</);
  assert.match(html, /data-figure="changed">1</);
  assert.match(html, /<tr><td>ChatGPT-User<\/td><td>22<\/td><td>21<\/td><\/tr>/);
  assert.match(html, /href="\.\.\/ai-access-index\.json"/);
  assert.match(html, /href="wave-2026-12\.json"/);
});

test("second measurement: the November page links it, and verify.mjs recomputes the figures", async () => {
  const page = await readFile("docs/ai-access-index/index.html", "utf8");
  assert.match(page, /href="\/botglass\/ai-access-index\/second-measurement\/"/);
  const out = execFileSync(process.execPath, ["docs/ai-access-index/second-measurement/verify.mjs"], { encoding: "utf8" });
  assert.match(out, /^ok: 162 comparable of 300; 1 changed \(amazonvideo\.com ChatGPT-User/);
});
