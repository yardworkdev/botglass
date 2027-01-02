/**
 * What to do about a finding.
 *
 * A verdict says what is wrong; advice says what to change, grouped by cause so
 * eight bots with the same problem produce one instruction, not eight. Agents
 * act on this list, so it stays short and every line names a change.
 */

import { isBlockMitigation, isChallengeMitigation, isRefusal } from "./fetch.js";
import type { BotVerdict, PageReport, Verdict } from "./types.js";

const THIN_PAGE_WORDS = 50;

/** "GPTBot", "GPTBot and ClaudeBot", "4 bots". */
function listBots(bots: string[]): string {
  if (bots.length === 0) return "The crawlers";
  if (bots.length === 1) return bots[0] as string;
  if (bots.length === 2) return `${bots[0]} and ${bots[1]}`;
  if (bots.length <= 4) return `${bots.slice(0, -1).join(", ")} and ${bots[bots.length - 1]}`;
  return `${bots.length} crawlers`;
}

/**
 * Who a fix line is about. The per-bot list lives in the JSON and in the verdict
 * table; a fix line that names four crawlers individually overflows the width
 * the terminal prints it in, so beyond one crawler the count carries.
 */
function collapseBots(bots: string[]): string {
  if (bots.length === 1) return bots[0] as string;
  return `${bots.length} crawlers`;
}

function groupByVerdict(verdicts: BotVerdict[]): Map<Verdict, string[]> {
  const groups = new Map<Verdict, string[]>();
  for (const verdict of verdicts) {
    if (verdict.verdict === "ok") continue;
    const list = groups.get(verdict.verdict) ?? [];
    list.push(verdict.bot);
    groups.set(verdict.verdict, list);
  }
  return groups;
}

function usageAdvice(page: PageReport): string[] {
  const usage = page.usage;
  if (!usage) return [];
  const out: string[] = [];

  if (usage.unknownCategories.length > 0) {
    out.push(
      `Content-Usage uses the label "${usage.unknownCategories[0]}", which is not in the draft vocabulary (train-ai, ai-use, search); crawlers ignore unknown labels, so this declaration has no effect.`,
    );
  }

  if (usage.malformed.length > 0) {
    out.push(
      `robots.txt has a Content-Usage value we cannot parse ("${usage.malformed[0]}"): write a structured-field dictionary with an explicit y or n, for example "train-ai=n".`,
    );
  }

  // Content-Usage states a usage preference, not crawl permission. Allowing a
  // fetch while declaring train-ai=n (or blocking one crawler while declaring
  // train-ai=y for another) is not a contradiction; those are separate stages.
  // Values other than y and n leave the category unknown, not "ask first".

  return out;
}

/** Page-level advice that is not tied to a single bot. */
function pageAdvice(page: PageReport, alreadyMentionsJs: boolean, alreadyMentionsEdge: boolean): string[] {
  const out: string[] = [];
  if (
    page.httpStatus !== null &&
    page.httpStatus >= 400 &&
    !alreadyMentionsEdge &&
    !isChallengeMitigation(page.baseline.mitigation)
  ) {
    // A challenge answer is an edge rule that a real browser passes by running
    // JavaScript, not a page that breaks for browsers: vinted.de served its
    // page to a plain curl and every crawler while a browser-named request got
    // Cloudflare's 403 (29 Dec 2026).
    out.push(`The page itself returned HTTP ${page.httpStatus} to a normal browser.`);
  }
  const baselineWords = page.baseline.wordCount;
  // A shell for the browser's plain request, but a real page for the crawlers
  // that answered (www.instagram.com, 27 Dec 2026): telling the owner to put
  // the main copy in the server response is advice about a page the crawlers
  // did not get, and it sat next to eight `ok` rows carrying 122 words each.
  // www.dm.de (29 Dec 2026) is the same shape with seven of eight crawlers
  // served the 1,778-word page (meta-externalagent got the 7-word shell, and
  // the js-dependent line names it) — one crawler with the page is enough to
  // show that the server response carries the copy.
  const answered = page.bots.filter((bot) => bot.error === null && bot.status !== null && bot.status < 400);
  const crawlersGotThePage =
    baselineWords < 30 && answered.some((bot) => bot.wordCount >= 30);
  // A fetch that failed measured nothing, and word count is not a content
  // finding: advice about moving copy out of a script is wrong when the page
  // never arrived. A challenge page is the same case — its word count measures
  // the gate, not the article.
  if (
    page.baseline.error === null &&
    !isChallengeMitigation(page.baseline.mitigation) &&
    !isBlockMitigation(page.baseline.mitigation) &&
    page.baseline.htmlBytes !== 0 &&
    page.httpStatus !== null &&
    page.httpStatus >= 200 &&
    page.httpStatus < 300 &&
    baselineWords < THIN_PAGE_WORDS &&
    !crawlersGotThePage
  ) {
    out.push(
      `Only ${baselineWords} words of text in the HTML: put the page's main copy in the server response, not behind a script.`,
    );
  }
  if (!alreadyMentionsJs && page.jsOnly && page.jsOnly.ratio >= 0.5) {
    out.push(
      `${(page.jsOnly.ratio * 100).toFixed(0)}% of the rendered text is JavaScript-only; treat server rendering as the fix, not an optimisation.`,
    );
  }
  return out;
}

/** Deduplicated, ordered fix list for one page. Empty when every bot is fine. */
export function adviceForPage(page: PageReport): string[] {
  const groups = groupByVerdict(page.verdicts);
  const out: string[] = [];

  const errors = groups.get("error");
  let edgeCovered = false;
  if (errors) {
    const statusOf = new Map(page.bots.map((bot) => [bot.bot, bot.status]));
    // A status can arrive on headers and the body still never finish, so the
    // fetch's own error — not the status — decides "the request failed".
    const errorOf = new Map(page.bots.map((bot) => [bot.bot, bot.error]));
    const unreachable = errors.filter((name) => errorOf.get(name) !== null && errorOf.get(name) !== undefined);
    const refused = errors.filter(
      (name) => isRefusal(statusOf.get(name) ?? null) && isRefusal(page.baseline.status),
    );
    const answered = errors.filter(
      (name) => !unreachable.includes(name) && !refused.includes(name),
    );

    if (refused.length > 0) {
      // The refusal code can differ between crawlers: on www.theatlantic.com
      // (30 Dec 2026) four got HTTP 403 and meta-externalagent HTTP 402, and
      // naming all five "refused HTTP 403" came from the first row alone.
      const byStatus = new Map<number, string[]>();
      for (const name of refused) {
        const botStatus = statusOf.get(name);
        if (typeof botStatus !== "number") continue;
        const names = byStatus.get(botStatus) ?? [];
        names.push(name);
        byStatus.set(botStatus, names);
      }
      const status = statusOf.get(refused[0] as string) ?? null;
      const edge = page.bots.find((bot) => refused.includes(bot.bot) && bot.mitigation !== null)?.mitigation ?? null;
      const cause =
        edge !== null
          ? "the edge's bot rules"
          : status === 429
            ? "rate limits at your edge"
            : status === 401
              ? "authentication at your edge"
              : "bot management at your edge";
      edgeCovered = true;
      const parts = Array.from(byStatus.entries()).map(
        ([code, names]) =>
          `${collapseBots(names)} ${names.length === 1 ? "was" : "were"} refused HTTP ${code}${edge ? ` by ${edge}` : ""}`,
      );
      // The plain request can carry a different status than every crawler:
      // on www.politico.com and www.tumblr.com (2 Jan 2027) the crawlers got
      // HTTP 402 / 406 while a plain request got HTTP 403, and 0.4.16 still
      // said "a plain request (no JavaScript) got the same".
      const baselineStatus = page.baseline.status;
      const sameAsPlain =
        baselineStatus !== null && refused.every((name) => statusOf.get(name) === baselineStatus);
      const plainRequest = sameAsPlain
        ? "a plain request (no JavaScript) got the same"
        : `a plain request (no JavaScript) got HTTP ${baselineStatus}`;
      out.push(`${parts.join(", ")}; ${plainRequest}. Check ${cause}, not robots.txt.`);
    }
    if (answered.length > 0) {
      const status = statusOf.get(answered[0] as string) ?? null;
      // Imperva's refusal page is served with HTTP 200, so it is not counted
      // as a refusal by status: the rows are errors and the plain request met
      // the same block page. Saying "while a plain request loads the page" was
      // false on www.boehringer-ingelheim.com (31 Dec 2026).
      if (isBlockMitigation(page.baseline.mitigation)) {
        const blockName =
          page.baseline.mitigation === "Imperva block"
            ? "Imperva's block page"
            : page.baseline.mitigation === "Akamai reference error"
              ? "an Akamai reference error page"
              : page.baseline.mitigation === "Cloudflare block"
                ? "Cloudflare's block page"
                : page.baseline.mitigation;
        out.push(
          `A plain request met ${blockName} too (HTTP ${page.baseline.status}); check that edge rule before judging crawler access.`,
        );
      } else {
        out.push(
          page.baseline.status !== null && page.baseline.status >= 400
            ? `The URL itself answers HTTP ${page.baseline.status} to a plain request; fix the page before judging crawler access.`
            : page.baseline.wordCount === 0 && page.baseline.htmlBytes === 0
              ? `${collapseBots(answered)} ${answered.length === 1 ? "got" : "were given"} HTTP ${status}, and a plain request got no page either; find out what the edge in front of the origin is refusing before judging crawler access.`
              : `${collapseBots(answered)} ${answered.length === 1 ? "got" : "were given"} HTTP ${status} while a plain request loads the page; that is an error specific to these crawlers, most likely a rule at the edge rather than in the site.`,
        );
      }
    }
    if (unreachable.length > 0) {
      // The fetch layer already turned the transport error into a sentence.
      // Repeating "check TLS or the redirect chain" over every cause sent people
      // to inspect certificates when the edge had dropped an HTTP/2 stream
      // (ebay.de, 13 Dec) — say what was measured and where to look for it.
      // "request failed" is the placeholder a fixture or an old report carries;
      // a real cause from either client is worth more than that.
      // One cause at a time: on www.adidas.de (29 Dec 2026) six crawlers timed
      // out while meta-externalagent lost the HTTP/2 stream, and naming all
      // seven with the first crawler's "no answer within 15s" blamed the wrong
      // thing for the one that dropped.
      const reasons = new Map<string, string[]>();
      for (const name of unreachable) {
        const own = errorOf.get(name) ?? null;
        const why = own !== null && own !== "request failed" ? own : (page.baseline.error ?? own ?? "no answer");
        const names = reasons.get(why) ?? [];
        names.push(name);
        reasons.set(why, names);
      }
      for (const [why, names] of reasons) {
        const where =
          /closed mid-response|closed the connection|refused the connection/i.test(why)
            ? "Something in front of the origin drops this client; check its bot rules and HTTP/2 handling"
            : /certificate/i.test(why)
              ? "The certificate must be valid for crawlers too, not only for a browser"
              : /does not resolve|unreachable/i.test(why)
                ? "Check DNS and that the host answers from outside your network"
                : /no answer within/i.test(why)
                  ? "The origin did not answer in time; check its response time"
                  : "Fix reachability before judging crawler access";
        out.push(`${collapseBots(names)} could not be measured: ${why}. ${where}.`);
      }
    }
  }
  const blocked = groups.get("ua-blocked");
  if (blocked) {
    const statuses = new Set(
      page.bots
        .filter((bot) => blocked.includes(bot.bot))
        .map((bot) => bot.status)
        .filter((status): status is number => typeof status === "number"),
    );
    const code = statuses.size === 1 ? ` with HTTP ${Array.from(statuses)[0]}` : "";
    const edge = page.bots.find((bot) => blocked.includes(bot.bot) && bot.mitigation !== null)?.mitigation ?? null;
    // A request that only claims to be Googlebot is refused by most CDNs, which
    // check the address against Google's published ranges. When Googlebot is the
    // only name refused and the AI crawlers were served, that is expected
    // behaviour seen from anywhere but Google, not a site blocking Google.
    // Same test as the warning in audit.ts: every other crawler got an HTTP
    // answer under 400. Counting only `ok` verdicts broke the tie on
    // www.tiktok.com (1 Jan 2027), where seven robots-blocked crawlers got
    // HTTP 200 and the warning called the 403 CDN verification while this
    // line still said "check WAF/CDN bot rules".
    const googleAlone =
      blocked.length === 1 &&
      blocked[0] === "Googlebot" &&
      page.bots.filter((bot) => bot.bot !== "Googlebot" && bot.status !== null && bot.status < 400).length >= 3;
    out.push(
      googleAlone
        ? `Googlebot got HTTP ${Array.from(statuses)[0] ?? "no answer"}${edge ? ` by ${edge}` : ""} while the AI crawlers were served: most CDNs verify Googlebot by address, so the name alone is refused. Check Search Console.`
        : edge !== null && isBlockMitigation(edge)
          ? `${listBots(blocked)} met the ${edge} page instead of the content; check WAF/CDN bot rules, user-agent filtering and rate limits in front of the origin.`
          : `${listBots(blocked)} ${blocked.length === 1 ? "was" : "were"} refused${code}${edge ? ` by ${edge}` : ""}; check WAF/CDN bot rules, user-agent filtering and rate limits in front of the origin.`,
    );
  }
  const challenged = groups.get("challenged");
  if (challenged) {
    const edge =
      page.bots.find((bot) => challenged.includes(bot.bot) && bot.mitigation !== null)?.mitigation ??
      "a challenge";
    out.push(
      edge === "Anubis challenge"
        ? `${listBots(challenged)} met the Anubis challenge instead of the page: no AI crawler solves a proof-of-work challenge, so allow the crawlers you want in Anubis's bot policy (an ALLOW rule matching their user agent) or serve the page before the challenge applies.`
        : edge === "Alibaba challenge"
          ? `${listBots(challenged)} met Alibaba's captcha page instead of the page: it asks the client to prove it is human in JavaScript, which no AI crawler can, so allow the crawlers you want in the site's anti-bot rules or serve the page before the captcha applies.`
          : `${listBots(challenged)} met ${edge} instead of the page: no AI crawler solves a JavaScript challenge, so allow the crawlers you want at the edge (a verified-bot rule) or serve the page before any challenge rule applies.`,
    );
  }
  const generic = groups.get("ua-generic");
  if (generic) {
    out.push(
      `${listBots(generic)} ${generic.length === 1 ? "gets" : "get"} the stripped page every non-browser client receives; serve the page text in the HTML for all clients, not only for requests that look like a browser.`,
    );
  }
  const cloaked = groups.get("cloaked");
  if (cloaked) {
    out.push(
      `Serve ${listBots(cloaked)} the same text a browser gets; this looks like content switching by user agent.`,
    );
  }
  const robots = groups.get("robots-blocked");
  if (robots) {
    out.push(`Allow ${listBots(robots)} in robots.txt — the current rules disallow the URL you checked.`);
  }
  const js = groups.get("js-dependent");
  if (js) {
    // Googlebot renders JavaScript before indexing (the report's INFO line
    // says so); "Googlebot does not run JavaScript" cannot be the fix line in
    // the same report (www.dw.com, 30 Dec 2026).
    const noJs = js.filter((name) => name !== "Googlebot");
    if (noJs.length > 0) {
      out.push(
        `${listBots(noJs)} ${noJs.length === 1 ? "does" : "do"} not run JavaScript: server-render the page text (SSR, static generation or prerender).`,
      );
    }
    if (js.includes("Googlebot")) {
      out.push(
        "Googlebot renders JavaScript before indexing, so its row is a lower bound; server-rendering the page text is the reliable fix.",
      );
    }
  }

  out.push(...pageAdvice(page, js !== undefined, edgeCovered));
  out.push(...usageAdvice(page));
  return out.slice(0, 5);
}
