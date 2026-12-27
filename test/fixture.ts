/**
 * A local site with every shape the audit claims to recognise.
 *
 * The point of these fixtures is that each verdict in the README is proven by
 * an assertion against a page built to trigger exactly that verdict, rather
 * than by pointing the tool at a live site and trusting the output.
 */

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

const ARTICLE = `Crawler text extraction is a solved problem for server-rendered pages.
Every paragraph in this article is present in the HTML response, so any crawler that
fetches the page receives the whole thing without running a single line of JavaScript.
That is the property this fixture exists to prove: the audit should call this page ok
for all eight crawlers and should not invent a JavaScript dependency that is not there.
The article continues for a few more sentences so that word counts stay above the
threshold used by the cloaking heuristic, which needs at least forty words on both
sides before it is willing to compare two pages at all.
Freshness matters here too: a page that answers 200 today proves nothing about next
week, which is why the tool prints the fetch time next to every result.`;

const CLOAKED_FOR_BOT = `This page is served to crawlers with a completely different message.
It talks about cheap offers and limited time discounts instead of the article a human
would read in a normal browser. Words like sale, voucher and bargain appear repeatedly
here, while the browser version contains none of them at all. A comparison of the two
texts should come out far below the similarity threshold used for the cloaking verdict.`;

/**
 * What bing.com actually serves: the page minus everything that was built for a
 * browser. The navigation words are all a machine reader receives, and every
 * client that is not a browser receives exactly this — GPTBot, curl,
 * python-requests and wget compared byte-for-byte on 8 Dec 2026.
 */
const STRIPPED_FOR_CLIENTS = `Search Images Videos Shopping Maps News Translate Weather Settings Sign in
Microsoft 365 Outlook Word Excel PowerPoint OneNote Sway OneDrive Calendar People MSN Online Games
Privacy Terms Help Feedback Advertising Business About Microsoft English`;

/** The shape a Cloudflare bot-management challenge answers with, header included. */
const CHALLENGE = `<!doctype html><html lang="en-US"><head><title>Just a moment...</title><meta http-equiv="refresh" content="360"></head>
<body><div class="cf-browser-verification"><h1>Just a moment...</h1><noscript>You need to enable JavaScript to continue.</noscript></div>
<script>window.__cf_chl_opt={cT:1,cN:"abc"};</script></body></html>`;

function page(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>${title}</title>
<meta name="description" content="Fixture page for botglass tests.">
<link rel="canonical" href="/canonical">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"x"}</script>
</head><body><main><h1>${title}</h1>${body}</main></body></html>`;
}

function paragraphs(text: string): string {
  return text
    .split("\n\n")
    .map((p) => `<p>${p.replace(/\s+/g, " ").trim()}</p>`)
    .join("\n");
}

const SHELL = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>App shell</title></head>
<body><div id="root"></div><noscript>You need JavaScript to view this app.</noscript>
<script src="/app.js"></script></body></html>`;

const ROBOTS = `# fixture robots
User-agent: GPTBot
Disallow: /secret

User-agent: ClaudeBot
Disallow: /claude-off

User-agent: *
Allow: /
Disallow: /private
Content-Usage: train-ai=n, search=y
Content-Usage: /ssr train-ai=y
Content-Usage: /private train-ai=y
`;

/**
 * AWS WAF's script-only challenge page, served with HTTP 202 and no
 * x-amzn-waf-action header: what booking.com answered a plain request with on
 * 25 Dec 2026 (8.8 kB, no readable text, AwsWafIntegration in the script).
 */
const WAF_CHALLENGE_PAGE = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title></title>
<script>function getAjaxObject(){ return new XMLHttpRequest(); }</script></head>
<body><div id="challenge-container"></div>
<script nonce="abc">AwsWafIntegration.saveReferrer();AwsWafIntegration.getToken().then(t=>{window.location.reload();});</script>
<noscript><h1>JavaScript is disabled</h1>In order to continue, we need to verify that you're not a robot. This requires JavaScript.</noscript></body></html>`;

/**
 * What www.instagram.com answered on 27 Dec 2026: a plain Chrome user agent
 * got a 1-word application shell, every crawler user agent got a server-rendered
 * login page of about 120 words in the HTML (title, prompt, form labels, footer
 * links). The crawler is not waiting for JavaScript; it received a different page.
 */
const LOGIN_PAGE_FOR_CRAWLERS = `Log in to see photos and videos from your friends and the people you follow.
Mobile number, username or email address. Password. Forgot password? Log in with Facebook.
Create new account. Meta. About. Blog. Jobs. Help. API. Privacy. Terms. Imprint. Locations.
Popular. Instagram Lite. Meta AI. Threads. Contact Uploading and Non-Users.`;

/** robots.txt that declares training allowed. */
const ROBOTS_ALLOW = `User-agent: *
Allow: /
Content-Usage: train-ai=y
`;

/** robots.txt with a broken Content-Usage value. */
const ROBOTS_BAD = `User-agent: *
Allow: /
Content-Usage: train-ai=maybe, , broken
`;

const SITEMAP = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>__BASE__/ssr</loc></url>
  <url><loc>__BASE__/thin</loc></url>
</urlset>`;

const SITEMAP_INDEX = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap><loc>__BASE__/sitemap.xml</loc></sitemap>
</sitemapindex>`;

export interface Fixture {
  base: string;
  close(): Promise<void>;
}

export async function startFixture(): Promise<Fixture> {
  const hits: string[] = [];
  /** How many times each path has been asked for, for routes whose answer moves. */
  const counts = new Map<string, number>();

  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://fixture.local");
    const ua = req.headers["user-agent"] ?? "";
    hits.push(`${url.pathname} ${ua.slice(0, 40)}`);
    const nth = (counts.get(url.pathname) ?? 0) + 1;
    counts.set(url.pathname, nth);

    const send = (status: number, body: string, type = "text/html; charset=utf-8") => {
      res.writeHead(status, { "content-type": type, "content-length": Buffer.byteLength(body) });
      res.end(body);
    };

    switch (url.pathname) {
      case "/robots.txt":
        return send(200, ROBOTS, "text/plain; charset=utf-8");
      case "/robots-allow.txt":
        return send(200, ROBOTS_ALLOW, "text/plain; charset=utf-8");
      case "/robots-bad.txt":
        return send(200, ROBOTS_BAD, "text/plain; charset=utf-8");
      case "/sitemap.xml":
        return send(200, SITEMAP.replace(/__BASE__/g, base), "application/xml");
      case "/sitemap-index.xml":
        return send(200, SITEMAP_INDEX.replace(/__BASE__/g, base), "application/xml");
      case "/ssr":
        return send(200, page("Server-rendered article", paragraphs(ARTICLE)));
      case "/thin":
        return send(200, page("Thin page", "<p>Almost no words here.</p>"));
      case "/client-only":
        return send(200, SHELL);
      // What www.instagram.com answered on 27 Dec 2026: a browser user agent
      // gets the 1-word application shell, every crawler gets a server-rendered
      // login page. The crawler is not waiting for JavaScript — it got a
      // different page in the HTML, and the report must not call its row
      // js-dependent or say it "gets almost nothing".
      case "/shell-for-browser":
        if (/Chrome\//.test(ua)) return send(200, SHELL);
        return send(200, page("Log in", paragraphs(LOGIN_PAGE_FOR_CRAWLERS)));
      case "/app.js":
        return send(200, "document.getElementById('root').textContent='app';", "text/javascript");
      case "/cloaked":
        return /GPTBot/i.test(ua)
          ? send(200, page("Special offer", paragraphs(CLOAKED_FOR_BOT)))
          : send(200, page("Server-rendered article", paragraphs(ARTICLE)));
      case "/blocked":
        return /bot|crawl|spider/i.test(ua)
          ? send(403, page("Forbidden", "<p>No bots.</p>"))
          : send(200, page("Server-rendered article", paragraphs(ARTICLE)));
      // What a CDN that verifies Googlebot by address does to a request that only
      // claims the name: the AI crawlers are served, Googlebot is refused.
      case "/google-only":
        return /Googlebot/i.test(ua)
          ? send(403, page("Forbidden", "<p>Googlebot verification failed.</p>"))
          : send(200, page("Server-rendered article", paragraphs(ARTICLE)));
      // An edge in front of the origin that refuses everyone, crawler and browser
      // alike, with a bot-management challenge page.
      case "/challenge":
        res.writeHead(403, {
          "content-type": "text/html; charset=utf-8",
          server: "cloudflare",
          "cf-mitigated": "challenge",
          "cf-ray": "a61057252fc4e862",
        });
        return res.end(CHALLENGE);
      // The same refusal with no edge signature at all: still a refusal, not an outage.
      // AWS WAF's challenge, measured on amazon.de on 9 Dec 2026: HTTP 202, no
      // body at all, and the product named only in a header. There is nothing in
      // the body to recognise, so a checker that reads only the body calls this
      // "an empty page" — and an empty page used to compare equal to an empty
      // baseline and come out `ok`.
      case "/waf-challenge":
        res.writeHead(202, {
          server: "CloudFront",
          "x-amzn-waf-action": "challenge",
          "content-type": "text/html; charset=UTF-8",
          "content-length": "0",
        });
        return res.end();
      // Nothing served, nothing named: an empty 2xx is not a page either.
      case "/empty":
        return send(202, "");
      // An AWS WAF challenge whose body is the challenge page and whose header
      // carries no x-amzn-waf-action: booking.com, 25 Dec 2026. GPTBot was
      // served the article, every other crawler and the plain browser got this.
      case "/waf-challenge-page":
        if (/GPTBot/i.test(ua)) return send(200, page("Server-rendered article", paragraphs(ARTICLE)));
        return send(202, WAF_CHALLENGE_PAGE);
      // What faz.net answered a plain browser request on 25 Dec 2026: a 302
      // with no Location header and a script-only body, while crawlers got the
      // article. The redirect body is not the page's copy.
      case "/stuck-redirect":
        if (/Chrome\//.test(ua)) {
          res.writeHead(302, { "content-type": "text/html; charset=utf-8" });
          return res.end(`<!doctype html><html><head><script>window.location.reload()</script></head><body></body></html>`);
        }
        return send(200, page("Server-rendered article", paragraphs(ARTICLE)));
      // What kleinanzeigen.de did to every crawler on 25 Dec 2026: the
      // connection dropped mid-response while a plain request got the page.
      case "/dropped":
        if (/Chrome\//.test(ua)) return send(200, page("Server-rendered article", paragraphs(ARTICLE)));
        req.socket.destroy();
        return;
      // A script-only 202 served to every client with no edge signature at
      // all — the shape booking.com has on 25 Dec 2026 when the AWS WAF
      // signature is absent. Nothing differs between browser and crawler, but
      // "server-rendered content" would still be a false description.
      case "/script-gate":
        return send(
          202,
          `<!doctype html><html lang="en"><head><meta charset="utf-8"><title></title></head><body><script>document.cookie="check=1";window.location.reload();</script></body></html>`,
        );
      // A challenge that clears by itself. The first request is gated, the second
      // (the audit's retry) gets the article, and every crawler after it does too.
      case "/flaky-challenge":
        if (nth === 1) {
          res.writeHead(202, {
            server: "CloudFront",
            "x-amzn-waf-action": "challenge",
            "content-length": "0",
          });
          return res.end();
        }
        return send(200, page("Server-rendered article", paragraphs(ARTICLE)));
      case "/refused":
        return send(403, page("Access denied", "<p>You have been blocked.</p>"));
      // Built for browsers, stripped for everything else. The rule is the
      // client, not the crawler: curl and every bot get the same 30-odd words.
      case "/ua-generic":
        if (/Chrome\//.test(ua)) return send(200, page("Server-rendered article", paragraphs(ARTICLE)));
        // bing.com serves one crawler 37 words and the rest 35: same shell, one
        // repeated nav word. That must not read as a per-crawler difference.
        return /meta-externalagent/i.test(ua)
          ? send(200, page("Search the site", paragraphs(`${STRIPPED_FOR_CLIENTS} Outlook`)))
          : send(200, page("Search the site", paragraphs(STRIPPED_FOR_CLIENTS)));
      // A silent bot wall: HTTP 200 with a challenge page for crawlers while a
      // browser gets the article. Some WAFs answer 200 instead of 403, and a
      // report that calls this "ok" is the worst thing this tool can do.
      case "/softblock":
        if (/bot|crawl|spider/i.test(ua)) {
          res.writeHead(200, {
            "content-type": "text/html; charset=utf-8",
            server: "cloudflare",
            "cf-mitigated": "challenge",
          });
          return res.end(CHALLENGE);
        }
        return send(200, page("Server-rendered article", paragraphs(ARTICLE)));
      // A status of the site's own choosing rather than a standard refusal code:
      // spiegel.de answers 471 to GPTBot, x.com answers 402. Only the crawler
      // gets it, so the report has to call it a block.
      case "/odd-refusal":
        return /bot|crawl|spider/i.test(ua)
          ? send(471, page("Blocked", "<p>Access to this resource is blocked.</p>"))
          : send(200, page("Server-rendered article", paragraphs(ARTICLE)));
      // 404 for the crawler alone: some sites hide pages from bots this way.
      case "/gone-for-bots":
        return /bot|crawl|spider/i.test(ua)
          ? send(404, page("Not found", "<p>Nothing here.</p>"))
          : send(200, page("Server-rendered article", paragraphs(ARTICLE)));
      // 5xx for the crawler alone stays an error: something failed, it is not a block.
      case "/server-error":
        return /bot|crawl|spider/i.test(ua)
          ? send(503, page("Unavailable", "<p>Try again later.</p>"))
          : send(200, page("Server-rendered article", paragraphs(ARTICLE)));
      case "/busy":
        return send(429, page("Too many requests", "<p>Slow down.</p>"));
      case "/secret":
        return send(200, page("Secret", paragraphs(ARTICLE)));
      case "/claude-off":
        return send(200, page("Claude off", paragraphs(ARTICLE)));
      case "/private":
        return send(200, page("Private", paragraphs(ARTICLE)));
      case "/redirect":
        res.writeHead(302, { location: "/ssr" });
        return res.end();
      default:
        return send(404, page("Not found", "<p>Nothing here.</p>"));
    }
  });

  let base = "";
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address() as AddressInfo;
      base = `http://127.0.0.1:${address.port}`;
      resolve();
    });
  });

  return {
    base,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}
