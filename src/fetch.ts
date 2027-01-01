/**
 * Fetching a URL as a given identity.
 *
 * We follow redirects by hand so the report can show the chain: a crawler that
 * is redirected to a login page or a different host is worth knowing about,
 * and `fetch`'s automatic follow hides that.
 */

import { extractPage } from "./html.js";

const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);

/**
 * Word ceiling for a page whose body is a bot gate rather than content. A
 * hosted captcha app is a one-word shell, so the redirect target alone has to
 * be trusted only while the page it lands on carries no article.
 */
const GATE_PAGE_WORDS = 50;

/**
 * Statuses that mean "this client is not welcome here" rather than "this page is
 * broken". A refusal decides a verdict; a 500 does not.
 */
// 402 is in here because sites use it as a deliberate "pay to crawl" answer:
// stackoverflow.com returns 402 to AI crawlers while a browser gets the page.
export const REFUSAL_STATUSES = new Set([401, 402, 403, 406, 429, 451]);

export function isRefusal(status: number | null): boolean {
  return status !== null && REFUSAL_STATUSES.has(status);
}

/**
 * A status that only the crawler receives is a refusal whatever the code says.
 *
 * The statuses above mean "not welcome" on their own. Sites also refuse with
 * codes of their own choosing — spiegel.de answers 471 to GPTBot, x.com answers
 * 402 — and a 4xx the crawler alone gets, while the same URL answers a plain
 * request normally, is a block, not a broken site. Calling it "error HTTP 471"
 * hid the block behind an outage label. Server errors stay errors: a 5xx means
 * something failed, and a 404 for both sides means the page really is missing.
 */
export function isCrawlerSpecificRefusal(botStatus: number | null, baselineStatus: number | null): boolean {
  if (botStatus === null) return false;
  if (isRefusal(botStatus)) return true;
  return botStatus >= 400 && botStatus < 500 && baselineStatus !== null && baselineStatus < 400;
}

/**
 * Name the bot-management product that answered, from evidence only that product
 * leaves behind. `null` means no signature was recognised — never "there is no
 * edge in front of the origin", which we cannot tell from here.
 */
export function edgeMitigation(headers: Record<string, string>, body: string): string | null {
  // AWS WAF answers a client it wants to challenge with HTTP 202 and no body at
  // all, naming itself in a header. Measured 9 Dec 2026 on amazon.de: GPTBot got
  // "202, 0 bytes, x-amzn-waf-action: challenge" while the same URL answered a
  // plain curl request with 2.7 MB. Nothing in the body to recognise, so this
  // has to be read from the header or the biggest CDN's challenge is invisible.
  const wafAction = headers["x-amzn-waf-action"];
  if (wafAction === "challenge") return "AWS WAF challenge";
  if (wafAction === "captcha") return "AWS WAF captcha";
  // AWS WAF also answers with a 202 whose body is the challenge page and no
  // x-amzn-waf-action header at all: booking.com sent one on 25 Dec 2026
  // (8.8 kB, no readable text, `AwsWafIntegration.getToken()` in the script).
  // Without this the 202 compared equal to an empty baseline and came out `ok`.
  if (/AwsWafIntegration\./.test(body)) return "AWS WAF challenge";
  // Anubis (anubis.techaro.lol) is an open-source proof-of-work gate in front of
  // a site. It answers HTTP 200 with a small HTML page whose head carries the
  // challenge as JSON in <script id="anubis_challenge"> and loads its script
  // from /.within.website/x/. Measured 28 Dec 2026: lore.kernel.org,
  // git.kernel.org, bugzilla.kernel.org, src.fedoraproject.org and
  // anubis.techaro.lol all answered botglass with that page, and 0.4.15 called
  // it `ok — server-rendered content, bot allowed` on every row. The script id
  // plus the version or asset marker is the challenge document itself, not a
  // phrase that can sit inside an article's text.
  if (
    /id="anubis_challenge"/.test(body) &&
    (/id="anubis_version"/.test(body) || /within\.website\/x\//.test(body))
  ) {
    return "Anubis challenge";
  }
  // Alibaba's anti-bot "punish" page (Taobao, Tmall, AliExpress): HTTP 200
  // from Tengine/AServer-Ingress and a 2 kB script page with no readable text
  // whose only action is a JavaScript redirect to
  // `/_____tmd_____/punish?x5secdata=…` (`action: "captcha"`, closed by the
  // `rgv587_flag` comment). Measured 1 Jan 2027 on www.aliexpress.com: CCBot,
  // Googlebot and meta-externalagent got this page (0 words, 2 kB) while a
  // browser and the other five crawlers got the 520-word shop page, and
  // 0.4.15 called those three rows "cloaked" and advised serving them the
  // browser's text. The punish path together with an x5secdata token or the
  // rgv587_flag trailer is the gate document itself.
  if (/_____tmd_____\/punish/.test(body) && /(?:x5secdata=|rgv587_flag)/.test(body)) {
    return "Alibaba challenge";
  }
  // ToadMash's device check (toadmash.net) answers HTTP 200 with a small
  // "Verifying Device" page whose script and stylesheet come from
  // p.toadmash.net. Measured 29 Dec 2026 on www.thetimes.co.uk (redirecting to
  // www.thetimes.com): every client got the 14-word gate, a browser runs the
  // check in JavaScript, and 0.4.15 called GPTBot, OAI-SearchBot, ChatGPT-User
  // and Googlebot "server-rendered content, bot allowed". The title alone can
  // sit on any help page and the host name alone on any article about it; both
  // together are the gate document.
  if (
    /toadmash\.net\//.test(body) &&
    /<title[^>]*>\s*Verifying Device\s*<\/title>/i.test(body)
  ) {
    return "ToadMash device check";
  }
  // Fastly's client challenge (bot management / DDoS protection) answers with
  // HTTP 200 and a small page titled "Client Challenge" whose script and
  // stylesheet load from /_fs-ch-<id>/. Measured 30 Dec 2026 on www.hornbach.de:
  // a browser-named request and GPTBot, ChatGPT-User and Googlebot got the
  // 37-word gate, while OAI-SearchBot, ClaudeBot, PerplexityBot, CCBot,
  // meta-externalagent and a plain curl got the 1,925-word shop page. 0.4.15
  // called the three rows "ok — server-rendered content, bot allowed" and told
  // the owner to put the page's main copy in the server response. The title
  // alone can sit on a help page about the challenge and the path alone on an
  // article; both together are the gate document.
  if (
    /\/_fs-ch-[A-Za-z0-9]+\//.test(body) &&
    /<title[^>]*>\s*Client Challenge\s*<\/title>/i.test(body)
  ) {
    return "Fastly challenge";
  }
  // "Just a moment" on its own is ordinary page copy: vinted.de's live page
  // carries "Just a moment while we process your payment." in its checkout
  // strings and 29 Dec 2026 that labelled its real 200 page (1.78 MB) a
  // Cloudflare challenge. The challenge document's own title is "Just a
  // moment..." and its script names __cf_chl; match those, not the phrase.
  const cloudflareMarker = /__cf_chl|cf-chl-|cf-browser-verification|<title[^>]*>\s*Just a moment/i.test(body);
  if (headers["cf-mitigated"] !== undefined || (isCloudflare(headers) && cloudflareMarker)) {
    return "Cloudflare challenge";
  }
  // Cloudflare's own refusal page is a different document from its challenge:
  // HTTP 403 titled "Attention Required! | Cloudflare", heading "Sorry, you
  // have been blocked", the cf-error-details wrapper and cf.errors.css. Its
  // answer depends on the client: measured 1 Jan 2027 on www.currys.co.uk,
  // Node's fetch with a Chrome user agent got this 6 kB, 127-word page, curl
  // with the same user agent the 385 kB managed challenge, and PerplexityBot
  // and CCBot the real 1,025-word shop page. 0.4.15 named no product at all
  // and printed "The edge in front of your origin refused a plain request
  // too (HTTP 403). Nothing below is a content verdict until that is
  // answered." over two rows that were content verdicts. The title together
  // with one of the block-page markers is the error document itself; a help
  // page about it carries the title only.
  if (
    /<title[^>]*>\s*Attention Required!\s*\|\s*Cloudflare\s*<\/title>/i.test(body) &&
    /(?:Sorry, you have been blocked|id="cf-error-details"|cf\.errors\.css)/.test(body)
  ) {
    return "Cloudflare block";
  }
  if (headers["x-vercel-mitigated"] !== undefined || /Vercel Security Checkpoint/.test(body)) {
    return "Vercel challenge";
  }
  if (
    headers["x-datadome-cld"] !== undefined ||
    /\.datadome\.net|datadome[_-]captcha|captcha-delivery\.com/.test(body)
  ) {
    return "DataDome challenge";
  }
  // Akamai's own denial page: the edge answered, with the product's stock page.
  // The `Server` header alone is not enough — Akamai fronts sites that deny on
  // their own rules too, and naming the CDN for a site's decision sends people
  // to the wrong console.
  if (/akamai/i.test(headers["server"] ?? "") && /Access Denied/.test(body)) {
    return "Akamai denial";
  }
  // Akamai's edge can answer with a bare error reference as HTTP 200
  // text/html: the whole body is one line, "Reference  #18.1bd91102.…" (43
  // bytes, `server: AkamaiNetStorage`). Measured 1 Jan 2027 on
  // www.rakuten.co.jp: a sweep request and every crawler got that line while
  // minutes later the same clients got the real 172 kB page; 0.4.15 called the
  // 9-word reference `ok — server-rendered content, bot allowed` on all eight
  // rows and told the owner to put the page's main copy in the server
  // response. The server name plus a short body that is only the reference
  // line is Akamai's own error document, not the site's content.
  if (
    /akamai/i.test(headers["server"] ?? "") &&
    body.length < 500 &&
    /^\s*Reference\s+#\d+\.[0-9a-f]+\.[0-9a-f]+\.[0-9a-f]+\s*$/i.test(body)
  ) {
    return "Akamai reference error";
  }
  // Akamai Bot Manager answers a client it distrusts with an interstitial as
  // HTTP 200: a meta refresh carrying a single-use bm-verify token, an iframe
  // to /_sec/verify?provider=interstitial and triggerInterstitialChallenge().
  // Measured 29 Dec 2026 on www.zara.com/de: a browser-named request got this
  // 2,132-byte, 0-word page, all eight crawlers got Akamai's 403 denial, and
  // 0.4.15 called the gate "either a JavaScript shell or it is not HTML" and
  // told the owner to put the copy in the server response. The token plus the
  // verify endpoint or the function name is the gate document itself.
  if (
    /bm-verify=/.test(body) &&
    (/\/_sec\/verify\?provider=interstitial/.test(body) || /triggerInterstitialChallenge/.test(body))
  ) {
    return "Akamai Bot Manager challenge";
  }
  // HUMAN (formerly PerimeterX) serves its captcha shell inside the site's page,
  // sometimes behind another CDN, so the body is the only reliable trace.
  // Its sensor script (_pxAppId, px-cdn.net) sits on every page of a site
  // that uses HUMAN: www.target.com's real 356-word home page (31 Dec 2026)
  // and www.walmart.com's 248-word home page (27 Dec 2026) both carry it and
  // were named a HUMAN challenge, with the home page called "the gate, not
  // the content". The challenge document itself carries the px-captcha
  // element (bloomberg.com 403, wayfair.com 429) or the denial title next to
  // the sensor; the sensor alone is not a challenge.
  if (
    /px-captcha/.test(body) ||
    (/(?:_pxAppId|px-cdn\.net)/.test(body) &&
      /Access to this page has been denied|Pardon Our Interruption/i.test(body))
  ) {
    return "HUMAN challenge";
  }
  // Imperva (formerly Incapsula) answers a request its bot rules refuse with
  // HTTP 200 and a 1 kB incident page: an empty document whose iframe loads
  // /_Incapsula_Resource?… and whose text reads "Request unsuccessful.
  // Incapsula incident ID: …". Measured 31 Dec 2026 on
  // www.boehringer-ingelheim.com: a plain browser request and all eight
  // crawlers got that 6-word page, and 0.4.15 printed `ok — server-rendered
  // content, bot allowed` on every row, "Only 6 words of text in the raw
  // HTML" and told the owner to put the page's main copy in the server
  // response. The resource path together with the incident text is the
  // incident document itself, not a phrase that can sit inside an article.
  if (/\/_Incapsula_Resource\?/.test(body) && /Incapsula incident ID/.test(body)) {
    return "Imperva block";
  }
  return null;
}

/**
 * A bot gate can be the redirect target itself. www.skyscanner.net answered
 * every client on 31 Dec 2026 with HTTP 307 to
 * `/sttc/px/captcha-v2/index.html?url=…` — HUMAN's (formerly PerimeterX) hosted
 * captcha, a 708-byte, 1-word application shell served from S3 — and 0.4.15
 * read that shell as the page: `js-dependent`, "The raw HTML looks like an
 * application shell … Add --render" and "put the page's main copy in the
 * server response". The landing body carries no product marker, the redirect
 * path does. Only the captcha path is evidence; an ordinary redirect names
 * nothing.
 */
export function mitigationOnRedirect(redirects: string[]): string | null {
  for (const target of redirects) {
    let pathname: string;
    try {
      pathname = new URL(target).pathname;
    } catch {
      continue;
    }
    if (/\/px\/captcha(?:-v\d+)?\//i.test(pathname)) return "HUMAN challenge";
  }
  return null;
}

/**
 * The target of an instant `<meta http-equiv="refresh" content="0; url=…">`
 * landing page, or null. Browsers follow it as if it were a redirect:
 * www.europarl.europa.eu answered a plain request on 31 Dec 2026 with HTTP 200
 * and a 59-byte `<meta http-equiv="refresh" content="0; url=/portal/en" />`
 * stub, and 0.4.15 audited the stub as the page — 0 words, "The raw HTML has
 * no readable text at all. Either the page is a JavaScript shell or it is not
 * HTML", and "put the page's main copy in the server response" — while every
 * crawler got HTTP 403 from CloudFront. Only a 0-second refresh with a URL is
 * followed: a delayed refresh is a page that stays visible, and Akamai Bot
 * Manager's bm-verify gate also uses a meta refresh (5 s) and is named first.
 */
export function metaRefreshTarget(html: string, baseUrl: string): string | null {
  const head = html.slice(0, 4096);
  const metaRe = /<meta\b[^>]*>/gi;
  let tag: RegExpExecArray | null;
  while ((tag = metaRe.exec(head)) !== null) {
    const text = tag[0];
    if (!/http-equiv\s*=\s*["']?refresh["']?/i.test(text)) continue;
    const content = /content\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(text);
    const value = (content?.[1] ?? content?.[2] ?? content?.[3] ?? "").trim();
    const parsed = /^(\d+(?:\.\d+)?)\s*(?:;\s*url\s*=\s*(.+))?$/i.exec(value);
    if (parsed === null || Number(parsed[1]) !== 0) continue;
    let target = (parsed[2] ?? "").trim();
    if (
      (target.startsWith("'") && target.endsWith("'")) ||
      (target.startsWith('"') && target.endsWith('"'))
    ) {
      target = target.slice(1, -1).trim();
    }
    if (target.length === 0) continue;
    try {
      const next = new URL(target, baseUrl);
      if (next.protocol === "http:" || next.protocol === "https:") return next.toString();
    } catch {
      continue;
    }
  }
  return null;
}

/**
 * Products whose answer means "prove that you are a browser" rather than "go
 * away". The difference decides the advice: a challenge is a rule at the edge
 * about JavaScript-capable clients, a denial is the site refusing the client.
 */
const CHALLENGE_MITIGATIONS = new Set([
  "Cloudflare challenge",
  "Vercel challenge",
  "DataDome challenge",
  "HUMAN challenge",
  "AWS WAF challenge",
  "AWS WAF captcha",
  "Anubis challenge",
  "Alibaba challenge",
  "ToadMash device check",
  "Akamai Bot Manager challenge",
  "Fastly challenge",
]);

export function isChallengeMitigation(name: string | null): boolean {
  return name !== null && CHALLENGE_MITIGATIONS.has(name);
}

/**
 * Products whose refusal is a page, not an error status or a challenge: their
 * block page is answered to every client they refuse, so the status alone
 * cannot tell the gate from the content. Imperva's incident page arrives as
 * HTTP 200, Akamai's reference line too, Cloudflare's "Sorry, you have been
 * blocked" page as HTTP 403 — and its words are equally not the site's copy.
 */
const BLOCK_MITIGATIONS = new Set(["Imperva block", "Akamai reference error", "Cloudflare block"]);

export function isBlockMitigation(name: string | null): boolean {
  return name !== null && BLOCK_MITIGATIONS.has(name);
}

function isCloudflare(headers: Record<string, string>): boolean {
  return /cloudflare/i.test(headers["server"] ?? "");
}

export interface FetchOptions {
  timeoutMs: number;
  maxRedirects?: number;
  maxBodyBytes?: number;
}

export interface FetchOutcome {
  status: number | null;
  finalUrl: string | null;
  redirects: string[];
  body: string;
  bodyBytes: number;
  truncated: boolean;
  durationMs: number;
  error: string | null;
  /** The `Server` header of the response that answered, e.g. "cloudflare". */
  server: string | null;
  /** Bot-management product recognised in the response, or null when unseen. */
  mitigation: string | null;
}

/** The handful of response headers that change how a result should be read. */
const HEADER_NAMES = ["server", "cf-mitigated", "x-vercel-mitigated", "x-datadome-cld", "x-amzn-waf-action"];

function pickHeaders(response: Response): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of HEADER_NAMES) {
    const value = response.headers.get(name);
    if (value !== null) out[name] = value;
  }
  return out;
}

function describeEdge(
  response: Response,
  body: string,
): { server: string | null; mitigation: string | null } {
  const headers = pickHeaders(response);
  return { server: headers["server"] ?? null, mitigation: edgeMitigation(headers, body) };
}

function headersFor(userAgent: string): Record<string, string> {
  return {
    "User-Agent": userAgent,
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en;q=0.9,*;q=0.5",
    "Cache-Control": "no-cache",
    Pragma: "no-cache",
  };
}

export async function fetchAs(
  url: string,
  userAgent: string,
  options: FetchOptions,
): Promise<FetchOutcome> {
  const started = Date.now();
  const maxRedirects = options.maxRedirects ?? 5;
  const maxBodyBytes = options.maxBodyBytes ?? 3_000_000;
  const redirects: string[] = [];
  let current = url;
  let status: number | null = null;
  let finalUrl: string | null = null;

  try {
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      const response = await fetch(current, {
        redirect: "manual",
        headers: headersFor(userAgent),
        signal: AbortSignal.timeout(options.timeoutMs),
      });
      status = response.status;
      finalUrl = current;

      const location = response.headers.get("location");
      if (REDIRECT_CODES.has(response.status) && location) {
        const next = new URL(location, current).toString();
        redirects.push(next);
        current = next;
        // Drain the body so the socket is released.
        await response.arrayBuffer().catch(() => undefined);
        continue;
      }

      const buffer = await response.arrayBuffer();
      const truncated = buffer.byteLength > maxBodyBytes;
      const slice = truncated ? buffer.slice(0, maxBodyBytes) : buffer;
      const body = new TextDecoder("utf-8", { fatal: false }).decode(slice);
      const edge = describeEdge(response, body);
      // An instant meta-refresh stub is a redirect in the body: follow it the
      // way a browser does, unless the body is a recognised challenge gate.
      if (edge.mitigation === null && status >= 200 && status < 300) {
        const next = metaRefreshTarget(body, current);
        if (next !== null && next !== current) {
          redirects.push(next);
          current = next;
          continue;
        }
      }
      const redirectedGate =
        edge.mitigation === null && extractPage(body).wordCount < GATE_PAGE_WORDS
          ? mitigationOnRedirect(redirects)
          : null;
      return {
        status,
        finalUrl,
        redirects,
        body,
        bodyBytes: buffer.byteLength,
        truncated,
        durationMs: Date.now() - started,
        error: null,
        server: edge.server,
        mitigation: edge.mitigation ?? redirectedGate,
      };
    }

    return {
      status,
      finalUrl,
      redirects,
      body: "",
      bodyBytes: 0,
      truncated: false,
      durationMs: Date.now() - started,
      error: `too many redirects (>${maxRedirects})`,
      server: null,
      mitigation: null,
    };
  } catch (err) {
    return {
      status,
      finalUrl,
      redirects,
      body: "",
      bodyBytes: 0,
      truncated: false,
      durationMs: Date.now() - started,
      error: describeFetchError(err, options.timeoutMs),
      server: null,
      mitigation: null,
    };
  }
}

/**
 * Turn a thrown fetch error into the sentence a site owner can act on.
 *
 * `fetch` throws one TypeError whose message is always "fetch failed"; the
 * reason lives in `cause`. Printing the outer message makes the one tool that
 * is supposed to diagnose a site unable to diagnose itself, so walk the chain
 * and name the cause. Never invent a cause: if nothing matches, say what the
 * deepest message says.
 */
export function describeFetchError(err: unknown, timeoutMs: number): string {
  const parts: string[] = [];
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current !== undefined && current !== null; depth += 1) {
    if (current instanceof Error) {
      const code = (current as { code?: unknown }).code;
      parts.push(typeof code === "string" || typeof code === "number" ? `${current.message} ${code}` : current.message);
      const cause = (current as { cause?: unknown }).cause;
      if (cause === undefined || cause === current) break;
      current = cause;
    } else {
      parts.push(String(current));
      break;
    }
  }
  const all = parts.join(" | ");
  const seconds = Math.round(timeoutMs / 100) / 10;

  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(all)) return "the hostname does not resolve (DNS lookup failed)";
  if (/ECONNREFUSED/i.test(all)) return "the connection was refused (nothing is listening on that host and port)";
  if (/ENETUNREACH|EHOSTUNREACH|EADDRNOTAVAIL/i.test(all)) return "the host is unreachable from here";
  if (/ECONNRESET|EPIPE|socket hang up/i.test(all)) return "the server closed the connection before answering";
  if (/CERT_HAS_EXPIRED/i.test(all)) return "the TLS certificate has expired";
  if (/ERR_TLS_CERT_ALTNAME_INVALID/i.test(all)) return "the TLS certificate is for a different hostname";
  if (/DEPTH_ZERO_SELF_SIGNED|SELF_SIGNED_CERT|UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER|CERT_/i.test(all)) {
    return "the TLS certificate is not trusted (self-signed or missing its issuer)";
  }
  if (/abort|timeout|timed out/i.test(all)) return `no answer within ${seconds}s`;
  // HTTP/2 gives no cause beyond a stream code. ebay.de answers crawlers by
  // dropping the stream, and the raw text ("Stream closed with error code
  // NGHTTP2_INTERNAL_ERROR ERR_HTTP2_STREAM_ERROR") reached the report.
  if (/NGHTTP2_|ERR_HTTP2_/i.test(all)) {
    return "the connection was closed mid-response (HTTP/2 stream error)";
  }
  if (/Z_BUF_ERROR|incorrect header check|incorrect data check|invalid distance|terminated|UND_ERR_SOCKET/i.test(all)) {
    return "the response ended before it was complete, or claimed an encoding it did not send";
  }
  const deepest = parts.length > 0 ? parts[parts.length - 1] as string : "unknown error";
  return deepest;
}

/**
 * One rule for every URL that reaches the auditor: http(s) only, and it has to
 * parse. People type "example.com", so a bare host gets https:// — but a URL
 * that carries another scheme is refused by name instead of being rewritten
 * into something the user never asked to fetch (file:///etc/passwd became
 * "https://file///etc/passwd", and an empty line became a TypeError).
 */
export function toFetchableUrl(input: string, where = "URL"): string {
  const trimmed = input.trim();
  if (trimmed.length === 0) throw new Error(`${where} is empty`);
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(trimmed)?.[1]?.toLowerCase();
  if (scheme !== undefined && scheme !== "http" && scheme !== "https") {
    throw new Error(`${where}: ${trimmed} is not an http(s) URL — botglass only fetches pages over http and https`);
  }
  let parsed: URL;
  try {
    parsed = new URL(scheme === undefined ? `https://${trimmed}` : trimmed);
  } catch {
    throw new Error(`${where}: ${trimmed} is not a URL botglass can fetch`);
  }
  if (parsed.hostname.length === 0) throw new Error(`${where}: ${trimmed} is not a URL botglass can fetch (no host)`);
  return parsed.toString();
}

export function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function originOf(url: string): string {
  return new URL(url).origin;
}
