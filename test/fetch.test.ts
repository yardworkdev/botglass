import { test } from "node:test";
import assert from "node:assert/strict";
import {
  describeFetchError,
  edgeMitigation,
  fetchAs,
  isChallengeMitigation,
  isRefusal,
  metaRefreshTarget,
  mitigationOnRedirect,
  toFetchableUrl,
} from "../src/fetch.js";
import { startFixture } from "./fixture.js";

/**
 * The detector must only name a product whose own signature is in the response.
 * A wrong "Cloudflare" in a report is worse than no name at all, because people
 * go and change settings they do not own.
 */
test("a Cloudflare challenge is named from its header", () => {
  assert.equal(
    edgeMitigation({ server: "cloudflare", "cf-mitigated": "challenge" }, "<html>whatever</html>"),
    "Cloudflare challenge",
  );
});

test("a Cloudflare challenge is named from its body when the header is stripped", () => {
  assert.equal(
    edgeMitigation(
      { server: "cloudflare" },
      `<title>Just a moment...</title><script>window.__cf_chl_opt={}</script>`,
    ),
    "Cloudflare challenge",
  );
});

test("a Cloudflare challenge is named from its own title when no script marker is present", () => {
  assert.equal(
    edgeMitigation({ server: "cloudflare" }, "<title>Just a moment...</title>"),
    "Cloudflare challenge",
  );
});

test("the words 'Just a moment' in a page's own copy are not a Cloudflare signature", () => {
  // vinted.de's live home page carries "Just a moment while we process your
  // payment." in its checkout strings; on 29 Dec 2026 that labelled the real
  // 200 page a Cloudflare challenge.
  assert.equal(
    edgeMitigation(
      { server: "cloudflare" },
      `<title>Checkout</title><p>Just a moment while we process your payment.</p>`,
    ),
    null,
  );
});

test("an ordinary 403 from an unknown server names no product", () => {
  assert.equal(edgeMitigation({ server: "nginx" }, "<h1>Forbidden</h1>"), null);
});

test("an Akamai refusal is not called Cloudflare", () => {
  assert.equal(
    edgeMitigation({ server: "AkamaiGHost" }, "<p>Access Denied</p>"),
    "Akamai denial",
  );
});

test("Akamai Bot Manager's bm-verify interstitial is named from its gate document", () => {
  // www.zara.com/de, 29 Dec 2026: HTTP 200, 0 words, meta refresh with a
  // single-use bm-verify token, an iframe to the verify endpoint and the
  // arithmetic that computes the wait.
  assert.equal(
    edgeMitigation(
      {},
      `<!DOCTYPE html><html><head><meta http-equiv="refresh" content="5; URL='/de/?bm-verify=AAQAAAAO'" /><title>&nbsp;</title>` +
        `<script> var i = 1798549747; var j = i + Number("5256" + "5625"); </script></head><body>` +
        `<iframe src="/interstitial/ic.html"></iframe><script>function triggerInterstitialChallenge() { var xhr = new XMLHttpRequest(); xhr.open("POST", "/_sec/verify?provider=interstitial", true); }</script></body></html>`,
    ),
    "Akamai Bot Manager challenge",
  );
  // An article that mentions the parameter is not the gate.
  assert.equal(
    edgeMitigation({}, `<title>What is bm-verify?</title><p>Akamai Bot Manager adds bm-verify= tokens to a URL.</p>`),
    null,
  );
});

test("Fastly's Client Challenge is named from its title and asset path", () => {
  // www.hornbach.de, 30 Dec 2026: HTTP 200, 37 words, script and stylesheet
  // loaded from /_fs-ch-<id>/.
  assert.equal(
    edgeMitigation(
      {},
      `<title>Client Challenge</title><link href="/_fs-ch-1T1wmsGaOgGaSxcX/assets/styles.css"><script>loadScript('/_fs-ch-1T1wmsGaOgGaSxcX/script.js?reload=true')</script>`,
    ),
    "Fastly challenge",
  );
  // Either marker alone is not the gate document.
  assert.equal(edgeMitigation({}, `<title>Client Challenge</title><p>What is this page?</p>`), null);
  assert.equal(edgeMitigation({}, `<title>An article</title><script src="/_fs-ch-abc/script.js"></script>`), null);
});

test("Akamai's own denial page is named, and a branded 403 behind Akamai is not", () => {
  assert.equal(
    edgeMitigation({ server: "AkamaiGHost" }, "<HTML><HEAD><TITLE>Access Denied</TITLE></HEAD><BODY>"),
    "Akamai denial",
  );
  // zalando.de answers a 403 from AkamaiNetStorage with its own page: the CDN
  // carries the refusal but the rule may be the site's, so no product is named.
  assert.equal(
    edgeMitigation({ server: "AkamaiNetStorage" }, "<html lang=de><body>Zalando</body></html>"),
    null,
  );
});

test("Akamai's bare error reference line is named from the server name and the body", () => {
  // www.rakuten.co.jp, 1 Jan 2027: HTTP 200, 43 bytes, `server:
  // AkamaiNetStorage`, body "Reference  #18.1bd91102.…" — 0.4.15 called it
  // "server-rendered content, bot allowed".
  assert.equal(
    edgeMitigation({ server: "AkamaiNetStorage" }, "Reference  #18.1bd91102.1798803317.3b172a38"),
    "Akamai reference error",
  );
  // The reference line without Akamai's server name is ordinary page text,
  // and a full page behind AkamaiNetStorage is the site's own page.
  assert.equal(edgeMitigation({ server: "nginx" }, "Reference  #18.1bd91102.1798803317.3b172a38"), null);
  assert.equal(
    edgeMitigation({ server: "AkamaiNetStorage" }, "Reference  #18.1bd91102.1798803317.3b172a38 " + "<p>Our refund policy</p>".repeat(40)),
    null,
  );
});

test("a Vercel challenge is named from its header and from its body", () => {
  assert.equal(
    edgeMitigation({ server: "Vercel", "x-vercel-mitigated": "challenge" }, "<html></html>"),
    "Vercel challenge",
  );
  assert.equal(
    edgeMitigation({ server: "Vercel" }, "<title>Vercel Security Checkpoint</title>"),
    "Vercel challenge",
  );
});

test("a DataDome block page is named from the captcha host in its body", () => {
  assert.equal(
    edgeMitigation({ server: "CloudFront" }, `<script src="https://ct.captcha-delivery.com/i.js"></script>`),
    "DataDome challenge",
  );
});

test("a HUMAN captcha shell is named even behind another CDN", () => {
  assert.equal(
    edgeMitigation({ server: "Varnish" }, `<div id="px-captcha"></div>`),
    "HUMAN challenge",
  );
});

test("HUMAN's sensor script on a real page is not a challenge", () => {
  // www.target.com (31 Dec 2026) and www.walmart.com (27 Dec 2026) embed
  // HUMAN's sensor on their real home pages: _pxAppId, px-cdn.net, a full nav
  // and hundreds of words. 0.4.15 named them "HUMAN challenge" and called the
  // home page "the gate, not the content". The captcha element is the gate.
  const body =
    `<title>Target : Expect More. Pay Less.</title>` +
    `<script>window._pxAppId="PXabc123";</script>` +
    `<script src="https://client.perimeterx.net/PXabc123/main.min.js"></script>` +
    `<link rel="preconnect" href="https://captcha.px-cdn.net/">` +
    `<main><p>${"Weekly Ad Find Stores Categories Deals Pickup delivery search ".repeat(8)}</p></main>`;
  assert.equal(edgeMitigation({ server: "nginx" }, body), null);
});

test("a HUMAN block page is named from its denial title with the sensor present", () => {
  const body =
    `<title>Access to this page has been denied</title>` +
    `<script>window._pxAppId="PXabc123";</script>` +
    `<p>Please verify you are a human.</p>`;
  assert.equal(edgeMitigation({ server: "nginx" }, body), "HUMAN challenge");
});

/**
 * www.skyscanner.net, 31 Dec 2026: every client got a 307 to
 * /sttc/px/captcha-v2/index.html?… — HUMAN's hosted captcha, a 1-word React
 * shell whose body carries no product name. The redirect path is the evidence.
 */
test("a redirect to HUMAN's hosted captcha is named from the path", () => {
  assert.equal(
    mitigationOnRedirect([
      "https://www.skyscanner.net/sttc/px/captcha-v2/index.html?url=Lz8%3D&uuid=x",
    ]),
    "HUMAN challenge",
  );
  assert.equal(mitigationOnRedirect(["https://example.com/px/captcha/index.html"]), "HUMAN challenge");
  assert.equal(mitigationOnRedirect(["https://example.com/login"]), null);
  assert.equal(mitigationOnRedirect([]), null);
});

/**
 * www.europarl.europa.eu, 31 Dec 2026: a plain request to / got HTTP 200 and a
 * 59-byte `<meta http-equiv="refresh" content="0; url=/portal/en" />` stub.
 * Browsers follow that; Akamai Bot Manager's bm-verify gate also uses a meta
 * refresh (5 s) and must not be followed as one.
 */
test("only an instant meta refresh with a URL is a redirect", () => {
  const base = "https://www.europarl.europa.eu/";
  assert.equal(
    metaRefreshTarget(`<meta http-equiv="refresh" content="0; url=/portal/en" />`, base),
    "https://www.europarl.europa.eu/portal/en",
  );
  assert.equal(
    metaRefreshTarget(`<meta http-equiv="refresh" content="0;URL='/portal/en'">`, base),
    "https://www.europarl.europa.eu/portal/en",
  );
  assert.equal(metaRefreshTarget(`<meta http-equiv="refresh" content="5; url=/de/?bm-verify=x">`, base), null);
  assert.equal(metaRefreshTarget(`<meta http-equiv="refresh" content="360">`, base), null);
  assert.equal(metaRefreshTarget(`<meta http-equiv="refresh" content="0; url=javascript:alert(1)">`, base), null);
});

test("fetchAs follows an instant meta refresh stub and names a captcha redirect", async () => {
  const fixture = await startFixture();
  try {
    const stub = await fetchAs(`${fixture.base}/meta-refresh`, "GPTBot/1.2", { timeoutMs: 5000 });
    assert.equal(stub.status, 200);
    assert.match(stub.finalUrl ?? "", /\/ssr$/);
    assert.equal(stub.mitigation, null);
    assert.match(stub.body, /Server-rendered article/);

    const gate = await fetchAs(`${fixture.base}/human-redirect`, "GPTBot/1.2", { timeoutMs: 5000 });
    assert.equal(gate.status, 200);
    assert.equal(gate.mitigation, "HUMAN challenge");
    assert.equal(gate.redirects.length, 1);
  } finally {
    await fixture.close();
  }
});

test("a DataDome interstitial is named", () => {
  assert.equal(edgeMitigation({ "x-datadome-cld": "submit" }, "<p>blocked</p>"), "DataDome challenge");
});

/**
 * Anubis (anubis.techaro.lol) answers HTTP 200 with a proof-of-work page that
 * carries its challenge as JSON in <script id="anubis_challenge">. Measured on
 * lore.kernel.org, git.kernel.org, bugzilla.kernel.org, src.fedoraproject.org
 * and anubis.techaro.lol on 28 Dec 2026.
 */
test("an Anubis proof-of-work page is named from its challenge script", () => {
  const page =
    `<!doctype html><html lang="en"><head><title>Making sure you&#39;re not a bot!</title>` +
    `<link rel="stylesheet" href="/.within.website/x/xess/xess.min.css">` +
    `<script id="anubis_version" type="application/json">"v1.29.1"</script>` +
    `<script id="anubis_challenge" type="application/json">{"rules":{"algorithm":"metarefresh"}}</script>` +
    `</head><body id="top"><main><h1>Making sure you&#39;re not a bot!</h1></main></body></html>`;
  assert.equal(edgeMitigation({ server: "nginx" }, page), "Anubis challenge");
  assert.equal(isChallengeMitigation("Anubis challenge"), true);
});

/**
 * www.thetimes.co.uk (redirecting to www.thetimes.com) answered every client
 * on 29 Dec 2026 with HTTP 200 and a "Verifying Device" page whose script and
 * stylesheet load from toadmash.net. The page carries 14 words; a browser runs
 * the check and a crawler gets the gate.
 */
test("a ToadMash device-verification page is named from its title and script host", () => {
  const page =
    `<!doctype html><html lang="en"><head><title>Verifying Device</title>` +
    `<link rel="stylesheet" href="https://p.toadmash.net/toadmash-1.0.11.css"></head>` +
    `<body><div class="text">Verifying your device, please wait</div>` +
    `<div id="verification-error">Verification failed. Please try again.</div>` +
    `<script src="https://p.toadmash.net/1798542242/e2560b45.js"></script></body></html>`;
  assert.equal(edgeMitigation({ server: "CloudFront" }, page), "ToadMash device check");
  assert.equal(isChallengeMitigation("ToadMash device check"), true);
});

test("a page that only mentions a device check is not the gate", () => {
  assert.equal(
    edgeMitigation({ server: "nginx" }, "<p>Our device check runs on toadmash.net.</p>"),
    null,
  );
  assert.equal(
    edgeMitigation(
      { server: "nginx" },
      `<title>Verifying Device</title><p>A help article about verification prompts.</p>`,
    ),
    null,
  );
});

test("a page that only talks about Anubis is not the challenge page", () => {
  assert.equal(
    edgeMitigation({ server: "nginx" }, "<p>The site runs Anubis to keep scrapers out.</p>"),
    null,
  );
  // A single quoted attribute from the markup is not the gate either.
  assert.equal(
    edgeMitigation({ server: "nginx" }, `<p>A challenge script with id="anubis_challenge" is injected.</p>`),
    null,
  );
});

/**
 * AWS WAF writes nothing in the body — its challenge is a header and an empty
 * response — so a detector that reads only the body misses the largest CDN.
 */
test("AWS WAF is named from its header, because its challenge body is empty", () => {
  assert.equal(
    edgeMitigation({ server: "CloudFront", "x-amzn-waf-action": "challenge" }, ""),
    "AWS WAF challenge",
  );
  assert.equal(
    edgeMitigation({ server: "CloudFront", "x-amzn-waf-action": "captcha" }, ""),
    "AWS WAF captcha",
  );
  assert.equal(edgeMitigation({ server: "CloudFront" }, ""), null, "no signature, no product name");
});

test("a challenge is classified apart from a denial, because the fixes differ", () => {
  assert.equal(isChallengeMitigation("AWS WAF challenge"), true);
  assert.equal(isChallengeMitigation("Cloudflare challenge"), true);
  assert.equal(isChallengeMitigation("Akamai denial"), false);
  assert.equal(isChallengeMitigation(null), false);
});

test("403 and 429 are refusals, 500 and 404 are not", () => {
  assert.equal(isRefusal(403), true);
  assert.equal(isRefusal(429), true);
  assert.equal(isRefusal(404), false);
  assert.equal(isRefusal(503), false);
  assert.equal(isRefusal(null), false);
});

test("fetchAs records the server and the mitigation of the answer it got", async () => {
  const fixture = await startFixture();
  try {
    const challenged = await fetchAs(`${fixture.base}/challenge`, "GPTBot/1.2", { timeoutMs: 5000 });
    assert.equal(challenged.status, 403);
    assert.equal(challenged.server, "cloudflare");
    assert.equal(challenged.mitigation, "Cloudflare challenge");

    const plain = await fetchAs(`${fixture.base}/refused`, "GPTBot/1.2", { timeoutMs: 5000 });
    assert.equal(plain.status, 403);
    assert.equal(plain.mitigation, null, "no signature, no product name");

    const good = await fetchAs(`${fixture.base}/ssr`, "GPTBot/1.2", { timeoutMs: 5000 });
    assert.equal(good.status, 200);
    assert.equal(good.mitigation, null);

    const dead = await fetchAs("http://127.0.0.1:1/nothing", "GPTBot/1.2", { timeoutMs: 5000 });
    assert.equal(dead.status, null);
    assert.equal(dead.mitigation, null);
    assert.equal(dead.error !== null, true);
  } finally {
    await fixture.close();
  }
});

/**
 * The reason a fetch failed lives in `cause`; the outer TypeError only says
 * "fetch failed". These four messages are the difference between a report a
 * site owner can act on and one that sends them to the wrong place.
 */
function fetchError(message: string, code: string, outer = "fetch failed"): Error {
  const inner = Object.assign(new Error(message), { code });
  return Object.assign(new TypeError(outer), { cause: inner });
}

test("a DNS failure is named as one", () => {
  const err = fetchError("getaddrinfo ENOTFOUND nope.example", "ENOTFOUND");
  assert.equal(describeFetchError(err, 15000), "the hostname does not resolve (DNS lookup failed)");
});

test("an untrusted certificate is named, not buried under 'fetch failed'", () => {
  const err = fetchError("self-signed certificate", "DEPTH_ZERO_SELF_SIGNED_CERT");
  assert.match(describeFetchError(err, 15000), /TLS certificate is not trusted/);
});

test("a timeout says how long it waited", () => {
  const err = Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
  assert.equal(describeFetchError(err, 15000), "no answer within 15s");
});

test("a body that ends early is not reported as a content problem", () => {
  const err = fetchError("terminated", "UND_ERR_SOCKET");
  assert.match(describeFetchError(err, 15000), /ended before it was complete/);
});

test("an HTTP/2 stream error is explained, not pasted", () => {
  // ebay.de drops the stream for crawlers; 0.4.12 printed the raw code.
  const err = fetchError(
    "Stream closed with error code NGHTTP2_INTERNAL_ERROR",
    "ERR_HTTP2_STREAM_ERROR",
  );
  assert.match(describeFetchError(err, 15000), /closed mid-response \(HTTP\/2 stream error\)/);
  assert.doesNotMatch(describeFetchError(err, 15000), /NGHTTP2|ERR_HTTP2/);
});

test("an unknown cause is passed through, never invented", () => {
  const err = Object.assign(new TypeError("fetch failed"), { cause: new Error("something odd happened") });
  assert.equal(describeFetchError(err, 15000), "something odd happened");
});

test("a bare host is completed to https", () => {
  assert.equal(toFetchableUrl("example.com"), "https://example.com/");
  assert.equal(toFetchableUrl("  https://example.com/a  "), "https://example.com/a");
});

test("another scheme is refused by name instead of being rewritten", () => {
  assert.throws(() => toFetchableUrl("file:///etc/passwd"), /not an http\(s\) URL/);
  assert.throws(() => toFetchableUrl("ftp://example.com/x"), /not an http\(s\) URL/);
});

test("an empty or hostless input is a usage error, not a TypeError", () => {
  assert.throws(() => toFetchableUrl(""), /URL is empty/);
  assert.throws(() => toFetchableUrl("http://"), /not a URL botglass can fetch/);
});

/**
 * www.currys.co.uk, 1 Jan 2027: botglass's Chrome user agent got Cloudflare's
 * block page (HTTP 403, "Attention Required! | Cloudflare", "Sorry, you have
 * been blocked"), a different document from its challenge and from the site's
 * page. Naming it is what lets the report say who refused whom.
 */
test("a Cloudflare block page is named from its title and block markers", () => {
  const body =
    `<title>Attention Required! | Cloudflare</title>` +
    `<link rel="stylesheet" href="/cdn-cgi/styles/cf.errors.css" />` +
    `<div id="cf-error-details"><h1>Sorry, you have been blocked</h1></div>`;
  assert.equal(edgeMitigation({ server: "cloudflare" }, body), "Cloudflare block");
  // The title alone can sit on a help page about the error, and the markers
  // alone on a page quoting them.
  assert.equal(
    edgeMitigation({ server: "nginx" }, `<title>Attention Required! | Cloudflare</title><p>How to fix this error.</p>`),
    null,
  );
  assert.equal(
    edgeMitigation({ server: "cloudflare" }, `<p>If the edge says Sorry, you have been blocked you are seeing cf-error-details.</p>`),
    null,
  );
});

/**
 * www.aliexpress.com, 1 Jan 2027: CCBot, Googlebot and meta-externalagent got
 * Alibaba's punish page — HTTP 200, 2 kB of script, 0 words — whose only action
 * is a JavaScript redirect to /_____tmd_____/punish?x5secdata=….
 */
test("Alibaba's punish captcha page is named from the punish path and its token", () => {
  const body =
    `<script>var url = "https://www.aliexpress.com///_____tmd_____/punish?x5secdata=xfgpfW8abc&x5step=1";` +
    `window._config_ = {"action":"captcha"};window.location.replace(url);</script><!--rgv587_flag:sm-->`;
  assert.equal(edgeMitigation({ server: "Tengine/AServer-Ingress" }, body), "Alibaba challenge");
  // The path alone in an article about the page is not the gate document.
  assert.equal(
    edgeMitigation({ server: "nginx" }, `<p>Alibaba sends suspicious clients to /_____tmd_____/punish first.</p>`),
    null,
  );
  assert.equal(
    edgeMitigation({ server: "Tengine" }, `<script>window._config_ = {"action":"captcha"};</script><!--rgv587_flag:sm-->`),
    null,
  );
});
