import { test } from "node:test";
import assert from "node:assert/strict";
import { cardHtml, headline, stampOf } from "../src/card.js";
import type { PageReport, RunReport, Verdict } from "../src/types.js";
import { makeBot } from "./build.js";

function page(verdicts: Array<[string, Verdict]>, options: { url?: string; httpStatus?: number } = {}): PageReport {
  const bots = verdicts.map(([name]) => makeBot(name, 200, 463));
  return {
    url: options.url ?? "https://example.com/",
    fetchedAt: "2026-11-29T19:05:00.000Z",
    httpStatus: options.httpStatus ?? 200,
    robotsUrl: "https://example.com/robots.txt",
    robotsStatus: 200,
    baseline: makeBot("baseline", 200, 463),
    control: null,
    bots,
    render: null,
    jsOnly: null,
    verdicts: verdicts.map(([bot, verdict]) => ({ bot, verdict, reason: `${verdict} reason`, confidence: "measured" })),
    findings: [],
    usage: { signals: [], trainAi: null, source: null, malformed: [], unknownCategories: [] },
    advice: [],
  };
}

function run(p: PageReport): RunReport {
  return {
    tool: "botglass",
    version: "0.4.4",
    schemaVersion: 1,
    startedAt: "2026-11-29T19:05:00.000Z",
    finishedAt: "2026-11-29T19:05:02.000Z",
    pages: [p],
    options: {
      render: false,
      maxPages: 10,
      timeoutMs: 15000,
      concurrency: 1,
      checkRobots: true,
      failOn: [],
      maxJsOnly: null,
      bots: [],
    },
    counts: { ok: 0, "js-dependent": 0, "ua-generic": 0, cloaked: 0, challenged: 0, "robots-blocked": 0, "ua-blocked": 0, error: 0 },
    gate: { failed: false, reasons: [] },
    warnings: [],
  };
}

const EIGHT = ["GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "PerplexityBot", "CCBot", "Googlebot", "meta-externalagent"];

test("the card prints the numbers the run measured, and the caveat that bounds them", () => {
  const p = page(EIGHT.map((bot) => [bot, "ok"] as [string, Verdict]));
  const html = cardHtml(run(p), p, { theme: "light" });
  assert.match(html, /Eight crawlers asked for the page\./);
  assert.doesNotMatch(html, /AI crawlers/, "Googlebot and CCBot are in every run and are not AI crawlers");
  assert.match(html, /Eight got the words, not an empty shell\./);
  assert.match(html, /8 of 8 served/);
  assert.match(html, /463 words in the raw HTML/);
  assert.match(html, /browser render not measured \(--render\)/);
  assert.match(html, /robots\.txt excludes none of them/);
  assert.match(html, /user agent, not its IP range/);
  assert.match(html, /Checked 29 Nov 2026, 19:05 UTC/);
  for (const bot of EIGHT) assert.match(html, new RegExp(bot));
});

test("the card never gains a script, an external asset or a link", () => {
  const p = page(EIGHT.map((bot) => [bot, "ok"] as [string, Verdict]));
  const html = cardHtml(run(p), p, { theme: "dark" });
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, /<img/i);
  assert.doesNotMatch(html, /(href|src)=/i, "an image of a report must not carry links or load anything");
});

test("a page some crawlers cannot read says how many, and why", () => {
  const verdicts: Array<[string, Verdict]> = [
    ["GPTBot", "ok"],
    ["OAI-SearchBot", "ok"],
    ["ChatGPT-User", "ok"],
    ["ClaudeBot", "robots-blocked"],
    ["PerplexityBot", "robots-blocked"],
    ["CCBot", "robots-blocked"],
    ["Googlebot", "robots-blocked"],
    ["meta-externalagent", "robots-blocked"],
  ];
  const p = page(verdicts);
  const html = cardHtml(run(p), p, { theme: "light" });
  assert.match(html, /Three got the words\. Five did not\./);
  assert.match(html, /3 of 8 served/);
  assert.match(html, /5 robots-blocked/);
});

test("a page that answered an error to everyone is not dressed up as a result", () => {
  const p = page(EIGHT.map((bot) => [bot, "error"] as [string, Verdict]), { httpStatus: 403 });
  const html = cardHtml(run(p), p, { theme: "light" });
  assert.match(html, /The page answered HTTP 403\. No crawler saw a page at all\./);
  assert.match(html, /0 of 8 served/);
  assert.doesNotMatch(html, /got the words/);
});

test("a single crawler reads as one, not as a crowd", () => {
  const p = page([["GPTBot", "ok"]]);
  const { lead, emph } = headline(run(p), p);
  assert.equal(lead, "One crawler asked for the page.");
  assert.equal(emph, "One got the words, not an empty shell.");
});

test("the URL is escaped, not trusted", () => {
  const url = 'https://example.com/?a=1&b="2"<x>';
  const p = page([["GPTBot", "ok"]], { url });
  const html = cardHtml(run(p), p, { theme: "light" });
  assert.doesNotMatch(html, /<x>/);
  assert.match(html, /&amp;b=&quot;2&quot;&lt;x&gt;/);
});

test("the stamp is the fetch time in UTC, never the run's own clock", () => {
  assert.equal(stampOf("2026-11-29T19:05:00.000Z"), "29 Nov 2026, 19:05 UTC");
  assert.equal(stampOf("2026-01-02T00:00:00.000Z"), "2 Jan 2026, 00:00 UTC");
  assert.equal(stampOf("not a date"), "unknown time");
});
