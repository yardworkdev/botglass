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

/**
 * What vinted.de answered a browser-named request on 29 Dec 2026: Cloudflare's
 * gate carrying 118 words of its own explanation — longer than the 50-word
 * guard that identifies the other interstitials, so the report compared the
 * crawlers' real page with the gate's words. The checkout copy of the real
 * vinted page also contains the phrase "Just a moment", which used to be taken
 * for a Cloudflare marker on its own.
 */
const CHALLENGE_LONG = `<!doctype html><html lang="en-US"><head><title>Vinted</title></head>
<body><h1>One more step to access the site.</h1>
<p>Please type the text you see to the input box below and click "REQUEST ACCESS" to continue.</p>
<p>What happened? The security system for this website has been triggered because of a phrase or content in your submission. If you are reading this, you are most likely a human visitor trying to log in or post a comment that triggered the system.</p>
<p>When will this restriction go away? This restriction will disappear when no more harmful behavior is detected. Completing the challenge above proves you are a human and gives you temporary access. You can ask the website owner to permanently whitelist you.</p>
<p>Note: your actions have been logged.</p>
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

/**
 * What www.ryanair.com answered on 30 Dec 2026 (HTTP 200 at /de/de): 4,734
 * bytes of HTML whose only readable text is the <title> "Ryanair" (1 word),
 * an empty custom-element root <hp-app-root> and module scripts. The shell
 * marker only knew <div id="root"> and friends, so every row read
 * "ok — server-rendered content, bot allowed".
 */
const ANGULAR_SHELL = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Ryanair</title>
<script>function detectLang(){return "en"}</script></head>
<body><hp-app-root></hp-app-root>
<script src="/homepage_dist/desktop/main.js" type="module"></script></body></html>`;

/**
 * What www.delta.com answered on 31 Dec 2026: HTTP 200 from S3 with an 8,362
 * byte Angular shell whose root is the custom element <idp-root> (12 words of
 * text, the <title> alone) and module scripts. 0.4.15 printed "ok —
 * server-rendered content, bot allowed" on all eight rows.
 */
const IDP_ROOT_SHELL = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Delta Air Lines | Flights &amp; Plane Tickets + Hotels &amp; Cars</title></head>
<body><idp-root></idp-root>
<script src="/homepage/mach-core/browser/main.js" type="module"></script></body></html>`;

/**
 * What www.orange.fr/portail answered on 31 Dec 2026: HTTP 200, 1,264 bytes
 * whose only text is a zero-width joiner in the <title>, an empty <header>,
 * an empty <main id="sg1-sections"> and external scripts. 0.4.15 printed
 * "ok — server-rendered content, bot allowed" on every row.
 */
const EMPTY_MAIN_SHELL = `<!doctype html><html lang="fr"><head><title>&#8205;</title></head>
<body><header id="o-header"><div class="ribbon-tmp"></div></header><main id="sg1-sections"></main><template id="prefooterSeoTmp"></template>
<script src="/sg1/sg1_accueils.js"></script></body></html>`;

/**
 * What crates.io answered on 1 Jan 2027: HTTP 200, 5,989 bytes of
 * client-rendered SvelteKit whose only text is the 4-word <title>; the body
 * holds an empty <div style="display: contents"> with only SvelteKit's
 * bootstrap script calling kit.start(). No id on the div, so the shell marker
 * missed it and 0.4.15 printed "ok — server-rendered content, bot allowed" on
 * all eight rows.
 */
const SVELTEKIT_SHELL = `<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>crates.io: Rust Package Registry</title></head>
<body data-sveltekit-preload-data="hover">
<noscript>For full functionality of this site it is necessary to enable JavaScript.</noscript>
<div style="display: contents">
<script>
{ __sveltekit_jq0ljx = { base: "", version: "1798100254951" }; const element = document.currentScript.parentElement; import("/_app/immutable/entry/start.BNfYgUfG.js").then(async (kit) => { kit.init(__sveltekit_jq0ljx); const app = await import("/_app/immutable/entry/app.DbcZbLS4.js"); kit.start(app, element); }); }
</script>
</div></body></html>`;

/** robots.txt that blocks every crawler except Googlebot (www.dw.com, 30 Dec 2026). */
const ROBOTS_GOOGLEBOT_ONLY = `User-agent: *
Disallow: /

User-agent: Googlebot
Allow: /
`;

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

/**
 * What Anubis answered on 28 Dec 2026 on lore.kernel.org, git.kernel.org,
 * bugzilla.kernel.org, src.fedoraproject.org and anubis.techaro.lol itself:
 * HTTP 200 and a small HTML page carrying the proof-of-work challenge as JSON
 * in <script id="anubis_challenge">. The text is the gate's own explanation
 * (65 to 186 words depending on the version), never the site's content — and
 * 0.4.15 printed "ok — server-rendered content, bot allowed" for every row.
 */
const ANUBIS_CHALLENGE = `<!doctype html><html lang="en"><head><title>Making sure you&#39;re not a bot!</title>
<link rel="stylesheet" href="/.within.website/x/xess/xess.min.css?cachebuster=v1.29.1">
<meta name="robots" content="noindex,nofollow">
<script id="anubis_version" type="application/json">"v1.29.1"</script>
<script id="anubis_challenge" type="application/json">{"rules":{"algorithm":"metarefresh","difficulty":1},"challenge":{"issuedAt":"2026-12-28T11:33:43Z","id":"01a2bc6d-851a-7991-97bd-d3c04a5f7d5d","method":"metarefresh","difficulty":1}}</script>
<script id="anubis_base_prefix" type="application/json">""</script>
</head><body id="top"><main><h1 id="title">Making sure you&#39;re not a bot!</h1>
<div><img src="/.within.website/x/cmd/anubis/static/img/pensive.webp" alt=""><p>Loading...</p>
<p>Please wait a moment while we ensure the security of your connection.</p></div>
<p>Anubis could not load its JavaScript. The server may be overloaded. Please reload the page to try again. This is a measure against bots and malicious requests similar to a CAPTCHA. However, instead of having to do work yourself, your browser is given a calculation task that it has to solve to ensure that it is a valid client. This concept is called Proof of Work. The task is calculated in a few seconds and you are granted access.</p>
<footer><p>Protected by Anubis From Techaro. Made with love in Canada.</p>
<p>Mascot design by CELPHASE.</p>
<p>This website is running Anubis version v1.29.1.</p></footer></main>
<script src="/.within.website/x/cmd/anubis/static/js/main.mjs"></script></body></html>`;

/**
 * What www.thetimes.co.uk (redirecting to www.thetimes.com) answered every
 * client on 29 Dec 2026: HTTP 200 with a 1,340-byte "Verifying Device" page
 * whose script and stylesheet load from toadmash.net. A browser runs the
 * script; a crawler gets the 14-word gate. 0.4.15 called it "server-rendered
 * content, bot allowed" on four rows and advised moving copy into the HTML.
 */
const DEVICE_CHECK = `<!DOCTYPE html><html lang="en"><head runat="server"><meta charset="UTF-8"><meta name="viewport" content="initial-scale=1,width=device-width,maximum-scale=1"><meta http-equiv="Cache-Control" content="no-cache, no-store, must-revalidate"><meta http-equiv="Pragma" content="no-cache"><meta http-equiv="Expires" content="0"><title>Verifying Device</title><link rel="stylesheet" href="https://p.toadmash.net/toadmash-1.0.11.css"></head><body><div class="text">Verifying your device, please wait</div><div id="verification-error">Verification failed. Please try again.</div><button id="verification-retry">Try Again</button><form class="monocle-enriched"></form><input type="hidden" name="IDs" value="2ee88365-1d5b-49c8-bd11-75b96f35e4ae,a29a3851c8f06b70e998ff07b08c568b"><div class="wrapper-values" style="display:none"></div><noscript><div id="no-js-msg">Verification failed. Please try again.</div></noscript><script src="https://p.toadmash.net/1798542242/e2560b45-367f-4fcd-b81e-dcf9be633934.js"></script></body></html>`;

/**
 * A challenge/error response whose inline script is the size of an app bundle.
 * canva.com answered 0.4.15 with a 754 kB Cloudflare 403 challenge, expedia.de
 * with a 429; both word counts are under 30, so the shell heuristic matched
 * the gate's script and warned "the raw HTML looks like an application shell".
 */
const BIG_SCRIPT = `<script>${"window.__challenge=1;".repeat(1200)}</script>`;
const CHALLENGE_WITH_SCRIPT = `<!doctype html><html lang="en"><head><title>Canva</title></head><body><div id="root"></div><h1>One more step</h1><p>Please wait while we verify your browser before you continue to the site.</p>${BIG_SCRIPT}</body></html>`;
const BUSY_WITH_SCRIPT = `<!doctype html><html lang="en"><head><title>Expedia</title></head><body><div id="app"></div><p>Too many requests. Please try again shortly.</p>${BIG_SCRIPT}</body></html>`;

/**
 * What www.zara.com/de answered a browser-named request with on 29 Dec 2026:
 * Akamai Bot Manager's bm-verify interstitial. HTTP 200, 2,132 bytes, zero
 * words of text: a meta refresh carrying a single-use token, an iframe to the
 * verify endpoint, and the arithmetic that computes the wait. 0.4.15 called it
 * "either a JavaScript shell or it is not HTML" and told the owner to put the
 * page's main copy in the server response — while all eight crawlers got
 * Akamai's 403 denial page.
 */
const AKAMAI_BM_VERIFY = `<!DOCTYPE html><html><head> <meta charset="utf-8"> <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no"> <meta http-equiv="refresh" content="5; URL='/de/?bm-verify=AAQAAAAO_____test-token'" /><title>&nbsp;</title><script> var i = 1798549747; var j = i + Number("5256" + "5625"); </script> </head> <noscript> <iframe style="border: none; height: 100%; width: 100%;" src=""></iframe></noscript><body> <iframe style="border: none; width: 100vw; height: 100vh;" src="/interstitial/ic.html"> </iframe> <script> function triggerInterstitialChallenge() {var xhr = new XMLHttpRequest(); xhr.withCredentials = true; xhr.open("POST", "/_sec/verify?provider=interstitial", true); xhr.send();} </script></body></html>`;
const AKAMAI_DENIAL = `<!DOCTYPE HTML><HTML><HEAD><TITLE>Access Denied</TITLE></HEAD><BODY><H1>Access Denied</H1><P>You don't have permission to access this server.<P>Reference #18.6c9e645f.1798549747.1783983f</P></BODY></HTML>`;

/**
 * What www.hornbach.de answered on 30 Dec 2026: Fastly's client challenge
 * served with HTTP 200 and a 3 kB page titled "Client Challenge" whose script
 * and stylesheet load from /_fs-ch-<id>/. Five crawlers and a plain curl got
 * the 1,925-word shop page; GPTBot, ChatGPT-User and Googlebot got the gate.
 * 0.4.15 called those three rows "ok — server-rendered content, bot allowed"
 * and told the owner to put the page's main copy in the server response.
 */
const FASTLY_CHALLENGE = `<!DOCTYPE html>
<html lang="en">
  <head>
    <link href="/_fs-ch-1T1wmsGaOgGaSxcX/assets/styles.css" rel="stylesheet" />
    <title>Client Challenge</title>
  </head>
  <body>
    <noscript>
      <span>JavaScript is disabled in your browser.</span>
      <p>Please enable JavaScript to proceed.</p>
    </noscript>
    <div id="loading-error" role="alert">
      A required part of this site couldn’t load. This may be due to a browser
      extension, network issues, or browser settings. Please check your
      connection, disable any ad blockers, or try using a different browser.
    </div>
    <script>
      loadScript('/_fs-ch-1T1wmsGaOgGaSxcX/script.js?reload=true');
    </script>
  </body>
</html>`;

/**
 * What www.boehringer-ingelheim.com answered every client on 31 Dec 2026:
 * HTTP 200 and a 1 kB Imperva (formerly Incapsula) incident page — an empty
 * document whose iframe loads /_Incapsula_Resource?… and whose only text is
 * "Request unsuccessful. Incapsula incident ID: …" (6 words). 0.4.15 called
 * all eight rows "ok — server-rendered content, bot allowed", warned "Only 6
 * words of text in the raw HTML" and told the owner to put the page's main
 * copy in the server response.
 */
const IMPERVA_BLOCK = `<html style="height:100%"><head><META NAME="ROBOTS" CONTENT="NOINDEX, NOFOLLOW"><meta name="format-detection" content="telephone=no"><meta name="viewport" content="initial-scale=1.0"><meta http-equiv="X-UA-Compatible" content="IE=edge,chrome=1"><script type="text/javascript" src="/_Incapsula_Resource?SWJIYLWA=719d34d31c8e3a6e6fffd425f7e032f3"></script><script src="/slipperfect-Till-commond-visit-and-at-ple-forrow" async></script><script type="text/javascript">if (sessionStorage) { sessionStorage.setItem('distil_referrer', document.referrer); }</script></head><body style="margin:0px;height:100%"><iframe id="main-iframe" src="/_Incapsula_Resource?SWUDNSAI=31&xinfo=47-72592469-0%202NNN%20RT%281798707896846%2029%29%20q%280%20-1%20-1%20-1%29%20r%280%20-1%29%20B12%284%2c316%2c0%29&incident_id=690000290641100297-380500365502711663&edet=12&cinfo=04000000&rpinfo=0&cts=estdHS6WQ%2fX5GSAoDhmG4B3xkagU5m3jmd20yzIPoVvrf1DEkhSOKgjL9yxHcOyP&cip=152.53.22.10&mth=GET" frameborder=0 width="100%" height="100%" marginheight="0px" marginwidth="0px">Request unsuccessful. Incapsula incident ID: 690000290641100297-380500365502711663</iframe></body></html>`;

/**
 * What www.rakuten.co.jp served botglass at 11:35 UTC on 1 Jan 2027: HTTP 200
 * from AkamaiNetStorage, text/html, 43 bytes — the whole body is Akamai's
 * bare error reference line (9 words by this tool's count), not a page. The
 * same clients got the real 172 kB page minutes later.
 */
const AKAMAI_REFERENCE = "Reference  #18.1bd91102.1798803317.3b172a38";

/**
 * What www.currys.co.uk answered botglass's Chrome user agent on 1 Jan 2027:
 * Cloudflare's own block page — HTTP 403, 6 kB, 127 words, <title>Attention
 * Required! | Cloudflare</title>, heading "Sorry, you have been blocked", the
 * cf-error-details wrapper and cf.errors.css. curl with the same user agent
 * got the 385 kB managed challenge instead, and PerplexityBot and CCBot got
 * the real 1,025-word shop page. 0.4.15 named no product and printed "The
 * edge in front of your origin refused a plain request too (HTTP 403).
 * Nothing below is a content verdict until that is answered." over two rows
 * that were content verdicts.
 */
const CLOUDFLARE_BLOCK = `<!DOCTYPE html>
<html lang="en-US"><head><title>Attention Required! | Cloudflare</title>
<meta charset="UTF-8" /><meta name="robots" content="noindex, nofollow" />
<link rel="stylesheet" id="cf_styles-css" href="/cdn-cgi/styles/cf.errors.css" />
</head><body><div id="cf-wrapper"><div id="cf-error-details" class="cf-error-details-wrapper">
<div class="cf-wrapper cf-header cf-error-overview"><h1 data-translate="block_headline">Sorry, you have been blocked</h1>
<h2 class="cf-subheadline"><span data-translate="unable_to_access">You are unable to access</span> currys.co.uk</h2></div>
<div class="cf-section cf-highlight"><p>You are unable to access currys.co.uk because this site is blocking your access. The owner of this site has restricted access to it.</p></div>
<div class="cf-footer"><div class="cf-footer-item">Cloudflare Ray ID: <strong>a731bdbb9fe3ccda</strong></div>
<div class="cf-footer-item">Performance &amp; security by <a href="https://www.cloudflare.com/5xx-error-landing">Cloudflare</a></div></div>
</div></div></body></html>`;

/**
 * What www.aliexpress.com answered CCBot, Googlebot and meta-externalagent on
 * 1 Jan 2027: HTTP 200 from Tengine/AServer-Ingress and a 2 kB script page
 * with no readable text whose only action is a JavaScript redirect to
 * /_____tmd_____/punish?x5secdata=… (action "captcha", rgv587_flag trailer).
 * A browser and the other five crawlers got the 520-word shop page, and
 * 0.4.15 called those three rows "cloaked" and advised serving them the
 * browser's text.
 */
const ALIBABA_PUNISH = `<script>sessionStorage.x5referer = window.location.href;var url = window.location.protocol + "//www.aliexpress.com///_____tmd_____/punish?x5secdata=xfgpfW8testtoken&x5step=1";window.location.replace(url);window._config_ = {"action":"captcha","url":"https://www.aliexpress.com///_____tmd_____/punish?x5secdata=xfgpfW8testtoken&x5step=1"};</script><!--rgv587_flag:sm-->`;

/**
 * What www.dazn.com answered a plain browser request on 1 Jan 2027: HTTP 200
 * from S3/CloudFront and a 102 kB application shell with 0 words of text, an
 * empty <div id="root">-style mount and a bundle-sized inline script, while
 * all eight crawlers got the 822-word page. 0.4.15 warned "The raw HTML has
 * no readable text at all" next to eight `ok` rows that carried it.
 */
const ZERO_WORD_SHELL = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title></title></head>
<body><div id="root"></div><script>${"window.__boot=1;".repeat(1500)}</script></body></html>`;

/**
 * What www.rakuten.co.jp answered on 1 Jan 2027: HTTP 200 with 167 kB of HTML
 * whose readable text is 9 words — the 5-word title and a hidden
 * no-JavaScript caution — the shop carried in data-* attributes and 33
 * scripts, with no recognised mount node. Chromium renders 6,714 words from
 * it. 0.4.15 printed "ok — server-rendered content, bot allowed" on all eight
 * rows and called the 9 words a thin page to rewrite.
 */
const THIN_BIG_DOCUMENT = `<!doctype html><html lang="ja"><head><meta charset="utf-8">
<title>【楽天市場】Shopping is Entertainment! ： インターネット最大級の通信販売、通販オンラインショッピングコミュニティ</title>
</head><body><div id="wrapper"><div id="no-js-caution" style="display:none;">
<p>ご使用のブラウザでJavaScriptが無効なため、一部の機能をご利用できません。</p>
<p>JavaScriptの設定方法は、楽天市場ヘルプページをご覧ください。</p></div>
${'<div data-settings=\'{"component":"menu","items":["ranking","deal","travel","card","bank"]}\'></div>'.repeat(900)}
<script src="/app.js"></script></div></body></html>`;

/**
 * What www.skyscanner.net sent every client on 31 Dec 2026 after a 307 to
 * /sttc/px/captcha-v2/index.html?… : HUMAN's (formerly PerimeterX) hosted
 * captcha app, a 708-byte React shell with a single title word. No product
 * name is in the body; the redirect path is the only evidence.
 */
const HUMAN_CAPTCHA_SHELL = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="x-ua-compatible" content="ie=edge"><meta name="viewport" content="width=device-width,initial-scale=1,shrink-to-fit=no"><title>Skyscanner</title><link rel="icon" href="/favicon.ico"><script type="text/javascript">window.__pageLoadedTime=Date.now()</script><script defer="defer" src="./static/js/main.8866143b.js"></script></head><body><noscript>You need to enable JavaScript to run this app.</noscript><div id="root"></div></body></html>`;

/**
 * What www.europarl.europa.eu answered a plain browser request with on
 * 31 Dec 2026: HTTP 200 and a 59-byte instant meta-refresh stub to
 * /portal/en. Every crawler got HTTP 403 from CloudFront.
 */
const META_REFRESH_STUB = `<meta http-equiv="refresh" content="0; url=/ssr" />`;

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

/**
 * The shape of www.amnesty.org's robots.txt, read as curl and GPTBot with
 * HTTP 200 (1,906 bytes) on 30 Dec 2026: a wildcard group with path rules and
 * a PerplexityBot group that disallows the whole site. The browser-named
 * request to /robots.txt met Cloudflare's 403 challenge instead, and 0.4.15
 * called the file unreadable, called PerplexityBot "bot allowed" and advised
 * nothing about its robots group.
 */
const ROBOTS_PERPLEXITY_BLOCKED = `# trimmed to the lines that decide the verdict
User-agent: *
Disallow: /search/

User-agent: PerplexityBot
Disallow: /
`;

export interface FixtureOptions {
  /**
   * How /robots.txt answers when the browser-named request is refused, from
   * live sites measured on 30 Dec 2026:
   * - "browser-challenge": www.amnesty.org — Cloudflare's 403 challenge to the
   *   browser-named request, the rules with HTTP 200 to curl and GPTBot.
   * - "browser-and-curl": www.decathlon.de — 403 to the browser, 503 to curl,
   *   the rules with HTTP 200 to GPTBot.
   * - "all-refused": www.bauhaus.info — 403 to every client.
   * - "googlebot-only": www.dw.com — everything disallowed except Googlebot.
   */
  robots?: "browser-challenge" | "browser-and-curl" | "all-refused" | "googlebot-only";
}

export interface Fixture {
  base: string;
  close(): Promise<void>;
}

export async function startFixture(options: FixtureOptions = {}): Promise<Fixture> {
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
      case "/robots.txt": {
        if (options.robots === "all-refused") {
          return send(403, page("Forbidden", "<p>Access denied.</p>"));
        }
        if (options.robots === "googlebot-only") {
          return send(200, ROBOTS_GOOGLEBOT_ONLY, "text/plain; charset=utf-8");
        }
        if (options.robots === "browser-challenge" && /Chrome\//.test(ua)) {
          res.writeHead(403, {
            "content-type": "text/html; charset=utf-8",
            server: "cloudflare",
            "cf-mitigated": "challenge",
          });
          return res.end(CHALLENGE);
        }
        if (options.robots === "browser-and-curl") {
          if (/Chrome\//.test(ua)) {
            res.writeHead(403, {
              "content-type": "text/html; charset=utf-8",
              server: "cloudflare",
              "cf-mitigated": "challenge",
            });
            return res.end(CHALLENGE);
          }
          if (/^curl\//i.test(ua)) return send(503, "upstream connect error or disconnect/reset before headers");
        }
        return send(200, options.robots ? ROBOTS_PERPLEXITY_BLOCKED : ROBOTS, "text/plain; charset=utf-8");
      }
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
      // www.ryanair.com on 30 Dec 2026: a 1-word Angular application shell
      // whose root is a custom element, not <div id="root">.
      case "/angular-shell":
        return send(200, ANGULAR_SHELL);
      // www.delta.com on 31 Dec 2026: an <idp-root> Angular shell, 12 words.
      case "/idp-root-shell":
        return send(200, IDP_ROOT_SHELL);
      // www.orange.fr/portail on 31 Dec 2026: a 1-word shell with an empty
      // <main id="sg1-sections"> and external scripts.
      case "/empty-main-shell":
        return send(200, EMPTY_MAIN_SHELL);
      // crates.io on 1 Jan 2027: a client-rendered SvelteKit shell whose only
      // text is the 4-word title, an empty <div style="display: contents">
      // and the bootstrap script.
      case "/sveltekit-shell":
        return send(200, SVELTEKIT_SHELL);
      // What www.instagram.com answered on 27 Dec 2026: a browser user agent
      // gets the 1-word application shell, every crawler gets a server-rendered
      // login page. The crawler is not waiting for JavaScript — it got a
      // different page in the HTML, and the report must not call its row
      // js-dependent or say it "gets almost nothing".
      case "/shell-for-browser":
        if (/Chrome\//.test(ua)) return send(200, SHELL);
        return send(200, page("Log in", paragraphs(LOGIN_PAGE_FOR_CRAWLERS)));
      // What www.dm.de answered on 29 Dec 2026: the plain browser request and
      // meta-externalagent got a 7-word application shell while the other seven
      // crawlers got a 1,778-word server-rendered page.
      case "/shell-for-browser-one-bot":
        if (/Chrome\//.test(ua) || /meta-externalagent/i.test(ua)) return send(200, SHELL);
        return send(200, page("Shop", paragraphs(ARTICLE)));
      // What www.zara.com/de answered on 29 Dec 2026: a browser-named request
      // got Akamai Bot Manager's bm-verify interstitial (HTTP 200, 0 words)
      // and every crawler got Akamai's 403 denial page.
      case "/akamai-bm-verify":
        if (/bot|crawl|spider|meta-externalagent/i.test(ua)) return send(403, AKAMAI_DENIAL);
        return send(200, AKAMAI_BM_VERIFY);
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
      // What vinted.de answered on 29 Dec 2026: the request that named itself
      // Chrome on macOS got Cloudflare's 403 gate (118 words), while a plain
      // curl and all eight crawlers got the real page (961 words). The gate is
      // longer than the 50-word guard, and the site's real page carries the
      // phrase "Just a moment" in its checkout copy.
      case "/cloudflare-challenge-browser":
        if (/Chrome\//.test(ua)) {
          res.writeHead(403, {
            "content-type": "text/html; charset=utf-8",
            server: "cloudflare",
            "cf-mitigated": "challenge",
          });
          return res.end(CHALLENGE_LONG);
        }
        return send(200, page("Server-rendered article", paragraphs(ARTICLE)));
      // A real 200 page behind Cloudflare whose own copy says "Just a moment
      // while we process your payment.": 30-odd words, so a false challenge
      // label would turn every row into `challenged`.
      case "/checkout-copy":
        res.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          server: "cloudflare",
        });
        return res.end(
          page(
            "Checkout",
            "<p>Just a moment while we process your payment. Your order is being confirmed and the receipt will arrive by email in a few seconds.</p>",
          ),
        );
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
      // Anubis answers HTTP 200 with its proof-of-work page to every client
      // that has not solved a challenge — a browser solves it in JavaScript,
      // a crawler never does. Measured on anubis.techaro.lol, 28 Dec 2026.
      case "/anubis-challenge":
        return send(200, ANUBIS_CHALLENGE);
      // What gcc.gnu.org/bugzilla and gitlab.freedesktop.org answered on
      // 28 Dec 2026: Anubis's policy challenges browser, GPTBot, Googlebot,
      // ClaudeBot and meta-externalagent user agents and serves the real page
      // to CCBot and a plain curl.
      case "/anubis-allows-ccbot":
        if (/CCBot|^curl\//i.test(ua)) return send(200, page("Server-rendered article", paragraphs(ARTICLE)));
        return send(200, ANUBIS_CHALLENGE);
      // A site that put an Anubis ALLOW rule in front of browser user agents
      // and left the crawlers to be challenged: the browser gets the article,
      // every crawler gets the proof-of-work page.
      case "/anubis-for-crawlers":
        if (/Chrome\//.test(ua)) return send(200, page("Server-rendered article", paragraphs(ARTICLE)));
        return send(200, ANUBIS_CHALLENGE);
      // www.thetimes.co.uk on 29 Dec 2026: a 200 "Verifying Device" gate from
      // toadmash.net served to every client, browser and crawler alike.
      case "/device-check":
        return send(200, DEVICE_CHECK);
      // www.hornbach.de on 30 Dec 2026: Fastly's Client Challenge for the
      // plain browser request and GPTBot, ChatGPT-User and Googlebot; the
      // other five crawlers and a plain curl got the shop page.
      case "/fastly-challenge":
        if (/Chrome\/|GPTBot|ChatGPT-User|Googlebot/i.test(ua)) return send(200, FASTLY_CHALLENGE);
        return send(200, page("Shop", paragraphs(ARTICLE)));
      // www.boehringer-ingelheim.com on 31 Dec 2026: Imperva's incident page
      // answered every client with HTTP 200 and 6 words.
      case "/imperva-block":
        return send(200, IMPERVA_BLOCK);
      // The same page served to every non-browser client while the plain
      // Chrome request gets the page: a block page can be aimed at crawlers.
      case "/imperva-block-for-crawlers":
        if (/Chrome\//.test(ua)) return send(200, page("Server-rendered article", paragraphs(ARTICLE)));
        return send(200, IMPERVA_BLOCK);
      // www.rakuten.co.jp on 1 Jan 2027: Akamai's edge answered every client
      // with HTTP 200 and a bare "Reference  #18.…" line in place of the page.
      case "/akamai-reference":
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", server: "AkamaiNetStorage" });
        return res.end(AKAMAI_REFERENCE);
      // The same reference line served to crawlers while the browser gets the page.
      case "/akamai-reference-for-crawlers":
        if (/Chrome\//.test(ua)) return send(200, page("Server-rendered article", paragraphs(ARTICLE)));
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", server: "AkamaiNetStorage" });
        return res.end(AKAMAI_REFERENCE);
      // www.rakuten.co.jp on 1 Jan 2027: a thin client-rendered page in a 160 kB
      // HTML document, no recognised mount node.
      case "/thin-big-document":
        return send(200, THIN_BIG_DOCUMENT);
      // www.currys.co.uk on 1 Jan 2027: Cloudflare's block page (HTTP 403,
      // "Attention Required! | Cloudflare") for the browser-named request and
      // every crawler except PerplexityBot and CCBot, which got the page.
      case "/cloudflare-block":
        if (/PerplexityBot|CCBot/.test(ua)) return send(200, page("Shop", paragraphs(ARTICLE)));
        res.writeHead(403, { "content-type": "text/html; charset=utf-8", server: "cloudflare" });
        return res.end(CLOUDFLARE_BLOCK);
      // The same block page served to every client, browser included.
      case "/cloudflare-block-all":
        res.writeHead(403, { "content-type": "text/html; charset=utf-8", server: "cloudflare" });
        return res.end(CLOUDFLARE_BLOCK);
      // www.aliexpress.com on 1 Jan 2027: Alibaba's punish captcha script for
      // CCBot, Googlebot and meta-externalagent; a browser and the other bots
      // get the shop page.
      case "/alibaba-punish":
        if (/CCBot|Googlebot|meta-externalagent/i.test(ua)) return send(200, ALIBABA_PUNISH);
        return send(200, page("Shop", paragraphs(ARTICLE)));
      // www.dazn.com on 1 Jan 2027: the plain request gets a 0-word shell and
      // every crawler gets the article.
      case "/zero-shell-for-browser":
        if (/Chrome\//.test(ua)) return send(200, ZERO_WORD_SHELL);
        return send(200, page("Server-rendered article", paragraphs(ARTICLE)));
      // www.yahoo.co.jp on 1 Jan 2027: HTTP 403 to the browser-named request
      // and six crawlers (a notice that the site is not available in the EEA)
      // and HTTP 200 with the page for Googlebot.
      case "/refused-with-googlebot":
        if (/Googlebot/i.test(ua)) return send(200, page("Server-rendered article", paragraphs(ARTICLE)));
        return send(403, page("Not available", "<p>This service is not available in your region.</p>"));
      // www.skyscanner.net on 31 Dec 2026: every client got a 307 to HUMAN's
      // (formerly PerimeterX) hosted captcha, a 1-word application shell.
      case "/human-redirect":
        res.writeHead(307, { location: "/sttc/px/captcha-v2/index.html?url=Lz8%3D" });
        return res.end();
      case "/sttc/px/captcha-v2/index.html":
        return send(200, HUMAN_CAPTCHA_SHELL);
      // www.europarl.europa.eu on 31 Dec 2026: the plain browser request got
      // HTTP 200 and a 59-byte instant meta-refresh stub to /portal/en, while
      // every crawler got HTTP 403 from CloudFront.
      case "/meta-refresh-blocked":
        if (/Chrome\//.test(ua)) return send(200, META_REFRESH_STUB);
        return send(403, page("403 Forbidden", "<p>You don't have permission to access this page on this server.</p>"));
      // A site that answers every client with an instant meta-refresh stub.
      case "/meta-refresh":
        return send(200, META_REFRESH_STUB);
      // canva.com on 29 Dec 2026: a Cloudflare 403 challenge page with a
      // bundle-sized inline script; under 30 words, so it looked like a shell.
      case "/challenge-with-script":
        res.writeHead(403, {
          "content-type": "text/html; charset=utf-8",
          server: "cloudflare",
          "cf-mitigated": "challenge",
        });
        return res.end(CHALLENGE_WITH_SCRIPT);
      // expedia.de on 29 Dec 2026: a 429 page with a bundle-sized inline script.
      case "/busy-with-script":
        return send(429, BUSY_WITH_SCRIPT);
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
