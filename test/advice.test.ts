import assert from "node:assert/strict";
import { test } from "node:test";
import { adviceForPage } from "../src/advice.js";
import type { Verdict } from "../src/types.js";
import { makePage } from "./build.js";

test("bots with the same cause share one instruction", () => {
  const page = makePage({
    verdicts: [
      ["GPTBot", "js-dependent"],
      ["ClaudeBot", "js-dependent"],
    ],
  });
  const advice = adviceForPage(page);
  assert.equal(advice.length, 1);
  assert.match(advice[0] as string, /GPTBot and ClaudeBot do not run JavaScript/);
  assert.match(advice[0] as string, /server-render/);
});

test("one bot reads as a singular sentence", () => {
  const page = makePage({ verdicts: [["ClaudeBot", "js-dependent"]] });
  assert.match(adviceForPage(page)[0] as string, /ClaudeBot does not run JavaScript/);
});

test("a robots block names the bot and the file to edit", () => {
  const page = makePage({ verdicts: [["CCBot", "robots-blocked"]] });
  const advice = adviceForPage(page);
  assert.match(advice[0] as string, /Allow CCBot in robots\.txt/);
});

test("a refusal carries the HTTP status the bot actually got", () => {
  const page = makePage({
    verdicts: [
      ["GPTBot", "ua-blocked"],
      ["ClaudeBot", "ua-blocked"],
    ],
    botStatuses: { GPTBot: 403, ClaudeBot: 403 },
  });
  const advice = adviceForPage(page);
  assert.match(advice[0] as string, /were refused with HTTP 403/);
  assert.match(advice[0] as string, /WAF/);
});

test("a mixed refusal names each HTTP status the crawlers actually got", () => {
  // www.theatlantic.com, 30 Dec 2026: four crawlers got HTTP 403 and
  // meta-externalagent HTTP 402 while a plain request got 403; 0.4.15 said
  // "5 crawlers were refused HTTP 403".
  const page = makePage({
    verdicts: [
      ["GPTBot", "error"],
      ["OAI-SearchBot", "error"],
      ["ChatGPT-User", "error"],
      ["Googlebot", "error"],
      ["meta-externalagent", "error"],
    ],
    botStatuses: {
      GPTBot: 403,
      "OAI-SearchBot": 403,
      "ChatGPT-User": 403,
      Googlebot: 403,
      "meta-externalagent": 402,
    },
    baselineStatus: 403,
  });
  const advice = adviceForPage(page);
  assert.match(advice[0] as string, /4 crawlers were refused HTTP 403/);
  assert.match(advice[0] as string, /meta-externalagent was refused HTTP 402/);
  assert.match(advice[0] as string, /a plain request \(no JavaScript\) got HTTP 403/);
});

test("a refusal with a different plain-request status names the plain request status, not \"the same\"", () => {
  // www.politico.com and www.tumblr.com, 2 Jan 2027: the crawlers got HTTP 402
  // or 406 while the plain request got HTTP 403; 0.4.16 said
  // "a plain request (no JavaScript) got the same".
  for (const code of [402, 406]) {
    const page = makePage({
      verdicts: [
        ["GPTBot", "error"],
        ["OAI-SearchBot", "error"],
        ["ChatGPT-User", "error"],
        ["ClaudeBot", "challenged"],
        ["Googlebot", "challenged"],
      ],
      botStatuses: { GPTBot: code, "OAI-SearchBot": code, "ChatGPT-User": code, ClaudeBot: 403, Googlebot: 403 },
      baselineStatus: 403,
      baselineMitigation: "Cloudflare challenge",
    });
    const advice = adviceForPage(page);
    assert.match(advice[0] as string, new RegExp(`3 crawlers were refused HTTP ${code}`));
    assert.match(advice[0] as string, /a plain request \(no JavaScript\) got HTTP 403\./);
    assert.doesNotMatch(advice[0] as string, /got the same/);
  }
});

test("Googlebot alone refused while the AI names are served is not a Google block", () => {
  // Seen on three German mid-caps on 14 Dec: a Googlebot-named request got 403
  // while GPTBot, OAI-SearchBot, ChatGPT-User and ClaudeBot all got the page.
  // A site blocking Google would be the other way round; the CDN verifies.
  const page = makePage({
    verdicts: [
      ["GPTBot", "ok"],
      ["OAI-SearchBot", "ok"],
      ["ChatGPT-User", "ok"],
      ["ClaudeBot", "ok"],
      ["Googlebot", "ua-blocked"],
    ],
    botStatuses: { Googlebot: 403 },
  });
  const advice = adviceForPage(page);
  assert.equal(advice.length, 1);
  assert.match(advice[0] as string, /most CDNs verify Googlebot by address/);
  assert.match(advice[0] as string, /Search Console/);
  assert.doesNotMatch(advice[0] as string, /check WAF\/CDN bot rules/);
  assert.ok((advice[0] as string).length <= 150, `too long for the terminal: ${(advice[0] as string).length}`);
});

test("Googlebot alone refused while the AI crawlers are only robots-blocked is still verification", () => {
  // www.tiktok.com, 1 Jan 2027: Googlebot got HTTP 403 while the seven AI
  // crawlers got HTTP 200 (robots-blocked). The warning called it CDN
  // verification of Googlebot and the fix line told the owner to check
  // WAF/CDN bot rules — the verdict was "ok" for none of the seven.
  const page = makePage({
    verdicts: [
      ["GPTBot", "robots-blocked"],
      ["OAI-SearchBot", "robots-blocked"],
      ["ChatGPT-User", "robots-blocked"],
      ["ClaudeBot", "robots-blocked"],
      ["PerplexityBot", "robots-blocked"],
      ["CCBot", "robots-blocked"],
      ["Googlebot", "ua-blocked"],
      ["meta-externalagent", "robots-blocked"],
    ],
    botStatuses: { Googlebot: 403 },
  });
  const advice = adviceForPage(page);
  assert.match(advice[0] as string, /most CDNs verify Googlebot by address/);
  assert.doesNotMatch(advice[0] as string, /check WAF\/CDN bot rules/);
});

test("Googlebot refused alongside an AI crawler stays a plain refusal", () => {
  const page = makePage({
    verdicts: [
      ["GPTBot", "ua-blocked"],
      ["Googlebot", "ua-blocked"],
    ],
    botStatuses: { GPTBot: 403, Googlebot: 403 },
  });
  const advice = adviceForPage(page);
  assert.match(advice[0] as string, /WAF\/CDN bot rules/);
});

test("cloaking advice says to serve the same text", () => {
  const page = makePage({ verdicts: [["PerplexityBot", "cloaked"]] });
  assert.match(adviceForPage(page)[0] as string, /same text a browser gets/);
});

test("a healthy page has no advice", () => {
  const page = makePage({ verdicts: [["GPTBot", "ok"]] });
  assert.deepEqual(adviceForPage(page), []);
});

test("thin pages get page-level advice even when the verdict is ok", () => {
  const page = makePage({ verdicts: [["GPTBot", "ok"]], baselineWords: 3, botWords: { GPTBot: 3 } });
  const advice = adviceForPage(page);
  assert.equal(advice.length, 1);
  assert.match(advice[0] as string, /Only 3 words of text/);
});

test("a shell to the browser with a real page to crawlers gets no thin-page advice", () => {
  // www.instagram.com, 27 Dec 2026: 1-word shell to a plain browser request,
  // 122-word login page to every crawler. The advice would tell the owner to
  // server-render copy the crawlers already receive.
  const page = makePage({ verdicts: [["GPTBot", "ok"]], baselineWords: 1, botWords: { GPTBot: 122 } });
  assert.deepEqual(adviceForPage(page), []);
});

test("advice is capped at five lines so it stays readable", () => {
  const page = makePage({
    verdicts: [
      ["A", "js-dependent"],
      ["B", "robots-blocked"],
      ["C", "cloaked"],
      ["D", "ua-blocked"],
      ["E", "error"],
    ],
    botStatuses: { E: null },
    baselineWords: 1,
    jsOnly: { renderedWords: 100, rawWords: 5, missingWords: 90, ratio: 0.9, sample: [] },
  });
  const advice = adviceForPage(page);
  assert.equal(advice.length, 5);
  assert.match(advice[0] as string, /request failed/);
  assert.match(advice[4] as string, /not run JavaScript/);
});

test("a refusal served to crawler and browser alike is called bot management", () => {
  const page = makePage({
    verdicts: [["GPTBot", "error"]],
    botStatuses: { GPTBot: 403 },
    baselineStatus: 403,
    mitigations: { GPTBot: "Cloudflare challenge" },
  });
  const advice = adviceForPage(page);
  assert.match(advice[0] as string, /GPTBot was refused HTTP 403 by Cloudflare challenge/);
  assert.match(advice[0] as string, /bot rules/);
  assert.doesNotMatch(advice.join(" "), /TLS/);
});

test("an Imperva block page served to everyone is advice about the edge, not the page's copy", () => {
  // www.boehringer-ingelheim.com, 31 Dec 2026: HTTP 200 from the edge with a
  // 6-word incident page; the crawler rows are errors, and advice must not
  // say the plain request loads the page or that the copy is server-side.
  const page = makePage({
    verdicts: [["GPTBot", "error"], ["ClaudeBot", "error"]],
    botWords: { GPTBot: 6, ClaudeBot: 6 },
    baselineWords: 6,
    baselineMitigation: "Imperva block",
    mitigations: { GPTBot: "Imperva block", ClaudeBot: "Imperva block" },
  });
  const advice = adviceForPage(page);
  assert.equal(advice.length, 1);
  assert.match(advice[0] as string, /Imperva's block page too \(HTTP 200\)/);
  assert.doesNotMatch(advice[0] as string, /plain request loads the page/);
  assert.doesNotMatch(advice.join(" "), /put the page's main copy in the server response/);
});

test("an Akamai reference error page served to everyone is advice about the edge, not the page's copy", () => {
  // www.rakuten.co.jp, 1 Jan 2027: HTTP 200 from AkamaiNetStorage with a bare
  // "Reference  #18.…" line where the page should be.
  const page = makePage({
    verdicts: [["GPTBot", "error"], ["ClaudeBot", "error"]],
    botWords: { GPTBot: 9, ClaudeBot: 9 },
    baselineWords: 9,
    baselineMitigation: "Akamai reference error",
    mitigations: { GPTBot: "Akamai reference error", ClaudeBot: "Akamai reference error" },
  });
  const advice = adviceForPage(page);
  assert.equal(advice.length, 1);
  assert.match(advice[0] as string, /an Akamai reference error page too \(HTTP 200\)/);
  assert.doesNotMatch(advice.join(" "), /put the page's main copy in the server response/);
});

test("an Imperva block page served only to a crawler names the product and the edge", () => {
  const page = makePage({
    verdicts: [["GPTBot", "ua-blocked"]],
    botWords: { GPTBot: 6 },
    mitigations: { GPTBot: "Imperva block" },
  });
  const advice = adviceForPage(page);
  assert.match(advice[0] as string, /met the Imperva block page instead of the content/);
  assert.match(advice[0] as string, /bot rules/);
});

test("a 429 that names a blocker is bot protection, not rate limiting", () => {
  const page = makePage({
    verdicts: [["GPTBot", "error"], ["ClaudeBot", "error"]],
    botStatuses: { GPTBot: 429, ClaudeBot: 429 },
    baselineStatus: 429,
    mitigations: { GPTBot: "Vercel challenge", ClaudeBot: "Vercel challenge" },
  });
  const advice = adviceForPage(page);
  assert.match(advice[0] as string, /refused HTTP 429 by Vercel challenge/);
  assert.match(advice[0] as string, /bot rules/);
  assert.doesNotMatch(advice[0] as string, /rate limits/);
});

test("a 429 to everyone is advice about rate limiting, not about the page", () => {
  const page = makePage({
    verdicts: [["GPTBot", "error"], ["ClaudeBot", "error"]],
    botStatuses: { GPTBot: 429, ClaudeBot: 429 },
    baselineStatus: 429,
  });
  const advice = adviceForPage(page);
  assert.match(advice[0] as string, /HTTP 429/);
  assert.match(advice[0] as string, /rate limits/);
  assert.doesNotMatch(advice.join(" "), /TLS/);
});

test("an error only the crawler got is not blamed on the browser", () => {
  const page = makePage({
    verdicts: [["GPTBot", "error"]],
    botStatuses: { GPTBot: 500 },
    baselineStatus: 200,
  });
  const advice = adviceForPage(page);
  assert.match(advice[0] as string, /HTTP 500 while a plain request loads the page/);
});

test("a refusal code of the site's own reaches the reader as a block", () => {
  const page = makePage({
    verdicts: [["GPTBot", "ua-blocked"]],
    botStatuses: { GPTBot: 471 },
    baselineStatus: 200,
  });
  const advice = adviceForPage(page);
  assert.match(advice[0] as string, /refused with HTTP 471/);
  assert.match(advice[0] as string, /bot rules/);
  assert.doesNotMatch(advice.join(" "), /TLS/);
});

test("a 401 to everyone is advice about authentication, not about bots", () => {
  const page = makePage({
    verdicts: [["GPTBot", "error"]],
    botStatuses: { GPTBot: 401 },
    baselineStatus: 401,
  });
  assert.match(adviceForPage(page)[0] as string, /Check authentication at your edge/);
});

/**
 * `botglass <url>` prints only the first fix line, cut at 150 characters. An
 * instruction that loses its verb to that cut is not a fix line, so the refusal
 * advice has to fit inside the budget it is printed in.
 */
test("the refusal fix fits the 150-character budget it is printed in", () => {
  const EIGHT = ["GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "PerplexityBot", "CCBot", "Googlebot", "meta-externalagent"];
  const shapes = [
    [["GPTBot", "error"]] as Array<[string, Verdict]>,
    [
      ["GPTBot", "error"],
      ["ClaudeBot", "error"],
      ["PerplexityBot", "error"],
      ["CCBot", "error"],
    ] as Array<[string, Verdict]>,
    EIGHT.map((b) => [b, "error"] as [string, Verdict]),
  ];
  for (const verdicts of shapes) {
    const advice = adviceForPage(
      makePage({
        verdicts,
        botStatuses: Object.fromEntries(verdicts.map(([name]) => [name, 403])),
        baselineStatus: 403,
        mitigations: Object.fromEntries(verdicts.map(([name]) => [name, "Cloudflare challenge"])),
      }),
    );
    assert.ok(advice.length >= 1, "expected a fix line");
    assert.ok(
      (advice[0] ?? "").length <= 150,
      `too long for the terminal: ${(advice[0] ?? "").length} chars — ${advice[0]}`,
    );
  }
});

test("more than four bots collapse to a count", () => {
  const page = makePage({
    verdicts: [
      ["GPTBot", "js-dependent"],
      ["OAI-SearchBot", "js-dependent"],
      ["ChatGPT-User", "js-dependent"],
      ["ClaudeBot", "js-dependent"],
      ["PerplexityBot", "js-dependent"],
    ],
  });
  assert.match(adviceForPage(page)[0] as string, /^5 crawlers do not run JavaScript/);
});

test("Googlebot's js-dependent row is not told it does not run JavaScript", () => {
  // www.dw.com, 30 Dec 2026: the INFO line in the same report says Googlebot
  // renders JavaScript before indexing; the fix line said the opposite.
  const page = makePage({ verdicts: [["Googlebot", "js-dependent"]] });
  const advice = adviceForPage(page).join("\n");
  assert.doesNotMatch(advice, /Googlebot does not run JavaScript/);
  assert.match(advice, /Googlebot renders JavaScript before indexing/);
});

test("a mixed js-dependent list keeps Googlebot out of the does-not-run line", () => {
  const page = makePage({
    verdicts: [
      ["GPTBot", "js-dependent"],
      ["Googlebot", "js-dependent"],
    ],
  });
  const advice = adviceForPage(page);
  assert.match(advice[0] as string, /^GPTBot does not run JavaScript/);
  assert.match(advice.join("\n"), /Googlebot renders JavaScript before indexing/);
  assert.doesNotMatch(advice.join("\n"), /GPTBot and Googlebot do not run JavaScript/);
});

/**
 * A fetch that never arrived measured nothing. Telling a site owner to move copy
 * out of a script when their server stopped answering halfway is advice about a
 * page nobody saw.
 */
test("a failed fetch does not produce thin-page advice", () => {
  const page = makePage({
    httpStatus: 200,
    baselineStatus: null,
    baselineWords: 0,
    verdicts: [["GPTBot", "error"]],
    botStatuses: { GPTBot: null },
  });
  const advice = adviceForPage(page);
  assert.doesNotMatch(advice.join("\n"), /put the page's main copy/);
  assert.match(advice.join("\n"), /request failed/i);
});

test("the failure reason travels into the fix line", () => {
  const page = makePage({
    httpStatus: 200,
    baselineStatus: null,
    baselineWords: 0,
    verdicts: [["GPTBot", "error"]],
    botStatuses: { GPTBot: null },
  });
  page.baseline.error = "the TLS certificate is not trusted (self-signed or missing its issuer)";
  const advice = adviceForPage(page).join("\n");
  assert.match(advice, /TLS certificate is not trusted/);
});

/**
 * Headers arriving is not the page arriving. A server that sends 200 and then
 * stalls mid-body has failed the fetch, and the fix line must say so rather
 * than blaming the edge for a page the browser never got either.
 */
/**
 * ebay.de answers crawlers by dropping the HTTP/2 stream. 0.4.12 pasted the raw
 * code into the verdict and then told the owner to "fix reachability, TLS or the
 * redirect chain" — three things that were not wrong.
 */
test("a dropped HTTP/2 stream is named, and TLS is not blamed", () => {
  const page = makePage({
    verdicts: [["GPTBot", "error"]],
    botStatuses: { GPTBot: null },
    botErrors: {
      GPTBot:
        "the connection was closed mid-response (HTTP/2 stream error): something in front of the origin dropped it",
    },
  });
  const advice = adviceForPage(page).join("\n");
  assert.match(advice, /closed mid-response/);
  assert.match(advice, /bot rules and HTTP\/2 handling/);
  assert.doesNotMatch(advice, /TLS|redirect chain/);
});

test("a bot whose body never finished is a failed request, not an HTTP answer", () => {
  const page = makePage({
    httpStatus: 200,
    baselineStatus: null,
    baselineWords: 0,
    verdicts: [["GPTBot", "error"]],
    botStatuses: { GPTBot: 200 },
  });
  page.bots[0]!.error = "no answer within 1s";
  const advice = adviceForPage(page).join("\n");
  assert.match(advice, /GPTBot could not be measured: no answer within 1s/);
  assert.match(advice, /did not answer in time/, "a timeout is not blamed on TLS or a redirect chain");
  assert.doesNotMatch(advice, /got HTTP 200 while a browser loads/);
});

test("failed rows with different causes get one line each, not the first cause for all", () => {
  // www.adidas.de, 29 Dec 2026: six crawlers timed out while meta-externalagent
  // lost the HTTP/2 stream. 0.4.15 named all seven "no answer within 15s".
  const page = makePage({
    verdicts: [
      ["GPTBot", "error"],
      ["ClaudeBot", "error"],
      ["meta-externalagent", "error"],
    ],
    botStatuses: { GPTBot: null, ClaudeBot: null, "meta-externalagent": null },
    botErrors: {
      GPTBot: "no answer within 15s",
      ClaudeBot: "no answer within 15s",
      "meta-externalagent": "the connection was closed mid-response (HTTP/2 stream error)",
    },
  });
  const lines = adviceForPage(page);
  const timeout = lines.find((line) => /no answer within 15s/.test(line)) ?? "";
  const dropped = lines.find((line) => /closed mid-response/.test(line)) ?? "";
  assert.match(timeout, /2 crawlers could not be measured: no answer within 15s/);
  assert.doesNotMatch(timeout, /meta-externalagent/);
  assert.match(dropped, /meta-externalagent could not be measured: the connection was closed mid-response/);
  assert.match(dropped, /bot rules and HTTP\/2 handling/);
  assert.doesNotMatch(dropped, /did not answer in time/);
});
