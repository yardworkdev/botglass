/**
 * The audit itself: fetch one URL as the baseline browser and as each crawler,
 * then turn the evidence into one verdict per bot.
 *
 * Everything that decides a verdict is a pure function so the tests can pin
 * each rule without a network.
 */

import { BASELINE, BOTS, CONTROL, type BotIdentity } from "./bots.js";
import { extractPage, looksLikeSpaShell } from "./html.js";
import { fetchAs, isBlockMitigation, isChallengeMitigation, isCrawlerSpecificRefusal, isRefusal, originOf, sleep } from "./fetch.js";
import { isAllowed, parseRobots, pathWithQueryOf, type RobotsGroup } from "./robots.js";
import { resolveUsage } from "./aipref.js";
import { jsOnlyReport, similarity } from "./diff.js";
import { adviceForPage } from "./advice.js";
import type {
  AuditOptions,
  BotResult,
  BotVerdict,
  Finding,
  JsOnlyReport,
  PageReport,
  RobotsVerdict,
  Verdict,
} from "./types.js";

/**
 * A challenge page is a gate, never an article. Anything up to fifty words of
 * text inside a response a challenge product signed is the interstitial itself.
 */
const CHALLENGE_PAGE_WORDS = 50;

/**
 * Anubis prints an explanation on its challenge page, so the gate carries 65
 * to 186 words (measured 28 Dec 2026, en, with and without the no-JavaScript
 * fallback) — more than the 50-word guard allows. Its signature is markup, a
 * JSON challenge in <script id="anubis_challenge">, so the guard is not what
 * identifies it; a documentation page quoting that markup is what the ceiling
 * keeps out.
 */
const ANUBIS_CHALLENGE_PAGE_WORDS = 300;

export interface RobotsCache {
  available: boolean;
  url: string;
  status: number | null;
  groups: RobotsGroup[];
  error: string | null;
  /**
   * Set when the browser-named request did not get a robots file and the rules
   * were read as another client instead.
   */
  readAs?: { client: string; status: number | null; mitigation: string | null } | null;
}

type RobotsOutcome = Awaited<ReturnType<typeof fetchAs>>;

/**
 * A response that can be the site's robots rules: a 2xx text file that is
 * neither a challenge page nor HTML. An HTML body is a challenge or a fallback
 * index page, and neither holds robots rules.
 */
function isUsableRobots(outcome: RobotsOutcome): boolean {
  return (
    outcome.error === null &&
    outcome.status !== null &&
    outcome.status >= 200 &&
    outcome.status < 300 &&
    !isChallengeMitigation(outcome.mitigation) &&
    !/^\s*</.test(outcome.body.slice(0, 200))
  );
}

export async function loadRobots(
  url: string,
  options: Pick<AuditOptions, "timeoutMs">,
): Promise<RobotsCache> {
  const robotsUrl = `${originOf(url)}/robots.txt`;
  let outcome = await fetchAs(robotsUrl, BASELINE.userAgent, { timeoutMs: options.timeoutMs });
  let readAs: RobotsCache["readAs"] = null;

  // A browser-named request to /robots.txt can meet the edge's bot gate while
  // crawlers read the file: www.amnesty.org answered Cloudflare's 403 challenge
  // to the browser and HTTP 200 with 1,906 bytes of rules (`User-agent:
  // PerplexityBot` / `Disallow: /`) to GPTBot and curl on 30 Dec 2026, and
  // 0.4.15 reported "robots.txt could not be read (HTTP 403) … no rules" and
  // called PerplexityBot "bot allowed". www.decathlon.de was the same for the
  // browser (403) and curl (503), with the 2,183-byte file readable as GPTBot.
  // So when the browser-named answer is no robots file, read it as a plain
  // client and then as the crawlers, and use the first answer that is one.
  // A 404/410 stays the site's answer: the file is not there.
  const missing = outcome.error === null && (outcome.status === 404 || outcome.status === 410);
  if (!missing && !isUsableRobots(outcome)) {
    for (const identity of [CONTROL, ...BOTS]) {
      const alternate = await fetchAs(robotsUrl, identity.userAgent, { timeoutMs: options.timeoutMs });
      if (isUsableRobots(alternate)) {
        readAs = {
          client: identity.name,
          status: outcome.status,
          mitigation: outcome.mitigation,
        };
        outcome = alternate;
        break;
      }
    }
  }
  if (outcome.error) {
    return {
      available: false,
      url: robotsUrl,
      status: outcome.status,
      groups: [],
      error: outcome.error,
      readAs,
    };
  }
  if (outcome.status === 404 || outcome.status === 410) {
    return { available: false, url: robotsUrl, status: outcome.status, groups: [], error: null };
  }
  if (outcome.status === undefined || outcome.status === null || outcome.status >= 400) {
    return {
      available: false,
      url: robotsUrl,
      status: outcome.status,
      groups: [],
      error: `HTTP ${outcome.status} (treated as allow all)`,
      readAs,
    };
  }
  const groups = parseRobots(outcome.body);
  // A robots.txt that is really an HTML page is a common misconfiguration: the
  // server falls back to index.html for every path. It yields no rules, which
  // reads as "allowed" everywhere, so say what happened instead of staying quiet.
  const htmlInstead = groups.length === 0 && /^\s*</.test(outcome.body.slice(0, 200));
  return {
    available: true,
    url: robotsUrl,
    status: outcome.status,
    groups,
    error: htmlInstead
      ? "it is an HTML page, not a robots file (usually a fallback that serves index.html for every path)"
      : null,
    readAs,
  };
}

export function robotsVerdict(robots: RobotsCache, url: string, token: string): RobotsVerdict {
  if (!robots.available) {
    return {
      available: false,
      allowed: true,
      rule: null,
      robotsUrl: robots.url,
      status: robots.status,
    };
  }
  const decision = isAllowed(robots.groups, pathWithQueryOf(url), token);
  return {
    available: true,
    allowed: decision.allowed,
    rule: decision.rule,
    robotsUrl: robots.url,
    status: robots.status,
  };
}

export interface VerdictInput {
  bot: BotResult;
  baseline: BotResult;
  /**
   * The same URL fetched as a client no bot rule names (curl). Used to tell a
   * rule about this crawler from a rule about every client that is not a
   * browser. Null when the control request failed.
   */
  control?: BotResult | null;
  jsOnly: JsOnlyReport | null;
  /** True when the raw HTML looks like an application shell (near-empty body plus a root node). */
  spaShell: boolean;
}

/**
 * One verdict per bot, decided in priority order. The reason string is shown
 * verbatim in the report, so each branch names its evidence.
 */
export function decideVerdict(input: VerdictInput): BotVerdict {
  const { bot, baseline, jsOnly } = input;
  const control = input.control ?? null;
  const name = bot.bot;

  if (bot.error !== null || bot.status === null) {
    return {
      bot: name,
      verdict: "error",
      reason: `fetch failed: ${bot.error ?? "no response"}`,
      confidence: "measured",
    };
  }

  if (!bot.robots.allowed) {
    return {
      bot: name,
      verdict: "robots-blocked",
      reason: `robots.txt ${bot.robots.rule ?? "rule"} disallows ${pathWithQueryOf(bot.finalUrl ?? "")}`,
      confidence: "measured",
    };
  }

  // A challenge is the edge asking this client to prove that it is a browser.
  // The request never reached the origin, and answering takes JavaScript, which
  // no crawler runs — so the row is the gate, not the content. Measured 9 Dec
  // 2026 on amazon.de: AWS WAF answered GPTBot with HTTP 202 and no body while a
  // plain curl request got 2.7 MB, and 0.4.10 called that row "ok —
  // server-rendered content" because an empty page compares equal to an empty
  // baseline.
  if (isChallengeMitigation(bot.mitigation) && bot.wordCount < (bot.mitigation === "Anubis challenge" ? ANUBIS_CHALLENGE_PAGE_WORDS : CHALLENGE_PAGE_WORDS)) {
    const words = bot.wordCount === 0 ? "no page text" : `${bot.wordCount} words`;
    return {
      bot: name,
      verdict: "challenged",
      reason: `${bot.mitigation} (HTTP ${bot.status}, ${words}): a challenge page, not your content — answering it needs JavaScript, and a crawler does not run any`,
      confidence: "measured",
    };
  }

  // A block page served with HTTP 200 is a refusal, not content. Imperva
  // (formerly Incapsula) answers a request its bot rules refuse with HTTP 200
  // and a 1 kB incident page whose text reads "Request unsuccessful. Incapsula
  // incident ID: …". Measured 31 Dec 2026 on www.boehringer-ingelheim.com: a
  // plain browser request and all eight crawlers got that 6-word page, and
  // 0.4.15 printed `ok — server-rendered content, bot allowed` on every row
  // and told the owner to put the page's main copy in the server response.
  // Two clients behind the same page are an edge refusing both, named like any
  // other refusal; a crawler alone on the block page was refused the page.
  if (isBlockMitigation(bot.mitigation)) {
    if (isBlockMitigation(baseline.mitigation)) {
      return {
        bot: name,
        verdict: "error",
        reason: `HTTP ${bot.status} to the crawler and HTTP ${baseline.status} to a plain request: the edge in front of the origin refused both (${bot.mitigation})`,
        confidence: "measured",
      };
    }
    return {
      bot: name,
      verdict: "ua-blocked",
      reason: `HTTP ${bot.status} with the ${bot.mitigation} page for the bot, HTTP ${baseline.status} for a plain request`,
      confidence: "measured",
    };
  }

  if (bot.status !== null && bot.status < 400 && bot.htmlBytes === 0) {
    // No bytes at all is not a page, whatever the status says. AWS WAF answers
    // 202 with an empty body, and a proxy error page can arrive empty too; both
    // used to fall through to "ok" because every comparison rule needs text on
    // both sides and an empty page compares equal to an empty baseline.
    return {
      bot: name,
      verdict: "error",
      reason: `HTTP ${bot.status} with an empty body: the server sent nothing to this client, so there is no page to measure`,
      confidence: "measured",
    };
  }

  if (bot.status >= 400) {
    if (baseline.status !== null && baseline.status >= 400) {
      // Both clients were refused or failed, so the row says what the URL does
      // to everyone — but three different things hide behind "it fails", and
      // telling them apart is the difference between an owner checking their
      // certificate and an owner fixing nothing at all:
      //   404/410  the page is not there
      //   5xx      the server broke
      //   other 4xx  something in front of the origin said no to both of us
      // stackoverflow.com answered the crawler 402 (its "pay to crawl" code) and
      // a plain request 403; 0.4.12 called that "the URL itself fails", which is
      // false — a browser gets the page.
      const missing = (status: number): boolean => status === 404 || status === 410;
      if (missing(bot.status) && missing(baseline.status)) {
        return {
          bot: name,
          verdict: "error",
          reason: `HTTP ${bot.status} to the crawler and HTTP ${baseline.status} to a plain request: the page does not exist at that address`,
          confidence: "measured",
        };
      }
      if (bot.status >= 500 || baseline.status >= 500) {
        return {
          bot: name,
          verdict: "error",
          reason: `HTTP ${bot.status} to the crawler and HTTP ${baseline.status} to a plain request: the server failed on both, so there is no content to compare`,
          confidence: "measured",
        };
      }
      const edge = bot.mitigation ?? baseline.mitigation;
      return {
        bot: name,
        verdict: "error",
        reason: `HTTP ${bot.status} to the crawler and HTTP ${baseline.status} to a plain request: the edge in front of the origin refused both${edge ? ` (${edge})` : ""}`,
        confidence: "measured",
      };
    }
    if (isCrawlerSpecificRefusal(bot.status, baseline.status)) {
      // The site chose a status of its own (spiegel.de: 471, x.com: 402) or a
      // standard one; either way only the crawler got it, so it is a block and
      // the report has to say so instead of leaving an "error" the reader cannot act on.
      const note = isRefusal(bot.status)
        ? ""
        : ` — ${bot.status} is not a standard refusal code, but only this client gets it`;
      return {
        bot: name,
        verdict: "ua-blocked",
        reason: `HTTP ${bot.status} for the bot, HTTP ${baseline.status} for a plain request${note}`,
        confidence: "measured",
      };
    }
    return {
      bot: name,
      verdict: "error",
      reason: `HTTP ${bot.status}`,
      confidence: "measured",
    };
  }

  // A plain browser request can meet a bot wall while the site still lets a
  // named crawler through. gcc.gnu.org/bugzilla and gitlab.freedesktop.org
  // answer any "Mozilla" user agent with the Anubis proof-of-work page (HTTP
  // 200, the gate's own explanation, 222 words measured 28 Dec 2026) and serve
  // CCBot and a plain curl the real page (101 and 62 words). Using the gate's
  // word count as "what a browser gets" called that real page a stripped one
  // (ua-generic) and told the owner to serve copy the crawler already had.
  // A challenge page is not always short: vinted.de answered a browser-named
  // request with a 118-word Cloudflare gate (HTTP 403) while a plain curl and
  // all eight crawlers got the 961-word page (29 Dec 2026). A 4xx answer that
  // names a challenge product is the gate whatever its length.
  const baselineIsChallenge =
    isChallengeMitigation(baseline.mitigation) &&
    ((baseline.status !== null && baseline.status >= 400) ||
      baseline.wordCount <
        (baseline.mitigation === "Anubis challenge" ? ANUBIS_CHALLENGE_PAGE_WORDS : CHALLENGE_PAGE_WORDS));
  if (baselineIsChallenge) {
    return {
      bot: name,
      verdict: "ok",
      reason:
        bot.wordCount === 0
          ? `HTTP ${bot.status} with no readable text for the crawler while a plain browser request met the ${baseline.mitigation} (${baseline.wordCount} words): the gate let this crawler through to a page without server-rendered copy`
          : `HTTP ${bot.status} with ${bot.wordCount} words for the crawler while a plain browser request met the ${baseline.mitigation} (${baseline.wordCount} words): the gate let this crawler through to the page`,
      confidence: "measured",
    };
  }

  // Two shapes of "the crawler did not get the page the browser got":
  //  - different text at comparable volume (the classic per-UA template),
  //  - a stub against a substantial browser page. The second one used to slip
  //    through: a 21-word consent shell served to GPTBot while a browser got
  //    392 words was called `ok`, because the old rule only looked at pages of
  //    30 words or more on the crawler's side. A silent bot wall is exactly
  //    this shape, so it must be reported, not excused.
  // A page built for browsers and stripped for everything else says nothing
  // about how the site treats *this* crawler. Measured 8 Dec 2026 on bing.com:
  // GPTBot, curl, python-requests and wget receive byte-identical text (35
  // words) and a Chrome user agent gets 77, which the similarity rule below
  // reported as per-crawler cloaking. The control request is the difference
  // between "the site targets this bot" and "the site targets every client
  // that does not announce itself as a browser".
  const controlStub =
    control !== null &&
    control.error === null &&
    control.status !== null &&
    control.status < 400 &&
    control.wordCount > 0 &&
    control.wordCount < baseline.wordCount * 0.9;
  // Short pages make shingle similarity noisy: bing.com serves one crawler 37
  // words and the others 35, with the same navigation and one word repeated, and
  // a similarity floor alone called that one crawler "cloaked" (23% similar).
  // So the same short page also counts as the same page when the two word counts
  // are within a handful of words of each other.
  const countsMatch = control !== null && Math.abs(bot.wordCount - control.wordCount) <= Math.max(5, Math.round(control.wordCount * 0.15));
  const receiptIsTheClientNotTheCrawler =
    controlStub &&
    control !== null &&
    bot.wordCount > 0 &&
    bot.wordCount < baseline.wordCount * 0.9 &&
    (similarity(bot.text, control!.text) >= 0.8 || countsMatch);

  const similarButDifferent =
    bot.similarityToBaseline !== null &&
    bot.similarityToBaseline < 0.5 &&
    bot.wordCount >= 30 &&
    baseline.wordCount >= 30 &&
    bot.wordCount < baseline.wordCount;
  const aStubAgainstRealContent =
    baseline.status !== null &&
    baseline.status < 400 &&
    baseline.wordCount >= 100 &&
    bot.wordCount < baseline.wordCount * 0.2;
  if (receiptIsTheClientNotTheCrawler) {
    return {
      bot: name,
      verdict: "ua-generic",
      reason: `${bot.wordCount} words to the crawler and ${control!.wordCount} to a plain curl request, against ${baseline.wordCount} to a browser — the same stripped page goes to every client that is not a browser`,
      confidence: "measured",
    };
  }

  if (similarButDifferent || aStubAgainstRealContent) {
    const edge = bot.mitigation === null ? "" : ` (${bot.mitigation})`;
    return {
      bot: name,
      verdict: "cloaked",
      reason: similarButDifferent
        ? `text only ${(bot.similarityToBaseline! * 100).toFixed(0)}% similar to the browser version (${bot.wordCount} vs ${baseline.wordCount} words)`
        : `HTTP ${bot.status} with ${bot.wordCount} words for the crawler while a browser gets ${baseline.wordCount} — a server-side difference, not a rendering one${edge}`,
      confidence: similarButDifferent ? "heuristic" : "measured",
    };
  }

  if (
    baseline.status !== null &&
    baseline.status < 400 &&
    baseline.wordCount >= 30 &&
    bot.wordCount === 0
  ) {
    return {
      bot: name,
      verdict: "cloaked",
      reason: `HTTP ${bot.status} with no readable text, while a browser gets ${baseline.wordCount} words`,
      confidence: "measured",
    };
  }

  if (jsOnly && jsOnly.renderedWords >= 50 && bot.wordCount < jsOnly.renderedWords * 0.5) {
    const missing = Math.max(
      0,
      Math.round((1 - bot.wordCount / Math.max(1, jsOnly.renderedWords)) * 100),
    );
    return {
      bot: name,
      verdict: "js-dependent",
      reason: `raw HTML carries ${bot.wordCount} of the ${jsOnly.renderedWords} words a browser renders (${missing}% missing)`,
      confidence: "measured",
    };
  }

  if (input.spaShell) {
    // The plain browser request is an application shell, but a crawler can be
    // served a real page all the same: www.instagram.com answers every AI
    // crawler with a 120-word login page while a plain browser request gets a
    // 1-word shell (27 Dec 2026). That crawler is not waiting for JavaScript.
    // Calling its row js-dependent put "the raw HTML is an application shell
    // (1 words)" next to a word count of 120 and told the reader the crawlers
    // "get almost nothing".
    if (bot.wordCount >= 30) {
      return {
        bot: name,
        verdict: "ok",
        reason: `HTTP ${bot.status} with ${bot.wordCount} words for the crawler while a plain browser request gets an application shell (${baseline.wordCount} words): server-rendered content, bot allowed`,
        confidence: "measured",
      };
    }
    return {
      bot: name,
      verdict: "js-dependent",
      reason: `the raw HTML is an application shell (${baseline.wordCount} words); repeat with --render to measure what JavaScript adds`,
      confidence: "heuristic",
    };
  }

  if (bot.wordCount === 0 && baseline.wordCount === 0) {
    // Both sides got a script-only page (no readable text either way). Nothing
    // differs by crawler, but calling it "server-rendered content" contradicts
    // the warning that the HTML carries no readable text at all.
    return {
      bot: name,
      verdict: "ok",
      reason: `HTTP ${bot.status} with no readable text for the browser either — nothing differs by crawler, but the page carries no server-rendered copy`,
      confidence: "measured",
    };
  }

  return {
    bot: name,
    verdict: "ok",
    reason: "server-rendered content, bot allowed",
    confidence: "measured",
  };
}

export function collectFindings(
  baseline: BotResult,
  verdicts: BotVerdict[],
  jsOnly: JsOnlyReport | null,
  renderError: string | null,
  spaShell = false,
  robots: RobotsCache | null = null,
  results: BotResult[] = [],
  control: BotResult | null = null,
  shellBasis: "mount-node" | "inline-script" | "document-size" | null = null,
): Finding[] {
  /** The bot-management product that answered these bots, if one left a trace. */
  const edgeOf = (names: string[]): string | null =>
    results.find((bot) => names.includes(bot.bot) && bot.mitigation !== null)?.mitigation ??
    (isChallengeMitigation(baseline.mitigation) ? null : baseline.mitigation);
  const findings: Finding[] = [];
  const byVerdict = new Map<Verdict, string[]>();
  for (const v of verdicts) {
    const list = byVerdict.get(v.verdict) ?? [];
    list.push(v.bot);
    byVerdict.set(v.verdict, list);
  }

  if (baseline.error) {
    findings.push({
      level: "error",
      message: `A browser cannot load this URL either (${baseline.error}). Fix that first.`,
    });
  } else if (baseline.mitigation === "Anubis challenge") {
    // Anubis is a proof-of-work bot wall the site runs itself; it answers HTTP
    // 200 with its own page and decides who is challenged by user-agent rules
    // in its policy file — not by IP verification, which is how a CDN exempts
    // crawlers, and not by robots.txt.
    const letThrough = verdicts.some((v) => v.verdict === "ok" || v.verdict === "js-dependent" || v.verdict === "cloaked" || v.verdict === "ua-generic");
    findings.push({
      level: "error",
      message: `A plain request met the Anubis challenge (HTTP ${baseline.status}, ${baseline.wordCount} words): this site is behind Anubis, a proof-of-work bot wall, and the page that answered the browser is the gate, not the content. ${
        letThrough
          ? "Anubis decides by the user-agent rules in its policy file (anubis.techaro.lol), not by robots.txt; the rows below show what that policy sent each crawler."
          : "Nothing below is a content verdict until a browser has solved the challenge. Anubis decides by the user-agent rules in its policy file (anubis.techaro.lol), not by robots.txt."
      }`,
    });
  } else if (isChallengeMitigation(baseline.mitigation)) {
    // A challenge can answer the browser-named request while the edge serves
    // crawlers the page. Measured 29 Dec 2026 on vinted.de: the request that
    // named itself Chrome on macOS got a 118-word Cloudflare gate (HTTP 403),
    // a plain curl and all eight crawlers got the 961-word page — and the
    // report said "Nothing below is a content verdict" over eight `ok` rows and
    // "The page itself returned HTTP 403 to a normal browser" while a plain
    // client was served the page. On allianz.de (same day) ClaudeBot was let
    // through the Cloudflare gate while seven crawlers were challenged.
    const letThrough = verdicts.filter((v) => v.verdict === "ok").map((v) => v.bot);
    const challengedRows = byVerdict.get("challenged") ?? [];
    findings.push({
      level: "error",
      message:
        letThrough.length > 0
          ? `A plain request met ${baseline.mitigation} (HTTP ${baseline.status}, ${baseline.wordCount} words): this is a rule at the edge, and the page that answered the browser request is the gate, not the content. ${
              letThrough.length === verdicts.length
                ? `All ${letThrough.length} crawler rows below got the page through it`
                : `${letThrough.join(", ")} got the page through it`
            }${
              challengedRows.length > 0
                ? `; the rows marked challenged are the gate, not your content`
                : ""
            }.`
          : `A plain request met ${baseline.mitigation} too (${
              baseline.status !== null && baseline.status >= 400
                ? `HTTP ${baseline.status}, no page`
                : `HTTP ${baseline.status}, ${baseline.wordCount} words`
            }). Nothing below is a content verdict until a browser passes the check: ${
              baseline.status !== null && baseline.status >= 400
                ? "this is a rule at the edge, and verified crawlers are normally exempted there by IP, not by user agent."
                : "a challenge asks the client to run JavaScript, and a crawler does not run any."
            }`,
    });
  } else if (isBlockMitigation(baseline.mitigation)) {
    // Imperva's refusal page arrives as HTTP 200, so it never reaches the
    // status checks below: without this branch the gate's 6 words were called
    // "server-rendered content, bot allowed" and a thin page to rewrite.
    // Measured 31 Dec 2026 on www.boehringer-ingelheim.com.
    const letThrough = verdicts.filter((v) => v.verdict === "ok").map((v) => v.bot);
    findings.push({
      level: "error",
      message:
        letThrough.length > 0
          ? `A plain request met the ${baseline.mitigation} page (HTTP ${baseline.status}, ${baseline.wordCount} words): the edge in front of your origin refused the browser request, and the page that answered is the gate, not the content. ${letThrough.join(", ")} got the page through it.`
          : `The edge in front of your origin refused a plain request too (HTTP ${baseline.status}, ${baseline.mitigation}). Nothing below is a content verdict until that is answered.`,
    });
  } else if (baseline.status !== null && baseline.status >= 400) {
    const what = isRefusal(baseline.status)
      ? "The edge in front of your origin refused a plain request"
      : "The URL returns an error to a plain request";
    // Some crawlers can be served a page while the plain request is refused:
    // www.yahoo.co.jp answered the browser-named request and six crawlers
    // HTTP 403 (a notice that the site is not available in the EEA) and
    // Googlebot HTTP 200 with 230 words on 1 Jan 2027. "Nothing below is a
    // content verdict" is false of that row, and "too" is false about the
    // plain request, which was the one refused.
    const letThrough = verdicts.filter((v) => v.verdict === "ok").map((v) => v.bot);
    findings.push({
      level: "error",
      message:
        letThrough.length > 0
          ? `${what} (HTTP ${baseline.status}) while ${letThrough.join(", ")} got a page through it. The other rows show what the refusal sent them.`
          : `${what} too (HTTP ${baseline.status}). Nothing below is a content verdict until that is answered.`,
    });
  } else if (baseline.status !== null && baseline.status >= 300 && baseline.status < 400) {
    // fetchAs follows redirects, so a 3xx that survives here had no Location
    // header: the client stopped at the redirect answer, whose body is a gate
    // or an empty stub, never the page. Seen on www.faz.net on 25 Dec 2026 —
    // a 302 with a script-only body to a plain browser request, while the
    // crawlers were served the article.
    findings.push({
      level: "warn",
      message: `The plain request ended at HTTP ${baseline.status} instead of a page, so the browser version of the page was not measured.`,
    });
  }

  const errored = byVerdict.get("error");
  if (errored && errored.length > 0) {
    // A row without an answer is not a clean row. Seen on kleinanzeigen.de on
    // 25 Dec 2026: all eight crawlers lost the connection mid-response while a
    // plain request got the page, and the report closed with "No
    // crawler-visible problem found on this URL."
    // One line per cause: on www.adidas.de (29 Dec 2026) Googlebot answered
    // HTTP 403, six crawlers timed out and one lost the HTTP/2 stream, and
    // naming all eight "no answer within 15s" was wrong for the two that did
    // answer or failed differently.
    const errorOf = new Map(results.map((bot) => [bot.bot, bot.error]));
    const byReason = new Map<string, string[]>();
    const answeredErrors: string[] = [];
    for (const name of errored) {
      const reason = errorOf.get(name) ?? null;
      if (reason === null) {
        answeredErrors.push(name);
      } else {
        const names = byReason.get(reason) ?? [];
        names.push(name);
        byReason.set(reason, names);
      }
    }
    for (const [reason, names] of byReason) {
      findings.push({
        level: "warn",
        message: `${names.join(", ")} could not be measured: ${reason}. These rows carry no answer, so the report cannot say whether the page was served to them.`,
      });
    }
    if (answeredErrors.length > 0) {
      findings.push({
        level: "warn",
        message: `${answeredErrors.join(", ")} got an error answer instead of a page; the rows above name the status.`,
      });
    }
  }

  if (robots && robots.available && robots.readAs) {
    // Say which client read the rules when the browser-named request did not:
    // the verdicts below rest on a file that request could not see.
    const read = robots.readAs;
    const answered = `HTTP ${read.status ?? "no answer"}${read.mitigation ? `, ${read.mitigation}` : ""}`;
    const who = read.client === CONTROL.name ? "a plain curl request" : `a request naming ${read.client}`;
    findings.push({
      level: "info",
      message: `robots.txt answered the browser-named request with ${answered}, so the rules were read as ${who}.`,
    });
  }
  if (robots && robots.error && !robots.available) {
    // RFC 9309: a robots.txt a crawler cannot read is not "no rules", it is
    // "do not crawl". Saying "bot allowed" over a broken robots.txt is the one
    // false reassurance a checker must not give.
    const detail = robots.error.replace(/ \(treated as allow all\)$/, "");
    const status = /\bHTTP (\d{3})\b/.exec(detail)?.[1];
    const consequence =
      status === "429" || (status !== undefined && Number(status) >= 500)
        ? "A crawler that cannot read robots.txt must treat the whole site as disallowed until it can (RFC 9309), Google included; fix this before the rows below mean anything."
        : "Without a readable robots.txt there are no rules, so every crawler is allowed by default; check that /robots.txt is served by the site and not by a proxy error page.";
    findings.push({
      level: "warn",
      message: `robots.txt at ${robots.url} could not be read (${detail}). ${consequence}`,
    });
  } else if (robots && robots.error) {
    findings.push({ level: "info", message: `robots.txt at ${robots.url} was served, but ${robots.error}.` });
  }

  const jsDependent = byVerdict.get("js-dependent");
  if (jsDependent && jsDependent.length > 0) {
    const jsWords = results.filter((b) => jsDependent.includes(b.bot)).map((b) => b.wordCount);
    const mostWords = jsWords.length > 0 ? Math.max(...jsWords) : 0;
    const detail = jsOnly && jsOnly.renderedWords > 0
      ? `${Math.max(0, Math.round((1 - baseline.wordCount / jsOnly.renderedWords) * 100))}% of the text a browser renders (${baseline.wordCount} of ${jsOnly.renderedWords} words) never reaches them`
      : `the raw HTML is an application shell (${baseline.wordCount} words) and their rows carry at most ${mostWords} words`;
    // Googlebot renders JavaScript, as the INFO line right below this WARN
    // says. Saying "these crawlers do not run JavaScript" about a list that
    // includes Googlebot contradicted that line in the same report (www.dw.com,
    // 30 Dec 2026: Googlebot was the only js-dependent row).
    const because = jsDependent.includes("Googlebot")
      ? ""
      : ", because these crawlers do not run JavaScript";
    findings.push({
      level: "warn",
      message: `JavaScript-only content for ${jsDependent.join(", ")}: ${detail}${because}.`,
    });
    const first = jsOnly?.sample[0];
    if (first) {
      findings.push({ level: "info", message: `First missing sentence: "${first}"` });
    }
    if (jsDependent.includes("Googlebot")) {
      findings.push({
        level: "info",
        message:
          "Googlebot is the exception: it renders JavaScript before indexing, so its row is a lower bound for Google. GPTBot, ClaudeBot, PerplexityBot and the other AI fetchers stop at the raw HTML.",
      });
    }
  }

  const generic = byVerdict.get("ua-generic");
  if (generic && generic.length > 0 && control) {
    findings.push({
      level: "warn",
      message: `${generic.join(", ")} ${generic.length === 1 ? "receives" : "receive"} ${control.wordCount} words, the same page a plain curl request gets, while a browser gets ${baseline.wordCount}. The rule in front of the site is about clients that are not browsers, not about these crawlers.`,
    });
  }

  const challenged = byVerdict.get("challenged");
  if (challenged && challenged.length > 0) {
    const first = results.find((bot) => challenged.includes(bot.bot) && bot.mitigation !== null);
    const product = first?.mitigation ?? "A challenge";
    findings.push({
      level: "warn",
      message: `${challenged.join(", ")} met ${product} instead of the page. A challenge asks the client to run JavaScript and prove it is a browser; AI crawlers do not, so what they receive is the gate, not your content.`,
    });
  }

  const cloaked = byVerdict.get("cloaked");
  if (cloaked && cloaked.length > 0) {
    findings.push({
      level: "warn",
      message: `${cloaked.join(", ")} ${cloaked.length === 1 ? "receives" : "receive"} materially different text than a browser for the same URL. That is either deliberate cloaking or bot-specific templating.`,
    });
  }

  const uaBlocked = byVerdict.get("ua-blocked");
  if (uaBlocked && uaBlocked.length > 0) {
    const edge = edgeOf(uaBlocked);
    const codes = Array.from(
      new Set(
        results
          .filter((bot) => uaBlocked.includes(bot.bot) && typeof bot.status === "number")
          .map((bot) => bot.status as number),
      ),
    ).sort((a, b) => a - b);
    const codeText = codes.length === 0 ? "" : ` (HTTP ${codes.join(", ")})`;
    // Same case as in advice.ts: a CDN that verifies Googlebot by address refuses
    // a request that merely claims the name, and every other crawler is served.
    const googleAlone =
      uaBlocked.length === 1 &&
      uaBlocked[0] === "Googlebot" &&
      results.filter((bot) => bot.bot !== "Googlebot" && bot.status !== null && bot.status < 400).length >= 3;
    findings.push({
      level: "warn",
      message: googleAlone
        ? `Googlebot is refused by the server${codeText}${edge ? ` — ${edge}` : ""} while every AI crawler was served. That is what CDN verification of Googlebot looks like from anywhere but Google; check Search Console before treating it as a block.`
        : isChallengeMitigation(baseline.mitigation)
          ? `${uaBlocked.join(", ")} ${uaBlocked.length === 1 ? "is" : "are"} refused by the server${codeText}${edge ? ` — ${edge}` : ""} while a plain request met the ${baseline.mitigation} too (HTTP ${baseline.status}, ${baseline.wordCount} words). Check CDN/WAF bot rules, not robots.txt.`
          : `${uaBlocked.join(", ")} ${uaBlocked.length === 1 ? "is" : "are"} refused by the server${codeText}${edge ? ` — ${edge}` : ""} while a plain request gets the page. Check CDN/WAF bot rules, not robots.txt.`,
    });
  }

  const robotsBlocked = byVerdict.get("robots-blocked");
  if (robotsBlocked && robotsBlocked.length > 0) {
    findings.push({
      level: "info",
      message: `robots.txt asks ${robotsBlocked.join(", ")} not to crawl this URL. Compliant crawlers stop there, so the text they get does not matter.`,
    });
  }

  if (spaShell) {
    const shape =
      shellBasis === "inline-script"
        ? " plus a large inline script"
        : shellBasis === "document-size"
          ? ` in a ${Math.round(baseline.htmlBytes / 1000)} kB document`
          : " plus an empty mount node";
    findings.push({
      level: "warn",
      message: `The raw HTML looks like an application shell (${baseline.wordCount} words of text${shape}). Add --render to measure exactly what JavaScript adds.`,
    });
  }

  // A page that is thin for the browser's plain request is not thin for
  // crawlers when they were served a real one: www.instagram.com answers every
  // crawler with a 122-word login page while a plain browser request gets a
  // 1-word shell (27 Dec 2026). "Thin pages are hard for any crawler to make
  // sense of" was then false for all eight crawlers, and the advice told the
  // owner to move copy into a server response that already carried it.
  // www.dm.de (29 Dec 2026) is the same shape with one crawler left out: seven
  // crawlers got the 1,778-word page while a plain browser request and
  // meta-externalagent got the 7-word shell. "Thin pages are hard for any
  // crawler" is still false there — one crawler with the page is enough to
  // show the server response carries it — and the js-dependent warning names
  // the crawler that got the shell.
  const answered = results.filter((b) => b.error === null && b.status !== null && b.status < 400);
  const crawlersGotThePage = spaShell && answered.some((b) => b.wordCount >= 30);

  if (
    baseline.error === null &&
    baseline.status !== null &&
    baseline.status >= 200 &&
    baseline.status < 300 &&
    !isChallengeMitigation(baseline.mitigation) &&
    !isBlockMitigation(baseline.mitigation)
  ) {
    if (baseline.wordCount === 0 && baseline.htmlBytes !== 0 && !crawlersGotThePage) {
      // www.dazn.com (1 Jan 2027) answered the plain request with a 0-word
      // application shell and all eight crawlers with an 822-word page: "The
      // raw HTML has no readable text at all" described what the browser
      // request got and contradicted eight rows that carried the text. The
      // shell note above still says what the browser request got.
      findings.push({
        level: "warn",
        message:
          "The raw HTML has no readable text at all. Either the page is a JavaScript shell or it is not HTML.",
      });
    } else if (baseline.wordCount > 0 && baseline.wordCount < 30 && !crawlersGotThePage) {
      // A challenge page is three or four words by design, and a refusal or
      // error page is the gate's words, not the site's copy; calling either a
      // thin page sends a site owner to rewrite text no crawler ever received.
      findings.push({
        level: "info",
        message: `Only ${baseline.wordCount} words of text in the raw HTML. Thin pages are hard for any crawler to make sense of.`,
      });
    }
  }

  if (renderError) {
    findings.push({ level: "info", message: `Rendered comparison skipped: ${renderError}` });
  }

  if (findings.length === 0) {
    findings.push({ level: "info", message: "No crawler-visible problem found on this URL." });
  }
  return findings;
}

function toBotResult(
  bot: BotIdentity,
  outcome: Awaited<ReturnType<typeof fetchAs>>,
  robots: RobotsVerdict,
  baselineText: string | null,
): BotResult {
  const page = extractPage(outcome.body);
  const hasText = page.text.length > 0;
  return {
    bot: bot.name,
    status: outcome.status,
    finalUrl: outcome.finalUrl,
    redirects: outcome.redirects,
    durationMs: outcome.durationMs,
    htmlBytes: outcome.bodyBytes,
    title: page.title,
    description: page.description,
    text: page.text,
    wordCount: page.wordCount,
    robots,
    similarityToBaseline:
      baselineText !== null && hasText ? similarity(page.text, baselineText) : null,
    error: outcome.error,
    server: outcome.server,
    mitigation: outcome.mitigation,
  };
}

export async function auditUrl(
  rawUrl: string,
  bots: BotIdentity[],
  options: AuditOptions,
): Promise<PageReport> {
  const url = new URL(rawUrl).toString();
  const now = options.now ?? (() => new Date());

  const robots = options.checkRobots
    ? await loadRobots(url, options)
    : {
        available: false,
        url: `${originOf(url)}/robots.txt`,
        status: null,
        groups: [],
        error: null,
      };
  const robotsForAll = robotsVerdict(robots, url, "*");

  const baselineGate = (outcome: Awaited<ReturnType<typeof fetchAs>>): boolean =>
    outcome.error === null &&
    (isChallengeMitigation(outcome.mitigation) ||
      (outcome.status !== null && outcome.status < 400 && outcome.bodyBytes === 0));

  let baselineOutcome = await fetchAs(url, BASELINE.userAgent, {
    timeoutMs: options.timeoutMs,
    maxBodyBytes: options.maxBodyBytes,
  });
  let baseline = toBotResult(BASELINE, baselineOutcome, robotsForAll, null);
  let gateNote: string | null = null;

  // A challenge is a per-request decision at the edge, not a property of the
  // site: measured on amazon.de on 9 Dec 2026, four of ten identical requests
  // received the 2.7 MB page and six received "202, empty body, challenge".
  // Asking once more costs one request and turns "nothing was measured" into
  // "the answer changed between two identical requests", which is the truth a
  // site owner needs.
  if (baselineGate(baselineOutcome)) {
    await sleep(Math.max(800, options.delayMs));
    const second = await fetchAs(url, BASELINE.userAgent, {
      timeoutMs: options.timeoutMs,
      maxBodyBytes: options.maxBodyBytes,
    });
    const secondResult = toBotResult(BASELINE, second, robotsForAll, null);
    if (!baselineGate(second) && secondResult.wordCount > baseline.wordCount) {
      const first = baseline.mitigation ?? `HTTP ${baseline.status} with no body`;
      gateNote = `The first request was answered with ${first}; an identical second request got the page (${secondResult.wordCount} words). This site's answer to the same client changes between requests, so one check is a sample, not its rule.`;
      baselineOutcome = second;
      baseline = secondResult;
    }
  }
  const baselineText = baseline.text.length > 0 ? baseline.text : null;

  // One request as a client no bot rule names, so a thin page can be attributed
  // to the crawler or to "not a browser" instead of guessed.
  await sleep(options.delayMs);
  const controlOutcome = await fetchAs(url, CONTROL.userAgent, {
    timeoutMs: options.timeoutMs,
    maxBodyBytes: options.maxBodyBytes,
  });
  const control =
    controlOutcome.status === null || controlOutcome.status >= 300
      ? null
      : toBotResult(CONTROL, controlOutcome, robotsForAll, baselineText);
  const shellCheck = looksLikeSpaShell(baselineOutcome.body, baseline.wordCount);

  const results: BotResult[] = [];
  for (const bot of bots) {
    await sleep(options.delayMs);
    const outcome = await fetchAs(url, bot.userAgent, {
      timeoutMs: options.timeoutMs,
      maxBodyBytes: options.maxBodyBytes,
    });
    results.push(
      toBotResult(bot, outcome, robotsVerdict(robots, url, bot.robotsToken), baselineText),
    );
  }

  let render = null;
  let renderError: string | null = null;
  let jsOnly: JsOnlyReport | null = null;

  if (options.renderer) {
    try {
      const rendered = await options.renderer(url);
      render = rendered;
      if (rendered.ok) {
        jsOnly = jsOnlyReport(baseline.text, rendered.text);
      } else {
        renderError = rendered.error ?? "renderer failed";
      }
    } catch (err) {
      renderError = err instanceof Error ? err.message : String(err);
    }
  }

  // A shell stays a heuristic only when no render actually succeeded. If a
  // renderer was configured but failed, claiming "server-rendered content" would
  // be a measured-sounding answer to a question nobody measured.
  // The shell heuristic describes the page a plain browser request received;
  // on a challenge or an error answer that markup is the gate's, not the
  // site's: canva.com answered 0.4.15 with a 754 kB Cloudflare 403 challenge
  // and expedia.de with a 429, and both reports warned "the raw HTML looks
  // like an application shell" and told the owner to add --render on a
  // response that is not a page.
  const plainIsAPage =
    baseline.error === null &&
    baseline.status !== null &&
    baseline.status >= 200 &&
    baseline.status < 300 &&
    !isChallengeMitigation(baseline.mitigation);
  const spaShell = shellCheck.shell && jsOnly === null && plainIsAPage;

  const verdicts = results.map((bot) => decideVerdict({ bot, baseline, control, jsOnly, spaShell }));
  const findings = collectFindings(
    baseline,
    verdicts,
    jsOnly,
    renderError,
    spaShell,
    robots,
    results,
    control,
    shellCheck.basis,
  );
  if (gateNote !== null) findings.push({ level: "warn", message: gateNote });
  const usage = resolveUsage(robots.groups, pathWithQueryOf(url), BASELINE.robotsToken);

  const page = {
    url,
    fetchedAt: now().toISOString(),
    httpStatus: baseline.status,
    robotsUrl: robots.url,
    robotsStatus: robots.status,
    baseline,
    control,
    bots: results,
    render,
    jsOnly,
    verdicts,
    findings,
    usage,
  } as unknown as PageReport;

  return { ...page, advice: adviceForPage(page) };
}
