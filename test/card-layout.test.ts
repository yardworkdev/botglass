/**
 * The card's only hard layout rule: it must be one image, 1200×630, with
 * everything on it — including the caveat at the bottom, which is the sentence
 * that keeps the picture honest. A card whose footer is clipped is worse than
 * no card, so the height is measured in a real browser, not eyeballed.
 *
 * Skipped, with a reason, when Playwright or a Chromium is not available: the
 * rest of the suite has to pass without a browser installed.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { cardHtml } from "../src/card.js";
import type { PageReport, RunReport, Verdict } from "../src/types.js";
import { makeBot } from "./build.js";

const NAMES = ["GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "PerplexityBot", "CCBot", "Googlebot", "meta-externalagent"];

function sample(verdict: Verdict): { page: PageReport; run: RunReport } {
  const page: PageReport = {
    url: "https://www.example-with-a-long-path.com/de/knowledge-base/a-rather-long-article-slug-for-wrapping",
    fetchedAt: "2026-11-29T19:05:00.000Z",
    httpStatus: 200,
    robotsUrl: "https://example.com/robots.txt",
    robotsStatus: 200,
    baseline: makeBot("baseline", 200, 463),
    control: null,
    bots: NAMES.map((name) => makeBot(name, 200, 463)),
    render: null,
    jsOnly: { renderedWords: 441, rawWords: 463, missingWords: 0, ratio: 0, sample: [] },
    verdicts: NAMES.map((bot) => ({ bot, verdict, reason: `${verdict} reason`, confidence: "measured" })),
    findings: [],
    usage: { signals: [], trainAi: null, source: null, malformed: [], unknownCategories: [] },
    advice: [],
  };
  return {
    page,
    run: {
      tool: "botglass",
      version: "0.4.4",
      schemaVersion: 1,
      startedAt: page.fetchedAt,
      finishedAt: page.fetchedAt,
      pages: [page],
      options: { render: true, maxPages: 1, timeoutMs: 15000, concurrency: 1, checkRobots: true, failOn: [], maxJsOnly: null, bots: [] },
      counts: { ok: 0, "js-dependent": 0, "ua-generic": 0, cloaked: 0, challenged: 0, "robots-blocked": 0, "ua-blocked": 0, error: 0 },
      gate: { failed: false, reasons: [] },
      warnings: [],
    },
  };
}

test("the card fits 1200x630 with its caveat inside the frame", async (t) => {
  const playwright = (await import("playwright").catch(() => null)) as {
    chromium: { launch(options?: Record<string, unknown>): Promise<any> };
  } | null;
  if (!playwright) {
    t.skip("playwright is not installed here");
    return;
  }
  let browser;
  try {
    browser = await playwright.chromium.launch({ args: ["--no-sandbox"] });
  } catch (err) {
    t.skip(`no chromium: ${err instanceof Error ? err.message : String(err)}`);
    return;
  }

  try {
    for (const theme of ["light", "dark"] as const) {
      for (const verdict of ["ok", "js-dependent", "robots-blocked"] as const) {
        const { page, run } = sample(verdict);
        const tab = await browser.newPage({ viewport: { width: 1200, height: 630 } });
        await tab.goto(`data:text/html;charset=utf-8,${encodeURIComponent(cardHtml(run, page, { theme }))}`);
        const measured = (await tab.evaluate(() => {
          const footer = document.querySelector("footer");
          return {
            scrollHeight: document.body.scrollHeight,
            footerBottom: footer ? footer.getBoundingClientRect().bottom : -1,
            caveat: footer ? (footer.textContent ?? "") : "",
          };
        })) as { scrollHeight: number; footerBottom: number; caveat: string };
        await tab.close();

        assert.ok(
          measured.scrollHeight <= 630,
          `${theme}/${verdict}: the card is ${measured.scrollHeight}px tall, so the bottom is clipped`,
        );
        assert.ok(
          measured.footerBottom > 0 && measured.footerBottom <= 630,
          `${theme}/${verdict}: the caveat ends at ${measured.footerBottom}px, outside the 630px frame`,
        );
        assert.match(measured.caveat, /user agent, not its IP range/);
      }
    }
  } finally {
    await browser.close();
  }
});
