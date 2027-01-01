import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { auditUrl, collectFindings, decideVerdict } from "../src/audit.js";
import { BASELINE, BOTS, CONTROL, selectBots } from "../src/bots.js";
import type { BotResult, JsOnlyReport, RenderResult } from "../src/types.js";
import { makeBot } from "./build.js";
import { startFixture, type Fixture } from "./fixture.js";

let fixture: Fixture;

before(async () => {
  fixture = await startFixture();
});

after(async () => {
  await fixture.close();
});

const options = {
  timeoutMs: 5000,
  delayMs: 0,
  maxBodyBytes: 2_000_000,
  checkRobots: true,
};

const one = (name: string) => selectBots([name]);

test("a server-rendered page is ok for every crawler", async () => {
  const report = await auditUrl(`${fixture.base}/ssr`, BOTS, options);
  assert.equal(report.httpStatus, 200);
  assert.equal(report.baseline.wordCount > 40, true);
  assert.equal(report.verdicts.length, 8);
  for (const verdict of report.verdicts) {
    assert.equal(verdict.verdict, "ok", `${verdict.bot}: ${verdict.reason}`);
  }
  assert.equal(report.jsOnly, null);
});

test("robots.txt is reported per bot and disallowed paths are flagged", async () => {
  const blocked = await auditUrl(`${fixture.base}/secret`, one("GPTBot"), options);
  assert.equal(blocked.verdicts[0]?.verdict, "robots-blocked");
  assert.match(blocked.verdicts[0]?.reason ?? "", /Disallow: \/secret/);
  assert.equal(blocked.httpStatus, 200, "the page still loads, robots is a separate question");

  const allowed = await auditUrl(`${fixture.base}/secret`, one("PerplexityBot"), options);
  assert.equal(allowed.verdicts[0]?.verdict, "ok");

  const wildcard = await auditUrl(`${fixture.base}/private`, one("CCBot"), options);
  assert.equal(wildcard.verdicts[0]?.verdict, "robots-blocked");
});

test("a page stripped for every non-browser client is ua-generic, not cloaking", async () => {
  const report = await auditUrl(`${fixture.base}/ua-generic`, BOTS, options);
  assert.equal(report.baseline.wordCount > 100, true);
  assert.ok(report.control, "the control request ran");
  assert.equal(report.verdicts.length, 8);
  for (const verdict of report.verdicts) {
    assert.equal(verdict.verdict, "ua-generic", `${verdict.bot}: ${verdict.reason}`);
    assert.match(verdict.reason, /plain curl request/);
    assert.match(verdict.reason, new RegExp(String(report.baseline.wordCount)));
  }
  // The same measurement has to say out loud that the rule is not about the crawler.
  assert.ok(
    report.findings.some((f) => /not about these crawlers/.test(f.message)),
    report.findings.map((f) => f.message).join("\n"),
  );
  assert.match(report.advice.join(" "), /stripped page every non-browser client receives/);
});

test("a site that only strips the page for one crawler is still cloaked", async () => {
  const report = await auditUrl(`${fixture.base}/cloaked`, one("GPTBot"), options);
  const verdict = report.verdicts[0];
  assert.equal(verdict?.verdict, "cloaked", "curl gets the article, so this is a per-crawler difference");
  assert.doesNotMatch(verdict?.reason ?? "", /plain curl request/);
});

test("a bot-only 403 is ua-blocked, not a broken page", async () => {
  const report = await auditUrl(`${fixture.base}/blocked`, one("ClaudeBot"), options);
  assert.equal(report.httpStatus, 200);
  const verdict = report.verdicts[0];
  assert.equal(verdict?.verdict, "ua-blocked");
  assert.match(verdict?.reason ?? "", /HTTP 403/);
  assert.ok(
    report.findings.some((f) => /^ClaudeBot is refused by the server/.test(f.message)),
    "one crawler takes a singular verb",
  );
});

test("Googlebot alone refused while the AI names are served reads as verification", async () => {
  const report = await auditUrl(`${fixture.base}/google-only`, BOTS, options);
  const verdict = report.verdicts.find((v) => v.bot === "Googlebot");
  assert.equal(verdict?.verdict, "ua-blocked");
  const message = report.findings.map((f) => f.message).join("\n");
  assert.match(message, /CDN verification of Googlebot/);
  assert.doesNotMatch(message, /Check CDN\/WAF bot rules/);
});

test("a refusal code of the site's own is a refusal, not an outage", async () => {
  const report = await auditUrl(`${fixture.base}/odd-refusal`, one("GPTBot"), options);
  const verdict = report.verdicts[0];
  assert.equal(verdict?.verdict, "ua-blocked");
  assert.match(verdict?.reason ?? "", /HTTP 471/);
  assert.match(verdict?.reason ?? "", /not a standard refusal code/);
  assert.doesNotMatch(verdict?.reason ?? "", /the URL itself fails/);
  assert.match(report.advice.join(" "), /HTTP 471/);
  assert.doesNotMatch(report.advice.join(" "), /TLS/);
});

test("a 404 only the crawler gets is a block; a 404 for both is a missing page", async () => {
  const blocked = await auditUrl(`${fixture.base}/gone-for-bots`, one("GPTBot"), options);
  assert.equal(blocked.verdicts[0]?.verdict, "ua-blocked");
  assert.match(blocked.verdicts[0]?.reason ?? "", /HTTP 404/);

  const missing = await auditUrl(`${fixture.base}/nope`, one("GPTBot"), options);
  assert.equal(missing.verdicts[0]?.verdict, "error");
});

test("a 5xx for the crawler alone stays an error, not a block", async () => {
  const report = await auditUrl(`${fixture.base}/server-error`, one("GPTBot"), options);
  assert.equal(report.verdicts[0]?.verdict, "error");
  assert.match(report.verdicts[0]?.reason ?? "", /HTTP 503/);
});

test("a page that fails for browsers too is an error, not a bot problem", async () => {
  const report = await auditUrl(`${fixture.base}/nope`, one("GPTBot"), options);
  assert.equal(report.httpStatus, 404);
  assert.equal(report.verdicts[0]?.verdict, "error");
  assert.match(report.verdicts[0]?.reason ?? "", /does not exist at that address/);
});

/**
 * Regression: a site behind edge bot management answers 403 to the crawler *and*
 * to the plain browser, which used to be reported as "the URL itself fails" with
 * advice to fix reachability, TLS or the redirect chain. Nothing about the URL is
 * broken there, and the advice sent people off to check their certificates.
 * Seen live on medium.com, wsj.com and bloomberg.com on 2026-11-27.
 */
test("an edge that challenges crawler and browser alike is challenged, not ok", async () => {
  const report = await auditUrl(`${fixture.base}/challenge`, one("GPTBot"), options);
  const verdict = report.verdicts[0];
  assert.equal(verdict?.verdict, "challenged", "a challenge page is the gate, not the content");
  assert.equal(verdict?.confidence, "measured");
  assert.match(verdict?.reason ?? "", /Cloudflare challenge/);
  assert.match(verdict?.reason ?? "", /HTTP 403/);
  assert.doesNotMatch(verdict?.reason ?? "", /the URL itself fails/);

  const text = report.advice.join(" ");
  assert.match(text, /Cloudflare challenge/i);
  assert.match(text, /verified-bot rule/i, "the fix is an edge rule, not a rewrite");
  assert.doesNotMatch(text, /TLS/, "a 403 challenge is not a transport failure");
  assert.doesNotMatch(text, /reachability/);
  assert.doesNotMatch(text, /main copy in the server response/, "a gate's three words are not thin copy");
  assert.equal(
    report.findings.some((f) => /Thin pages are hard/.test(f.message)),
    false,
    "a challenge page is short by design, not a thin page",
  );
});

/**
 * Regression: a 403 to the plain request is the gate's page, not the site's
 * copy. The report already says nothing below is a content verdict, yet the
 * thin-page note fired on the refusal body's own words — seen live on
 * zeit.de (8 words) and bahn.de (17 words, Akamai denial) on 22 Dec 2026.
 */
test("a refusal to the plain request is not called a thin page", async () => {
  const report = await auditUrl(`${fixture.base}/refused`, one("GPTBot"), options);
  assert.equal(report.httpStatus, 403);
  const text = report.findings.map((f) => f.message).join("\n");
  assert.match(text, /Nothing below is a content verdict/);
  assert.doesNotMatch(text, /Thin pages are hard/, "the refusal body's words are not the site's copy");
  assert.doesNotMatch(text, /has no readable text at all/);
});

/**
 * Regression: after following redirects, a 3xx answer that survives has no
 * Location header; its body is a gate or a stub, never the page. faz.net
 * answered a plain browser request with 302 and a script-only body on
 * 25 Dec 2026 while serving the article to crawlers; 0.4.15 called that
 * "no readable text" and advised moving the copy out of a script.
 */
test("a redirect with no target is not called a page without readable text", async () => {
  const report = await auditUrl(`${fixture.base}/stuck-redirect`, one("GPTBot"), options);
  assert.equal(report.httpStatus, 302);
  const message = report.findings.map((f) => f.message).join("\n");
  assert.match(message, /ended at HTTP 302 instead of a page/);
  assert.doesNotMatch(message, /has no readable text at all/);
  assert.doesNotMatch(message, /Thin pages are hard/);
  assert.doesNotMatch(report.advice.join(" "), /put the page's main copy in the server response/);
});

/**
 * Regression: rows that failed to fetch are missing evidence, not clean.
 * kleinanzeigen.de dropped the connection for all eight crawlers on
 * 25 Dec 2026 while a plain request got the page; 0.4.15 ended the report
 * with "No crawler-visible problem found on this URL."
 */
test("failed crawler fetches are reported, never as no problem found", async () => {
  const report = await auditUrl(`${fixture.base}/dropped`, one("GPTBot"), options);
  assert.equal(report.verdicts[0]?.verdict, "error", report.verdicts[0]?.reason);
  const message = report.findings.map((f) => f.message).join("\n");
  assert.doesNotMatch(message, /No crawler-visible problem found/);
  assert.match(message, /GPTBot could not be measured:/);
});

test("a refusal with no edge signature is still a refusal, not an outage", async () => {
  const report = await auditUrl(`${fixture.base}/refused`, one("GPTBot"), options);
  assert.match(report.verdicts[0]?.reason ?? "", /HTTP 403/);
  assert.doesNotMatch(report.verdicts[0]?.reason ?? "", /the URL itself fails/);
  assert.match(report.advice.join(" "), /refus/i);
  assert.doesNotMatch(report.advice.join(" "), /TLS/);
});

test("a rate limit answered to everyone is reported as a rate limit", async () => {
  const report = await auditUrl(`${fixture.base}/busy`, one("GPTBot"), options);
  assert.match(report.verdicts[0]?.reason ?? "", /HTTP 429/);
  assert.match(report.advice.join(" "), /429|rate/i);
  assert.doesNotMatch(report.advice.join(" "), /TLS/);
});

test("a genuine transport failure still gets the transport advice", async () => {
  const report = await auditUrl(`http://127.0.0.1:1/unreachable`, one("GPTBot"), options);
  assert.equal(report.verdicts[0]?.verdict, "error");
  assert.match(report.advice.join(" "), /TLS|reachab/i);
});

test("bot-specific content is flagged as cloaked", async () => {
  const report = await auditUrl(`${fixture.base}/cloaked`, one("GPTBot"), options);
  const verdict = report.verdicts[0];
  assert.equal(verdict?.verdict, "cloaked");
  assert.equal(verdict?.confidence, "heuristic");
  assert.match(verdict?.reason ?? "", /% similar/);

  const honest = await auditUrl(`${fixture.base}/cloaked`, one("PerplexityBot"), options);
  assert.equal(honest.verdicts[0]?.verdict, "ok");
});

test("a JavaScript shell plus a renderer produces js-dependent", async () => {
  const rendered: RenderResult = {
    ok: true,
    error: null,
    wordCount: 60,
    title: "App shell",
    text: "This application renders its copy in the browser after the bundle loads. " +
      "None of these words appear in the HTML source at all, which is exactly the problem. " +
      "A crawler that does not run JavaScript receives an empty shell and nothing else. " +
      "That is why this measurement exists in the first place, and why the verdict is js-dependent.",
  };
  const report = await auditUrl(`${fixture.base}/client-only`, one("GPTBot"), {
    ...options,
    renderer: async () => rendered,
  });
  assert.ok(report.jsOnly);
  assert.ok((report.jsOnly?.ratio ?? 0) > 0.9, `ratio was ${report.jsOnly?.ratio}`);
  assert.equal(report.verdicts[0]?.verdict, "js-dependent");
  assert.ok((report.jsOnly?.sample.length ?? 0) > 0);
});

test("without a renderer the shell is flagged as a heuristic js-dependent", async () => {
  const report = await auditUrl(`${fixture.base}/client-only`, one("GPTBot"), options);
  assert.equal(report.jsOnly, null);
  const verdict = report.verdicts[0];
  assert.equal(verdict?.verdict, "js-dependent");
  assert.equal(verdict?.confidence, "heuristic");
  assert.match(verdict?.reason ?? "", /application shell/);
  assert.ok(report.findings.some((f) => /Application|application shell/.test(f.message)));
});

test("a one-word Angular shell is js-dependent, not server-rendered content", async () => {
  // www.ryanair.com, 30 Dec 2026: HTTP 200 at /de/de with a 4,734-byte page
  // whose only HTML text is the <title> "Ryanair" (1 word), an empty custom
  // element <hp-app-root> and module scripts. 0.4.15 printed "ok —
  // server-rendered content, bot allowed" on all eight rows.
  const report = await auditUrl(`${fixture.base}/angular-shell`, BOTS, options);
  assert.equal(report.baseline.wordCount, 1);
  for (const v of report.verdicts) {
    assert.equal(v.verdict, "js-dependent", `${v.bot}: ${v.reason}`);
    assert.doesNotMatch(v.reason, /server-rendered content/);
    assert.match(v.reason, /application shell \(1 words\)/);
  }
  const text = report.findings.map((f) => f.message).join("\n");
  assert.match(text, /JavaScript-only content for/);
  assert.doesNotMatch(text, /because these crawlers do not run JavaScript/);
  assert.match(text, /Googlebot is the exception/);
  const advice = report.advice.join("\n");
  assert.doesNotMatch(advice, /Googlebot does not run JavaScript/);
  assert.match(advice, /7 crawlers do not run JavaScript/);
  assert.match(advice, /Googlebot renders JavaScript before indexing/);
});

test("an <idp-root> application shell is js-dependent, not server-rendered content", async () => {
  // www.delta.com, 31 Dec 2026: HTTP 200 from S3 with an 8,362-byte Angular
  // shell whose only text is the 12-word <title>, an empty <idp-root> and
  // module scripts. 0.4.15 printed "ok — server-rendered content, bot
  // allowed" on all eight rows.
  const report = await auditUrl(`${fixture.base}/idp-root-shell`, BOTS, options);
  assert.equal(report.baseline.wordCount, 12);
  for (const v of report.verdicts) {
    assert.equal(v.verdict, "js-dependent", `${v.bot}: ${v.reason}`);
    assert.doesNotMatch(v.reason, /server-rendered content/);
    assert.match(v.reason, /application shell \(12 words\)/);
  }
  const text = report.findings.map((f) => f.message).join("\n");
  assert.match(text, /application shell \(12 words of text plus an empty mount node\)/);
});

test("a one-word page with an empty <main> is an application shell", async () => {
  // www.orange.fr/portail, 31 Dec 2026: 1,264 bytes whose only text is a
  // zero-width joiner in the <title>, an empty <main id="sg1-sections"> and
  // external scripts. 0.4.15 printed "ok — server-rendered content, bot
  // allowed" on every row and advised putting copy in the server response.
  const report = await auditUrl(`${fixture.base}/empty-main-shell`, BOTS, options);
  assert.equal(report.baseline.wordCount, 1);
  for (const v of report.verdicts) {
    assert.equal(v.verdict, "js-dependent", `${v.bot}: ${v.reason}`);
    assert.doesNotMatch(v.reason, /server-rendered content/);
    assert.match(v.reason, /application shell \(1 words\)/);
  }
  const text = report.findings.map((f) => f.message).join("\n");
  assert.match(text, /application shell \(1 words of text plus an empty mount node\)/);
  const advice = report.advice.join("\n");
  assert.match(advice, /7 crawlers do not run JavaScript/);
});

test("a client-rendered SvelteKit shell with an empty display:contents div is js-dependent", async () => {
  // crates.io, 1 Jan 2027: HTTP 200, 5,989 bytes whose only text is the
  // 4-word <title>; the body is an empty <div style="display: contents">
  // holding SvelteKit's bootstrap script. 0.4.15 printed "ok — server-rendered
  // content, bot allowed" on all eight rows and advised putting copy in the
  // server response.
  const report = await auditUrl(`${fixture.base}/sveltekit-shell`, BOTS, options);
  assert.equal(report.baseline.wordCount, 4);
  for (const v of report.verdicts) {
    assert.equal(v.verdict, "js-dependent", `${v.bot}: ${v.reason}`);
    assert.doesNotMatch(v.reason, /server-rendered content/);
    assert.match(v.reason, /application shell \(4 words\)/);
  }
  const text = report.findings.map((f) => f.message).join("\n");
  assert.match(text, /application shell \(4 words of text plus an empty mount node\)/);
  const advice = report.advice.join("\n");
  assert.match(advice, /7 crawlers do not run JavaScript/);
});

test("Googlebot js-dependent is not told it does not run JavaScript", async () => {
  // www.dw.com, 30 Dec 2026: robots.txt disallows seven crawlers, Googlebot is
  // allowed and gets the application shell. 0.4.15 printed "JavaScript-only
  // content for Googlebot: … because these crawlers do not run JavaScript",
  // then "Googlebot is the exception: it renders JavaScript", and the fix line
  // said "Googlebot does not run JavaScript".
  const fx = await startFixture({ robots: "googlebot-only" });
  try {
    const report = await auditUrl(`${fx.base}/angular-shell`, BOTS, options);
    const google = report.verdicts.find((v) => v.bot === "Googlebot");
    assert.equal(google?.verdict, "js-dependent", google?.reason);
    assert.equal(report.verdicts.filter((v) => v.verdict === "robots-blocked").length, 7);
    const text = report.findings.map((f) => f.message).join("\n");
    assert.match(text, /JavaScript-only content for Googlebot:/);
    assert.doesNotMatch(text, /do not run JavaScript/);
    assert.match(text, /Googlebot is the exception/);
    const advice = report.advice.join("\n");
    assert.doesNotMatch(advice, /Googlebot does not run JavaScript/);
    assert.match(advice, /Googlebot renders JavaScript before indexing/);
  } finally {
    await fx.close();
  }
});

test("a crawler served a real page while the browser gets an app shell is not js-dependent", async () => {
  // www.instagram.com, 27 Dec 2026: a plain browser request got a 1-word
  // application shell, every crawler got a 120-word server-rendered login page.
  // 0.4.15 called all eight rows js-dependent ("the raw HTML is an application
  // shell (1 words)") and warned that they "get almost nothing", next to rows
  // whose own word count said 120.
  const report = await auditUrl(`${fixture.base}/shell-for-browser`, one("GPTBot"), options);
  const verdict = report.verdicts[0];
  assert.ok(report.baseline.wordCount < 30, `plain browser request: ${report.baseline.wordCount} words`);
  assert.ok((report.bots[0]?.wordCount ?? 0) >= 30, `crawler words: ${report.bots[0]?.wordCount}`);
  assert.equal(verdict?.verdict, "ok");
  assert.equal(verdict?.confidence, "measured");
  assert.match(verdict?.reason ?? "", /server-rendered content/);
  assert.ok(
    !report.findings.some((f) => /almost nothing|JavaScript-only content/.test(f.message)),
    report.findings.map((f) => f.message).join(" | "),
  );
  const text = report.findings.map((f) => f.message).join("\n");
  assert.doesNotMatch(text, /Thin pages are hard/, "crawlers got a 122-word page, not the 1-word shell");
  assert.doesNotMatch(report.advice.join(" "), /put the page's main copy in the server response/);
  assert.match(text, /application shell \(\d+ words/, "the shell note about the browser request stays");
});

test("one crawler left on the shell does not make the page thin for the crawlers that got it", async () => {
  // www.dm.de, 29 Dec 2026: a plain browser request and meta-externalagent got
  // the 7-word application shell while seven crawlers got the 1,778-word page.
  // 0.4.15 printed "Only 7 words of text in the raw HTML. Thin pages are hard
  // for any crawler to make sense of." and advised putting the copy in the
  // server response, beside seven rows that already had it.
  const report = await auditUrl(`${fixture.base}/shell-for-browser-one-bot`, BOTS, options);
  const text = report.findings.map((f) => f.message).join("\n");
  const ok = report.verdicts.filter((v) => v.verdict === "ok").map((v) => v.bot);
  assert.equal(ok.length, 7, report.verdicts.map((v) => `${v.bot}: ${v.verdict}`).join(", "));
  const meta = report.verdicts.find((v) => v.bot === "meta-externalagent");
  assert.equal(meta?.verdict, "js-dependent");
  assert.match(text, /JavaScript-only content for meta-externalagent/);
  assert.doesNotMatch(text, /Thin pages are hard/, "seven crawlers got the 1,778-word page, not the 7-word shell");
  assert.doesNotMatch(report.advice.join(" "), /put the page's main copy in the server response/);
  assert.match(text, /application shell \(\d+ words/, "the shell note about the browser request stays");
});

test("an Akamai Bot Manager bm-verify interstitial is a challenge, not a JavaScript shell", async () => {
  // www.zara.com/de, 29 Dec 2026: a browser-named request got the bm-verify
  // gate (HTTP 200, 0 words) and all eight crawlers got Akamai's 403 denial.
  // 0.4.15 called the gate "either a JavaScript shell or it is not HTML" and
  // advised putting the page's main copy in the server response.
  const report = await auditUrl(`${fixture.base}/akamai-bm-verify`, BOTS, options);
  assert.equal(report.baseline.mitigation, "Akamai Bot Manager challenge");
  for (const v of report.verdicts) {
    assert.equal(v.verdict, "ua-blocked", `${v.bot}: ${v.reason}`);
  }
  const text = report.findings.map((f) => f.message).join("\n");
  assert.match(text, /met the Akamai Bot Manager challenge too/);
  assert.doesNotMatch(text, /has no readable text at all/);
  assert.doesNotMatch(text, /while a plain request gets the page/);
  assert.doesNotMatch(report.advice.join(" "), /put the page's main copy in the server response/);
});

test("failed rows with different causes are not all blamed on the first one", () => {
  // www.adidas.de, 29 Dec 2026: Googlebot answered HTTP 403, six crawlers
  // timed out and meta-externalagent lost the HTTP/2 stream. 0.4.15 named all
  // eight "no answer within 15s".
  const bots = [
    fakeBot({ bot: "GPTBot", status: null, error: "no answer within 15s", wordCount: 0 }),
    fakeBot({ bot: "ClaudeBot", status: null, error: "no answer within 15s", wordCount: 0 }),
    fakeBot({
      bot: "meta-externalagent",
      status: null,
      error: "the connection was closed mid-response (HTTP/2 stream error)",
      wordCount: 0,
    }),
    fakeBot({ bot: "Googlebot", status: 403, error: null, wordCount: 199 }),
  ];
  const findings = collectFindings(
    fakeBot({ bot: BASELINE.name, status: 403, wordCount: 199, similarityToBaseline: null }),
    bots.map((b) => ({ bot: b.bot, verdict: "error" as const, reason: "error", confidence: "measured" as const })),
    null,
    null,
    false,
    null,
    bots,
  );
  const text = findings.map((f) => f.message).join("\n");
  assert.match(text, /GPTBot, ClaudeBot could not be measured: no answer within 15s/);
  assert.match(text, /meta-externalagent could not be measured: the connection was closed mid-response/);
  assert.doesNotMatch(text, /GPTBot, ClaudeBot, meta-externalagent/);
  assert.match(text, /Googlebot got an error answer instead of a page/);
});

test("a failing renderer is reported as a warning, not a crash", async () => {
  const report = await auditUrl(`${fixture.base}/ssr`, one("GPTBot"), {
    ...options,
    renderer: async () => ({
      ok: false,
      error: "browser closed unexpectedly",
      text: "",
      wordCount: 0,
      title: "",
    }),
  });
  assert.equal(report.jsOnly, null);
  assert.ok(report.findings.some((f) => f.message.includes("browser closed unexpectedly")));
});

test("a failed render falls back to the shell heuristic instead of claiming ok", async () => {
  const report = await auditUrl(`${fixture.base}/client-only`, one("GPTBot"), {
    ...options,
    renderer: async () => ({
      ok: false,
      error: "browserType.launch: Executable doesn't exist",
      text: "",
      wordCount: 0,
      title: "",
    }),
  });
  assert.equal(report.jsOnly, null);
  assert.equal(report.verdicts[0]?.verdict, "js-dependent");
  assert.equal(report.verdicts[0]?.confidence, "heuristic");
  assert.match(report.verdicts[0]?.reason ?? "", /application shell/);
});

test("redirects are followed and recorded", async () => {
  const report = await auditUrl(`${fixture.base}/redirect`, one("GPTBot"), options);
  assert.equal(report.httpStatus, 200);
  assert.equal(report.bots[0]?.finalUrl, `${fixture.base}/ssr`);
  assert.deepEqual(report.bots[0]?.redirects, [`${fixture.base}/ssr`]);
  assert.equal(report.verdicts[0]?.verdict, "ok");
});

test("--no-robots skips the robots lookup", async () => {
  const report = await auditUrl(`${fixture.base}/secret`, one("GPTBot"), {
    ...options,
    checkRobots: false,
  });
  assert.equal(report.robotsStatus, null);
  assert.equal(report.verdicts[0]?.verdict, "ok");
});

/** Verdict rules, pinned without any network. */
function fakeBot(overrides: Partial<BotResult> = {}): BotResult {
  return {
    bot: "GPTBot",
    status: 200,
    finalUrl: "https://example.com/p",
    redirects: [],
    durationMs: 10,
    htmlBytes: 1000,
    title: "Example",
    description: "",
    text: "words ".repeat(80).trim(),
    wordCount: 80,
    robots: { available: true, allowed: true, rule: null, robotsUrl: "https://example.com/robots.txt", status: 200 },
    similarityToBaseline: 0.99,
    error: null,
    server: null,
    mitigation: null,
    ...overrides,
  };
}

const baseline = fakeBot({ bot: BASELINE.name, similarityToBaseline: null });
const noShell = { spaShell: false };

test("verdict priority: fetch error first", () => {
  const verdict = decideVerdict({
    bot: fakeBot({ status: null, error: "ENOTFOUND" }),
    baseline,
    jsOnly: null,
    ...noShell,
  });
  assert.equal(verdict.verdict, "error");
  assert.equal(verdict.confidence, "measured");
});

/**
 * Three shapes hide behind "it fails for both". 0.4.12 collapsed them into one
 * sentence, and on stackoverflow.com that sentence was false: the crawler got
 * 402 (Stack Overflow's deliberate "pay to crawl") and a plain request 403,
 * while a browser loads the page normally.
 */
test("a crawler-only 402 against a refused browser is a refusal, not a broken URL", () => {
  const verdict = decideVerdict({
    bot: fakeBot({ status: 402, wordCount: 0, similarityToBaseline: null }),
    baseline: fakeBot({ bot: BASELINE.name, status: 403, wordCount: 0, similarityToBaseline: null }),
    jsOnly: null,
    ...noShell,
  });
  assert.equal(verdict.verdict, "error");
  assert.match(verdict.reason, /refused both/);
  assert.doesNotMatch(verdict.reason, /the URL itself fails|does not exist|server failed/);
});

test("404 on both sides says the page is missing", () => {
  const verdict = decideVerdict({
    bot: fakeBot({ status: 404, wordCount: 0, similarityToBaseline: null }),
    baseline: fakeBot({ bot: BASELINE.name, status: 404, wordCount: 0, similarityToBaseline: null }),
    jsOnly: null,
    ...noShell,
  });
  assert.match(verdict.reason, /does not exist at that address/);
});

test("a 5xx on both sides is a server failure, not a refusal and not a missing page", () => {
  const verdict = decideVerdict({
    bot: fakeBot({ status: 503, wordCount: 0, similarityToBaseline: null }),
    baseline: fakeBot({ bot: BASELINE.name, status: 500, wordCount: 0, similarityToBaseline: null }),
    jsOnly: null,
    ...noShell,
  });
  assert.match(verdict.reason, /the server failed on both/);
  assert.doesNotMatch(verdict.reason, /refused both|does not exist/);
});

test("verdict priority: robots before http status", () => {
  const bot = fakeBot({
    status: 200,
    robots: { available: true, allowed: false, rule: "Disallow: /", robotsUrl: "u", status: 200 },
  });
  assert.equal(
    decideVerdict({ bot, baseline, jsOnly: null, ...noShell }).verdict,
    "robots-blocked",
  );
});

test("a challenge page served only to crawlers is challenged, not cloaked", async () => {
  const report = await auditUrl(`${fixture.base}/softblock`, one("GPTBot"), options);
  assert.equal(report.baseline.status, 200);
  assert.equal(report.baseline.wordCount > 100, true, "the browser gets a real page");
  const verdict = report.verdicts[0];
  assert.equal(verdict?.verdict, "challenged", verdict?.reason);
  assert.equal(verdict?.confidence, "measured", "the product named itself in a header");
  assert.match(verdict?.reason ?? "", /Cloudflare challenge/, "the product that answered is named");
  assert.match(verdict?.reason ?? "", /not your content/);
  assert.ok(
    report.findings.some((f) => /^GPTBot met Cloudflare challenge instead of the page/.test(f.message)),
    "the finding says what happened and who did it",
  );
});

test("an AWS WAF challenge is its own verdict, never ok", async () => {
  const report = await auditUrl(`${fixture.base}/waf-challenge`, BOTS, options);
  assert.equal(report.verdicts.length, 8);
  for (const verdict of report.verdicts) {
    assert.equal(verdict.verdict, "challenged", `${verdict.bot}: ${verdict.reason}`);
    assert.match(verdict.reason, /AWS WAF challenge/);
    assert.match(verdict.reason, /no page text/);
  }
  assert.ok(
    report.findings.some((f) => /A plain request met AWS WAF challenge too/.test(f.message)),
    "the report says the page itself was behind the gate",
  );
  assert.doesNotMatch(
    report.advice.join(" "),
    /put the page's main copy in the server response/,
    "a gated page's word count is not advice about scripts",
  );
});

/**
 * Regression: AWS WAF can serve the challenge as a 202 whose body is the
 * challenge page (`AwsWafIntegration` in the script) and no x-amzn header.
 * booking.com did that to a plain browser request and seven crawlers on
 * 25 Dec 2026; 0.4.15 called each of those rows "ok — server-rendered content"
 * and advised moving the page's copy out of a script.
 */
test("an AWS WAF challenge served in the body is challenged, not ok", async () => {
  const report = await auditUrl(`${fixture.base}/waf-challenge-page`, BOTS, options);
  const gpt = report.verdicts.find((v) => v.bot === "GPTBot");
  assert.equal(gpt?.verdict, "ok", gpt?.reason);
  for (const verdict of report.verdicts.filter((v) => v.bot !== "GPTBot")) {
    assert.equal(verdict.verdict, "challenged", `${verdict.bot}: ${verdict.reason}`);
    assert.match(verdict.reason, /AWS WAF challenge/);
    assert.match(verdict.reason, /no page text/);
  }
  assert.ok(
    report.findings.some((f) => /A plain request met AWS WAF challenge \(HTTP 202, \d+ words\)/.test(f.message)),
    "the report says the page itself was behind the gate",
  );
  assert.ok(
    report.findings.some((f) => /GPTBot got the page through it; the rows marked challenged are the gate/.test(f.message)),
    "the crawler that was served the article is named as let through, the rest as the gate",
  );
  const advice = report.advice.join(" ");
  assert.doesNotMatch(advice, /put the page's main copy in the server response/);
  assert.match(advice, /verified-bot rule/);
});

/**
 * Regression: Anubis (anubis.techaro.lol) answers HTTP 200 with a small
 * proof-of-work page that carries its challenge in <script id="anubis_challenge">
 * — and prints an explanation, so the page has 65 to 186 words, more than the
 * 50-word guard that identifies other interstitials. On 28 Dec 2026
 * lore.kernel.org, git.kernel.org, bugzilla.kernel.org, src.fedoraproject.org and
 * anubis.techaro.lol all got "ok — server-rendered content, bot allowed" on every
 * row from 0.4.15, because nothing recognised the gate.
 */
test("an Anubis challenge is its own verdict, never ok", async () => {
  const report = await auditUrl(`${fixture.base}/anubis-challenge`, BOTS, options);
  assert.equal(report.baseline.wordCount > 50, true, "the interstitial is longer than the 50-word guard");
  assert.equal(report.verdicts.length, 8);
  for (const verdict of report.verdicts) {
    assert.equal(verdict.verdict, "challenged", `${verdict.bot}: ${verdict.reason}`);
    assert.match(verdict.reason, /Anubis challenge/);
    assert.match(verdict.reason, /not your content/);
  }
  const text = report.findings.map((f) => f.message).join("\n");
  assert.match(text, /A plain request met the Anubis challenge/);
  assert.match(text, /user-agent rules in its policy file/, "Anubis is not exempted by IP like a CDN");
  assert.doesNotMatch(text, /Thin pages are hard/, "the gate's own explanation is not thin copy");
  const advice = report.advice.join(" ");
  assert.match(advice, /Anubis's bot policy/);
  assert.doesNotMatch(advice, /put the page's main copy in the server response/);
});

test("an Anubis challenge served only to crawlers is challenged, not cloaked", async () => {
  const report = await auditUrl(`${fixture.base}/anubis-for-crawlers`, one("GPTBot"), options);
  assert.equal(report.baseline.status, 200);
  assert.equal(report.baseline.wordCount > 40, true, "the browser gets a real page");
  const verdict = report.verdicts[0];
  assert.equal(verdict?.verdict, "challenged", verdict?.reason);
  assert.equal(verdict?.confidence, "measured");
  assert.match(verdict?.reason ?? "", /Anubis challenge/);
  assert.ok(
    report.findings.some((f) => /^GPTBot met Anubis challenge instead of the page/.test(f.message)),
    "the finding names the gate and the crawler",
  );
  assert.match(report.advice.join(" "), /Anubis's bot policy/);
});

/**
 * Regression: an Anubis policy that challenges browser user agents and lets a
 * named crawler through. Measured 28 Dec 2026 on gcc.gnu.org/bugzilla and
 * gitlab.freedesktop.org: any "Mozilla" user agent (the browser, GPTBot,
 * Googlebot, ClaudeBot …) got the proof-of-work page (HTTP 200, 222 words),
 * while CCBot and a plain curl got the real page. 0.4.15 called that real page
 * a "stripped page every non-browser client receives" (ua-generic) and printed
 * "while a browser gets 222" — the 222 words are the gate, not the site.
 */
test("a crawler let through an Anubis gate is ok, not a stripped page", async () => {
  const report = await auditUrl(`${fixture.base}/anubis-allows-ccbot`, BOTS, options);
  assert.equal(report.baseline.wordCount > 50, true, "the gate answered the browser request");
  assert.equal(report.verdicts.length, 8);
  const ccbot = report.verdicts.find((v) => v.bot === "CCBot");
  assert.equal(ccbot?.verdict, "ok", ccbot?.reason);
  assert.match(ccbot?.reason ?? "", /Anubis challenge/);
  assert.match(ccbot?.reason ?? "", /let this crawler through/);
  assert.doesNotMatch(ccbot?.reason ?? "", /stripped page/);
  for (const verdict of report.verdicts.filter((v) => v.bot !== "CCBot")) {
    assert.equal(verdict.verdict, "challenged", `${verdict.bot}: ${verdict.reason}`);
  }
  const text = report.findings.map((f) => f.message).join("\n");
  assert.match(text, /A plain request met the Anubis challenge/);
  assert.match(text, /rows below show what that policy sent each crawler/);
  assert.doesNotMatch(text, /plain curl request gets/);
  const advice = report.advice.join(" ");
  assert.match(advice, /Anubis's bot policy/);
  assert.doesNotMatch(advice, /stripped page every non-browser client receives/);
});

test("an Anubis gate is not compared as if its words were the browser's page", () => {
  // The gate's own explanation is longer than the real page CCBot got (101
  // words against 222); without the guard this reads as a stripped page.
  const gate = fakeBot({ bot: BASELINE.name, wordCount: 222, mitigation: "Anubis challenge", similarityToBaseline: null });
  const ccbot = fakeBot({ bot: "CCBot", wordCount: 101, similarityToBaseline: 0.1 });
  const control = fakeBot({ bot: CONTROL.name, wordCount: 101, similarityToBaseline: 0.1 });
  const verdict = decideVerdict({ bot: ccbot, baseline: gate, control, jsOnly: null, ...noShell });
  assert.equal(verdict.verdict, "ok", verdict.reason);
  assert.match(verdict.reason, /Anubis challenge \(222 words\)/);
  assert.doesNotMatch(verdict.reason, /stripped page/);
});

/**
 * Regression: vinted.de on 29 Dec 2026 answered the request that named itself
 * Chrome on macOS with Cloudflare's 403 gate (118 words — longer than the
 * 50-word guard) and served the real 961-word page to a plain curl and all
 * eight crawlers. 0.4.15 printed "Nothing below is a content verdict" over
 * eight `ok` rows and "The page itself returned HTTP 403 to a normal browser",
 * and read "Just a moment while we process your payment." in the page's own
 * checkout copy as a Cloudflare challenge marker.
 */
test("a browser-named request challenged while every crawler gets the page is not called a page that fails for browsers", async () => {
  const report = await auditUrl(`${fixture.base}/cloudflare-challenge-browser`, BOTS, options);
  assert.equal(report.baseline.status, 403);
  assert.equal(report.baseline.wordCount > 50, true, "the gate page is longer than the 50-word guard");
  assert.equal(report.baseline.mitigation, "Cloudflare challenge");
  assert.equal(report.verdicts.length, 8);
  for (const verdict of report.verdicts) {
    assert.equal(verdict.verdict, "ok", `${verdict.bot}: ${verdict.reason}`);
    assert.match(verdict.reason, /Cloudflare challenge/);
    assert.match(verdict.reason, /let this crawler through/);
  }
  const text = report.findings.map((f) => f.message).join("\n");
  assert.match(text, /A plain request met Cloudflare challenge \(HTTP 403, \d+ words\)/);
  assert.match(text, /All 8 crawler rows below got the page through it/);
  assert.doesNotMatch(text, /Nothing below is a content verdict/);
  assert.doesNotMatch(report.advice.join(" "), /returned HTTP 403 to a normal browser/);
});

/**
 * Regression: www.thetimes.co.uk (redirecting to www.thetimes.com) answered
 * every client on 29 Dec 2026 with HTTP 200 and a 14-word "Verifying Device"
 * page whose script loads from toadmash.net. 0.4.15 called four rows
 * "server-rendered content, bot allowed" and told the owner to put the page's
 * main copy in the server response.
 */
test("a device-verification gate served to everyone is challenged, not ok", async () => {
  const report = await auditUrl(`${fixture.base}/device-check`, BOTS, options);
  assert.equal(report.httpStatus, 200);
  assert.equal(report.baseline.mitigation, "ToadMash device check");
  assert.equal(report.verdicts.length, 8);
  for (const verdict of report.verdicts) {
    assert.equal(verdict.verdict, "challenged", `${verdict.bot}: ${verdict.reason}`);
    assert.match(verdict.reason, /ToadMash device check/);
  }
  const text = report.findings.map((f) => f.message).join("\n");
  assert.match(text, /A plain request met ToadMash device check too \(HTTP 200, \d+ words\)/);
  assert.doesNotMatch(text, /Thin pages are hard/);
  const advice = report.advice.join(" ");
  assert.match(advice, /met ToadMash device check instead of the page/);
  assert.doesNotMatch(advice, /put the page's main copy in the server response/);
});

/**
 * Regression: www.hornbach.de on 30 Dec 2026 answered a browser-named request
 * and GPTBot, ChatGPT-User and Googlebot with Fastly's "Client Challenge"
 * (HTTP 200, 37 words), while the other five crawlers and a plain curl got the
 * 1,925-word shop page. 0.4.15 called the three rows "server-rendered content,
 * bot allowed" and told the owner to put the page's main copy in the server
 * response.
 */
test("a Fastly Client Challenge is named, and crawlers served the page are let through", async () => {
  const report = await auditUrl(`${fixture.base}/fastly-challenge`, BOTS, options);
  assert.equal(report.httpStatus, 200);
  assert.equal(report.baseline.mitigation, "Fastly challenge");
  const byBot = new Map(report.verdicts.map((v) => [v.bot, v]));
  for (const name of ["GPTBot", "ChatGPT-User", "Googlebot"]) {
    assert.equal(byBot.get(name)?.verdict, "challenged", `${name}: ${byBot.get(name)?.reason}`);
  }
  for (const name of ["OAI-SearchBot", "ClaudeBot", "PerplexityBot", "CCBot", "meta-externalagent"]) {
    const verdict = byBot.get(name);
    assert.equal(verdict?.verdict, "ok", `${name}: ${verdict?.reason}`);
    assert.match(verdict?.reason ?? "", /Fastly challenge/);
    assert.match(verdict?.reason ?? "", /let this crawler through/);
  }
  const text = report.findings.map((f) => f.message).join("\n");
  assert.match(text, /A plain request met Fastly challenge \(HTTP 200, \d+ words\)/);
  assert.match(text, /OAI-SearchBot, ClaudeBot, PerplexityBot, CCBot, meta-externalagent got the page through it/);
  const advice = report.advice.join(" ");
  assert.doesNotMatch(advice, /put the page's main copy in the server response/);
  assert.match(advice, /met Fastly challenge instead of the page/);
});

/**
 * Regression: www.boehringer-ingelheim.com on 31 Dec 2026 answered a plain
 * browser request and all eight crawlers with HTTP 200 and Imperva's (formerly
 * Incapsula) 6-word incident page ("Request unsuccessful. Incapsula incident
 * ID: …" inside an iframe from /_Incapsula_Resource?…). 0.4.15 printed
 * "ok — server-rendered content, bot allowed" on every row, warned "Only 6
 * words of text in the raw HTML. Thin pages are hard…" and told the owner to
 * put the page's main copy in the server response.
 */
test("an Imperva block page served to every client is an edge refusal, not server-rendered content", async () => {
  const report = await auditUrl(`${fixture.base}/imperva-block`, BOTS, options);
  assert.equal(report.httpStatus, 200);
  assert.equal(report.baseline.mitigation, "Imperva block");
  assert.equal(report.baseline.wordCount, 6);
  assert.equal(report.verdicts.length, 8);
  for (const verdict of report.verdicts) {
    assert.equal(verdict.verdict, "error", `${verdict.bot}: ${verdict.reason}`);
    assert.match(verdict.reason, /Imperva block/);
    assert.match(verdict.reason, /refused both/);
  }
  const text = report.findings.map((f) => f.message).join("\n");
  assert.match(text, /refused a plain request too \(HTTP 200, Imperva block\)/);
  assert.doesNotMatch(text, /Thin pages are hard/);
  assert.doesNotMatch(text, /has no readable text at all/);
  const advice = report.advice.join(" ");
  assert.match(advice, /Imperva's block page too \(HTTP 200\)/);
  assert.doesNotMatch(advice, /put the page's main copy in the server response/);
  assert.doesNotMatch(advice, /plain request loads the page/);
});

test("an Imperva block page served only to crawlers is ua-blocked, not cloaked", async () => {
  const report = await auditUrl(`${fixture.base}/imperva-block-for-crawlers`, one("GPTBot"), options);
  assert.equal(report.baseline.wordCount > 40, true, "the plain Chrome request gets the article");
  const verdict = report.verdicts[0];
  assert.equal(verdict?.verdict, "ua-blocked", verdict?.reason);
  assert.match(verdict?.reason ?? "", /Imperva block/);
  assert.match(
    report.findings.map((f) => f.message).join("\n"),
    /GPTBot is refused by the server \(HTTP 200\) — Imperva block/,
  );
  assert.match(report.advice.join(" "), /met the Imperva block page instead of the content/);
});

/**
 * Regression: www.rakuten.co.jp served botglass at 11:35 UTC on 1 Jan 2027
 * HTTP 200 from AkamaiNetStorage, 43 bytes, text/html, whose whole body was
 * the bare error reference line "Reference  #18.1bd91102.…" (9 words by this
 * tool's count) — while the same clients got the real 172 kB page minutes
 * later. 0.4.15 printed "ok — server-rendered content, bot allowed" on all
 * eight rows, warned "Only 9 words of text in the raw HTML. Thin pages are
 * hard…" and told the owner to put the page's main copy in the server
 * response.
 */
test("an Akamai reference error page served to every client is an edge error, not server-rendered content", async () => {
  const report = await auditUrl(`${fixture.base}/akamai-reference`, BOTS, options);
  assert.equal(report.httpStatus, 200);
  assert.equal(report.baseline.mitigation, "Akamai reference error");
  assert.equal(report.baseline.wordCount, 2);
  assert.equal(report.verdicts.length, 8);
  for (const verdict of report.verdicts) {
    assert.equal(verdict.verdict, "error", `${verdict.bot}: ${verdict.reason}`);
    assert.match(verdict.reason, /Akamai reference error/);
    assert.match(verdict.reason, /refused both/);
  }
  const text = report.findings.map((f) => f.message).join("\n");
  assert.match(text, /refused a plain request too \(HTTP 200, Akamai reference error\)/);
  assert.doesNotMatch(text, /Thin pages are hard/);
  assert.doesNotMatch(text, /has no readable text at all/);
  const advice = report.advice.join(" ");
  assert.match(advice, /an Akamai reference error page too \(HTTP 200\)/);
  assert.doesNotMatch(advice, /put the page's main copy in the server response/);
  assert.doesNotMatch(advice, /plain request loads the page/);
});

test("an Akamai reference error page served only to crawlers is ua-blocked, not cloaked", async () => {
  const report = await auditUrl(`${fixture.base}/akamai-reference-for-crawlers`, one("GPTBot"), options);
  assert.equal(report.baseline.wordCount > 40, true, "the plain Chrome request gets the article");
  const verdict = report.verdicts[0];
  assert.equal(verdict?.verdict, "ua-blocked", verdict?.reason);
  assert.match(verdict?.reason ?? "", /Akamai reference error/);
  assert.match(
    report.findings.map((f) => f.message).join("\n"),
    /GPTBot is refused by the server \(HTTP 200\) — Akamai reference error/,
  );
  assert.match(report.advice.join(" "), /met the Akamai reference error page instead of the content/);
});

/**
 * Regression: www.rakuten.co.jp on 1 Jan 2027 answered HTTP 200 with 167 kB
 * of HTML whose readable text is 9 words (the 5-word title and a hidden
 * no-JavaScript caution), the shop in data-* attributes and 33 scripts, with
 * no recognised mount node. Chromium renders 6,714 words from the same URL.
 * 0.4.15 printed "ok — server-rendered content, bot allowed" on all eight rows
 * and called the 9 words a thin page to rewrite.
 */
test("a thin page in an oversized HTML document is an application shell, not server-rendered content", async () => {
  const report = await auditUrl(`${fixture.base}/thin-big-document`, BOTS, options);
  assert.equal(report.baseline.mitigation, null);
  assert.ok(report.baseline.htmlBytes > 50_000, `htmlBytes was ${report.baseline.htmlBytes}`);
  assert.ok(report.baseline.wordCount < 30, `wordCount was ${report.baseline.wordCount}`);
  for (const verdict of report.verdicts) {
    assert.equal(verdict.verdict, "js-dependent", `${verdict.bot}: ${verdict.reason}`);
    assert.doesNotMatch(verdict.reason, /server-rendered content/);
    assert.match(verdict.reason, /application shell \(\d+ words\)/);
  }
  const text = report.findings.map((f) => f.message).join("\n");
  assert.match(text, /application shell \(\d+ words of text in a \d+ kB document\)/);
  assert.match(report.advice.join("\n"), /server-render the page text/);
});

/**
 * Regression: canva.com answered 0.4.15 with a 754 kB Cloudflare 403
 * challenge page; expedia.de with a 429. Both carry fewer than 30 words and a
 * bundle-sized inline script, so the report warned "the raw HTML looks like an
 * application shell" about a response that is not a page. Measured 29 Dec 2026.
 */
test("a challenge page with a bundle-sized inline script is not called an application shell", async () => {
  const report = await auditUrl(`${fixture.base}/challenge-with-script`, BOTS, options);
  assert.equal(report.baseline.status, 403);
  assert.equal(report.baseline.mitigation, "Cloudflare challenge");
  assert.ok(report.verdicts.every((v) => v.verdict === "challenged"), report.verdicts.map((v) => `${v.bot}:${v.verdict}`).join(", "));
  const text = report.findings.map((f) => f.message).join("\n");
  assert.doesNotMatch(text, /application shell/);
});

test("an error answer with a bundle-sized inline script is not called an application shell", async () => {
  const report = await auditUrl(`${fixture.base}/busy-with-script`, one("GPTBot"), options);
  assert.equal(report.baseline.status, 429);
  assert.equal(report.verdicts[0]?.verdict, "error");
  const text = report.findings.map((f) => f.message).join("\n");
  assert.doesNotMatch(text, /application shell/);
});

test("the words 'Just a moment' in a page's own copy are not a Cloudflare challenge", async () => {
  const report = await auditUrl(`${fixture.base}/checkout-copy`, one("GPTBot"), options);
  assert.equal(report.baseline.mitigation, null);
  assert.equal(report.verdicts[0]?.verdict, "ok", report.verdicts[0]?.reason);
});

test("an empty body with no challenge signature is an error, not ok", async () => {
  const report = await auditUrl(`${fixture.base}/empty`, one("GPTBot"), options);
  assert.equal(report.baseline.wordCount, 0);
  const verdict = report.verdicts[0];
  assert.equal(verdict?.verdict, "error", verdict?.reason);
  assert.match(verdict?.reason ?? "", /empty body/);
  assert.doesNotMatch(report.advice.join(" "), /while a plain request loads the page/);
});

/**
 * Regression: a script-only page served to every client with no edge
 * signature is still not "server-rendered content". Seen on booking.com on
 * 25 Dec 2026 (HTTP 202, 8.8 kB script, zero readable words).
 */
test("a script-only page served to everyone is not called server-rendered content", async () => {
  const report = await auditUrl(`${fixture.base}/script-gate`, one("GPTBot"), options);
  assert.equal(report.baseline.wordCount, 0);
  const verdict = report.verdicts[0];
  assert.equal(verdict?.verdict, "ok");
  assert.doesNotMatch(verdict?.reason ?? "", /server-rendered content/);
  assert.match(verdict?.reason ?? "", /no readable text/);
});

test("a challenge that clears by itself is reported as an unstable answer", async () => {
  const report = await auditUrl(`${fixture.base}/flaky-challenge`, one("GPTBot"), options);
  assert.equal(report.baseline.wordCount > 100, true, "the second request got the article");
  assert.notEqual(report.verdicts[0]?.verdict, "challenged");
  assert.ok(
    report.findings.some((f) => /an identical second request got the page/.test(f.message)),
    "the report says the site answers the same client differently",
  );
});

test("a stub against a substantial browser page is cloaked even under 30 words", () => {
  const bigBrowser = { ...baseline, wordCount: 392 };
  const stub = fakeBot({ similarityToBaseline: 0.05, wordCount: 21 });
  const verdict = decideVerdict({ bot: stub, baseline: bigBrowser, jsOnly: null, ...noShell });
  assert.equal(verdict.verdict, "cloaked");
  assert.equal(verdict.confidence, "measured");
  assert.match(verdict.reason, /21 words for the crawler while a browser gets 392/);
});

test("a thin page seen by browser and crawler alike is not cloaked", () => {
  const thinBrowser = { ...baseline, wordCount: 60 };
  const thinBot = fakeBot({ similarityToBaseline: 0.2, wordCount: 20 });
  assert.equal(
    decideVerdict({ bot: thinBot, baseline: thinBrowser, jsOnly: null, ...noShell }).verdict,
    "ok",
  );
});

test("a bot that sees less text than the browser is cloaked when the scores diverge", () => {
  const cloaked = fakeBot({ similarityToBaseline: 0.2, wordCount: 60 });
  const verdict = decideVerdict({ bot: cloaked, baseline, jsOnly: null, ...noShell });
  assert.equal(verdict.verdict, "cloaked");
});

test("a bot that sees *more* text is not cloaked", () => {
  const richer = fakeBot({ similarityToBaseline: 0.2, wordCount: 200, text: "x" });
  const verdict = decideVerdict({ bot: richer, baseline, jsOnly: null, ...noShell });
  assert.equal(verdict.verdict, "ok");
});

test("js-dependent wins over ok but not over cloaking", () => {
  const jsOnly: JsOnlyReport = {
    renderedWords: 200,
    rawWords: 20,
    missingWords: 150,
    ratio: 0.75,
    sample: ["Only after JS."],
  };
  assert.equal(
    decideVerdict({ bot: fakeBot(), baseline, jsOnly, ...noShell }).verdict,
    "js-dependent",
  );
  const cloaked = fakeBot({ similarityToBaseline: 0.1, wordCount: 60 });
  assert.equal(decideVerdict({ bot: cloaked, baseline, jsOnly, ...noShell }).verdict, "cloaked");
});

test("the shell heuristic covers a shell-sized crawler row, not one that got a page", () => {
  // A shell that is really one: the browser's plain request carries 2 words.
  const shellBaseline = fakeBot({ bot: BASELINE.name, text: "App shell", wordCount: 2, similarityToBaseline: null });
  const shell = fakeBot({ wordCount: 2, text: "App shell", similarityToBaseline: 1 });
  const js = decideVerdict({ bot: shell, baseline: shellBaseline, jsOnly: null, spaShell: true });
  assert.equal(js.verdict, "js-dependent");
  assert.equal(js.confidence, "heuristic");

  // www.instagram.com, 27 Dec 2026: every crawler got a 120-word server-rendered
  // login page while the plain browser request got the 2-word shell.
  const page = fakeBot({ wordCount: 120, text: "Log in to see photos", similarityToBaseline: null });
  const got = decideVerdict({ bot: page, baseline: shellBaseline, jsOnly: null, spaShell: true });
  assert.equal(got.verdict, "ok");
  assert.equal(got.confidence, "measured");
  assert.match(got.reason, /120 words/);
  assert.match(got.reason, /application shell \(2 words\)/);
});

test("an empty 200 to the bot while a browser gets text is cloaked", () => {
  const empty = fakeBot({ wordCount: 0, text: "", similarityToBaseline: 0 });
  const verdict = decideVerdict({ bot: empty, baseline, jsOnly: null, ...noShell });
  assert.equal(verdict.verdict, "cloaked");
  assert.equal(verdict.confidence, "measured", "this is an HTTP fact, not a similarity guess");
  assert.match(verdict.reason, /no readable text/);
});

test("the js-dependent reason quotes the same numbers as the measurement", () => {
  const jsOnly: JsOnlyReport = {
    renderedWords: 200,
    rawWords: 20,
    missingWords: 150,
    ratio: 0.75,
    sample: [],
  };
  const thin = fakeBot({ wordCount: 20 });
  const verdict = decideVerdict({ bot: thin, baseline, jsOnly, ...noShell });
  assert.equal(verdict.verdict, "js-dependent");
  assert.match(verdict.reason, /20 of the 200 words/, verdict.reason);
  assert.match(verdict.reason, /90% missing/, verdict.reason);
});

test("the Googlebot row says that Googlebot also renders JavaScript", () => {
  const findings = collectFindings(
    baseline,
    [
      {
        bot: "Googlebot",
        verdict: "js-dependent",
        reason: "raw HTML carries 3 of the 80 words a browser renders (96% missing)",
        confidence: "measured",
      },
    ],
    null,
    null,
  );
  assert.ok(
    findings.some((f) => /Googlebot is the exception/.test(f.message)),
    "without this caveat the Googlebot row reads as if Google cannot see the page either",
  );
});

/**
 * RFC 9309: a robots.txt a crawler cannot read is "do not crawl", not "no
 * rules". Saying "bot allowed" over a 500 is the one false reassurance a
 * checker must never give.
 */
test("an unreadable robots.txt is reported as disallow, with the rule cited", () => {
  const findings = collectFindings(
    makeBot("baseline", 200, 120),
    [{ bot: "GPTBot", verdict: "ok", reason: "ok", confidence: "measured" }],
    null,
    null,
    false,
    { available: false, url: "https://example.com/robots.txt", status: 500, groups: [], error: "HTTP 500 (treated as allow all)" },
  );
  const warn = findings.find((f) => f.level === "warn");
  assert.ok(warn, "expected a warning finding");
  assert.match(warn.message, /RFC 9309/);
  assert.match(warn.message, /disallowed/);
});

test("a robots.txt served as an HTML page is named as such", () => {
  const findings = collectFindings(
    makeBot("baseline", 200, 120),
    [{ bot: "GPTBot", verdict: "ok", reason: "ok", confidence: "measured" }],
    null,
    null,
    false,
    { available: true, url: "https://example.com/robots.txt", status: 200, groups: [], error: "it is an HTML page, not a robots file" },
  );
  assert.ok(findings.some((f) => /HTML page, not a robots file/.test(f.message)));
});

test("a 404 robots.txt stays quiet, because that is a normal site", () => {
  const findings = collectFindings(
    makeBot("baseline", 200, 120),
    [{ bot: "GPTBot", verdict: "ok", reason: "ok", confidence: "measured" }],
    null,
    null,
    false,
    { available: false, url: "https://example.com/robots.txt", status: 404, groups: [], error: null },
  );
  assert.equal(findings.filter((f) => /robots\.txt/.test(f.message)).length, 0);
});

/**
 * 30 Dec 2026, www.amnesty.org: the browser-named request to /robots.txt met
 * Cloudflare's 403 challenge while curl and GPTBot read the real file with
 * HTTP 200 (1,906 bytes, `User-agent: PerplexityBot` / `Disallow: /`). 0.4.15
 * reported "robots.txt could not be read (HTTP 403) … no rules", called
 * PerplexityBot "ok — server-rendered content, bot allowed" and said all eight
 * crawler rows got the page through the gate.
 */
test("robots.txt is read as another client when the browser request is challenged", async () => {
  const fx = await startFixture({ robots: "browser-challenge" });
  try {
    const report = await auditUrl(`${fx.base}/cloudflare-challenge-browser`, BOTS, options);
    const perplexity = report.verdicts.find((v) => v.bot === "PerplexityBot");
    assert.equal(perplexity?.verdict, "robots-blocked", perplexity?.reason);
    assert.match(perplexity?.reason ?? "", /Disallow: \//);
    for (const verdict of report.verdicts.filter((v) => v.bot !== "PerplexityBot")) {
      assert.equal(verdict.verdict, "ok", `${verdict.bot}: ${verdict.reason}`);
    }
    const text = report.findings.map((f) => f.message).join("\n");
    assert.doesNotMatch(text, /could not be read/, "the file was readable as a crawler");
    assert.match(
      text,
      /robots\.txt answered the browser-named request with HTTP 403, Cloudflare challenge, so the rules were read as a plain curl request\./,
    );
    const threat = report.findings.find((f) => f.level === "error");
    assert.match(threat?.message ?? "", /got the page through it/);
    assert.doesNotMatch(threat?.message ?? "", /All 8 crawler rows/);
  } finally {
    await fx.close();
  }
});

/**
 * 30 Dec 2026, www.decathlon.de: /robots.txt answered the browser-named
 * request HTTP 403 and curl HTTP 503, while GPTBot read the 2,183-byte file.
 * 0.4.15 reported the file unreadable there too.
 */
test("robots.txt is read as a crawler when the browser request and curl are both refused", async () => {
  const fx = await startFixture({ robots: "browser-and-curl" });
  try {
    const report = await auditUrl(`${fx.base}/challenge`, one("PerplexityBot"), options);
    const verdict = report.verdicts[0];
    assert.equal(verdict?.verdict, "robots-blocked", verdict?.reason);
    assert.match(report.findings.map((f) => f.message).join("\n"), /so the rules were read as a request naming GPTBot\./);
  } finally {
    await fx.close();
  }
});

test("a robots.txt refused to every client still reports the file unreadable", async () => {
  const fx = await startFixture({ robots: "all-refused" });
  try {
    const report = await auditUrl(`${fx.base}/ssr`, one("PerplexityBot"), options);
    assert.equal(report.verdicts[0]?.verdict, "ok");
    const text = report.findings.map((f) => f.message).join("\n");
    assert.match(text, /robots\.txt at .* could not be read \(HTTP 403\)/);
    assert.doesNotMatch(text, /so the rules were read/);
  } finally {
    await fx.close();
  }
});

/**
 * 31 Dec 2026, www.skyscanner.net: every client got a 307 to
 * /sttc/px/captcha-v2/index.html?… — HUMAN's (formerly PerimeterX) hosted
 * captcha app, a 1-word React shell served from S3. 0.4.15 reported "the raw
 * HTML is an application shell (1 words); repeat with --render", told the
 * owner to add --render and to server-render the page text, and called the
 * seven crawler rows js-dependent — the shell is the gate, not the site.
 */
test("a redirect to HUMAN's hosted captcha is a challenge, not an application shell", async () => {
  const report = await auditUrl(`${fixture.base}/human-redirect`, BOTS, options);
  assert.equal(report.baseline.mitigation, "HUMAN challenge");
  assert.equal(report.baseline.wordCount, 1);
  assert.equal(report.verdicts.length, 8);
  for (const verdict of report.verdicts) {
    assert.equal(verdict.verdict, "challenged", `${verdict.bot}: ${verdict.reason}`);
    assert.match(verdict.reason, /HUMAN challenge/);
  }
  const text = report.findings.map((f) => f.message).join("\n");
  assert.match(text, /A plain request met HUMAN challenge too \(HTTP 200, 1 words\)/);
  assert.doesNotMatch(text, /application shell/);
  assert.doesNotMatch(text, /Thin pages are hard/);
  const advice = report.advice.join(" ");
  assert.match(advice, /8 crawlers met HUMAN challenge instead of the page/);
  assert.doesNotMatch(advice, /server-render/);
  assert.doesNotMatch(advice, /put the page's main copy in the server response/);
});

/**
 * 31 Dec 2026, www.europarl.europa.eu: a plain browser request got HTTP 200
 * and a 59-byte `<meta http-equiv="refresh" content="0; url=/portal/en" />`
 * stub while every crawler got HTTP 403 from CloudFront. 0.4.15 audited the
 * stub as the page: 0 words, "The raw HTML has no readable text at all. Either
 * the page is a JavaScript shell or it is not HTML." and "Only 0 words of text
 * in the HTML: put the page's main copy in the server response".
 */
test("an instant meta-refresh stub is followed, not reported as an empty page", async () => {
  const report = await auditUrl(`${fixture.base}/meta-refresh-blocked`, BOTS, options);
  assert.equal(report.httpStatus, 200);
  assert.equal(report.baseline.wordCount > 100, true, "the landing page is what a browser sees");
  assert.match(report.baseline.finalUrl ?? "", /\/ssr$/);
  assert.equal(report.verdicts.length, 8);
  for (const verdict of report.verdicts) {
    assert.equal(verdict.verdict, "ua-blocked", `${verdict.bot}: ${verdict.reason}`);
  }
  const text = report.findings.map((f) => f.message).join("\n");
  assert.match(text, /are refused by the server \(HTTP 403\) while a plain request gets the page/);
  assert.doesNotMatch(text, /has no readable text at all/);
  assert.doesNotMatch(text, /Only 0 words of text in the HTML/);
  const advice = report.advice.join(" ");
  assert.match(advice, /8 crawlers were refused with HTTP 403/);
  assert.doesNotMatch(advice, /put the page's main copy in the server response/);
});

test("an instant meta-refresh stub is followed for crawlers too", async () => {
  const report = await auditUrl(`${fixture.base}/meta-refresh`, one("GPTBot"), options);
  assert.equal(report.baseline.wordCount > 100, true);
  assert.match(report.baseline.finalUrl ?? "", /\/ssr$/);
  assert.equal(report.verdicts[0]?.verdict, "ok", report.verdicts[0]?.reason);
});

/**
 * 1 Jan 2027, www.currys.co.uk: Cloudflare's block page ("Attention Required!
 * | Cloudflare", "Sorry, you have been blocked", HTTP 403, 127 words) answered
 * the browser-named request and six crawlers, while PerplexityBot and CCBot
 * got the 1,025-word shop page. 0.4.15 named no product and printed "The edge
 * in front of your origin refused a plain request too (HTTP 403). Nothing
 * below is a content verdict until that is answered." over two content rows.
 */
test("a Cloudflare block page is named, and the crawlers served through it are named too", async () => {
  const report = await auditUrl(`${fixture.base}/cloudflare-block`, BOTS, options);
  assert.equal(report.httpStatus, 403);
  assert.equal(report.baseline.mitigation, "Cloudflare block");
  const ok = report.verdicts.filter((v) => v.verdict === "ok").map((v) => v.bot);
  assert.deepEqual(ok.sort(), ["CCBot", "PerplexityBot"]);
  assert.equal(report.verdicts.filter((v) => v.verdict === "error").length, 6);
  const text = report.findings.map((f) => f.message).join("\n");
  assert.match(text, /A plain request met the Cloudflare block page \(HTTP 403, \d+ words\)/);
  assert.match(text, /PerplexityBot, CCBot got the page through it/);
  assert.doesNotMatch(text, /Nothing below is a content verdict/);
  const advice = report.advice.join(" ");
  assert.match(advice, /6 crawlers were refused HTTP 403 by Cloudflare block/);
  assert.doesNotMatch(advice, /returned HTTP 403 to a normal browser/);
});

test("a Cloudflare block page served to every client is an edge refusal, not the page's copy", async () => {
  const report = await auditUrl(`${fixture.base}/cloudflare-block-all`, BOTS, options);
  assert.equal(report.baseline.mitigation, "Cloudflare block");
  for (const verdict of report.verdicts) {
    assert.equal(verdict.verdict, "error", `${verdict.bot}: ${verdict.reason}`);
    assert.match(verdict.reason, /Cloudflare block/);
  }
  const text = report.findings.map((f) => f.message).join("\n");
  assert.match(text, /The edge in front of your origin refused a plain request too \(HTTP 403, Cloudflare block\)/);
  assert.doesNotMatch(text, /has no readable text at all/);
  assert.doesNotMatch(report.advice.join(" "), /put the page's main copy in the server response/);
});

/**
 * 1 Jan 2027, www.aliexpress.com: CCBot, Googlebot and meta-externalagent got
 * Alibaba's punish captcha page (HTTP 200, 2 kB of script, 0 words) while a
 * browser and the other five crawlers got the 520-word shop page. 0.4.15
 * called those three rows "cloaked" and advised serving them the browser's
 * text.
 */
test("Alibaba's punish captcha page is a challenge, not cloaked content", async () => {
  const report = await auditUrl(`${fixture.base}/alibaba-punish`, BOTS, options);
  const challenged = report.verdicts.filter((v) => v.verdict === "challenged").map((v) => v.bot).sort();
  assert.deepEqual(challenged, ["CCBot", "Googlebot", "meta-externalagent"]);
  for (const v of report.verdicts.filter((x) => x.verdict === "challenged")) {
    assert.match(v.reason, /Alibaba challenge/);
  }
  assert.equal(report.verdicts.filter((v) => v.verdict === "ok").length, 5);
  const text = report.findings.map((f) => f.message).join("\n");
  assert.match(text, /met Alibaba challenge instead of the page/);
  assert.doesNotMatch(text, /materially different text/);
  assert.doesNotMatch(text, /looks like content switching/);
  const advice = report.advice.join(" ");
  assert.match(advice, /met Alibaba's captcha page instead of the page/);
  assert.doesNotMatch(advice, /Serve .* the same text a browser gets/);
});

/**
 * 1 Jan 2027, www.yahoo.co.jp: HTTP 403 to the browser-named request and six
 * crawlers (a notice that the site is not available in the EEA) and HTTP 200
 * with 230 words for Googlebot. 0.4.15 printed "The edge in front of your
 * origin refused a plain request too (HTTP 403). Nothing below is a content
 * verdict until that is answered." over a row that was a content verdict.
 */
test("a refused plain request with a crawler served the page does not say nothing below is a verdict", async () => {
  const report = await auditUrl(`${fixture.base}/refused-with-googlebot`, BOTS, options);
  assert.equal(report.httpStatus, 403);
  const ok = report.verdicts.filter((v) => v.verdict === "ok").map((v) => v.bot);
  assert.deepEqual(ok, ["Googlebot"]);
  const text = report.findings.map((f) => f.message).join("\n");
  assert.match(
    text,
    /The edge in front of your origin refused a plain request \(HTTP 403\) while Googlebot got a page through it\./,
  );
  assert.doesNotMatch(text, /Nothing below is a content verdict/);
  assert.doesNotMatch(text, /refused a plain request too/);
});

/**
 * 1 Jan 2027, www.dazn.com: the plain request got a 0-word application shell
 * (102 kB, bundle-sized inline script, empty mount) and all eight crawlers got
 * the 822-word page. 0.4.15 warned "The raw HTML has no readable text at all.
 * Either the page is a JavaScript shell or it is not HTML." beside eight `ok`
 * rows that carried the text.
 */
test("a zero-word shell for the browser is not said to have no readable text when crawlers got the page", async () => {
  const report = await auditUrl(`${fixture.base}/zero-shell-for-browser`, BOTS, options);
  assert.equal(report.baseline.wordCount, 0);
  assert.equal(report.verdicts.length, 8);
  for (const v of report.verdicts) {
    assert.equal(v.verdict, "ok", `${v.bot}: ${v.reason}`);
    assert.match(v.reason, /application shell \(0 words\)/);
  }
  const text = report.findings.map((f) => f.message).join("\n");
  assert.doesNotMatch(text, /has no readable text at all/);
  assert.match(text, /looks like an application shell \(0 words/);
  assert.doesNotMatch(report.advice.join(" "), /put the page's main copy in the server response/);
});
