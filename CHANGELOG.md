# Changelog

## 0.4.16 — 2027-01-02

- **Cloudflare's block page was unnamed, Alibaba's punish captcha read as cloaking, and a refusal
  printed "Nothing below is a content verdict" over rows that had the page.** A 1 January 2027
  sweep of 30 fresh live sites found www.currys.co.uk answering botglass's Chrome user agent with
  Cloudflare's own refusal page — HTTP 403, 6 kB, `<title>Attention Required! | Cloudflare</title>`,
  `Sorry, you have been blocked`, `cf-error-details` — while curl with the same user agent got the
  managed challenge and PerplexityBot and CCBot got the real 1,025-word shop page; 0.4.15 named no
  product and printed "The edge in front of your origin refused a plain request too (HTTP 403).
  Nothing below is a content verdict until that is answered." over two rows that were content
  verdicts. The page is named `Cloudflare block` and treated like the other block pages, and the
  message names the crawlers served through it. www.aliexpress.com answered CCBot, Googlebot and
  meta-externalagent with HTTP 200 and a 2 kB script page (0 words) whose only action is a
  JavaScript redirect to `/_____tmd_____/punish?x5secdata=…` (`action: "captcha"`), while a
  browser and the other five crawlers got the 520-word shop page; 0.4.15 called those three rows
  `cloaked` and advised serving them the browser's text. It is named `Alibaba challenge` and the
  fix line points at the site's anti-bot rules. www.yahoo.co.jp answered the browser-named request
  and six crawlers HTTP 403 (a notice that the site is not available in the EEA) and Googlebot
  HTTP 200 with 230 words: the generic 4xx line now names the rows that got through instead of
  saying "too" and "Nothing below is a content verdict". www.dazn.com answered the plain request
  with a 102 kB, 0-word application shell and all eight crawlers with the 822-word page: the
  "no readable text at all" warning is skipped when a crawler row carries the page (the shell note
  about the browser request stays). 293 tests; the seven new regression tests fail on c7cb1e3 and
  pass here; the live re-sweep of the 30 sites changes currys, aliexpress, yahoo, dazn and
  rightmove, the rest is live drift.
- **A thin page in an oversized HTML document was called server-rendered content, and Akamai's
  bare error reference line was read as the page.** A 1 January 2027 sweep of 30 fresh live sites
  found www.rakuten.co.jp answering HTTP 200 with 167 kB of HTML whose readable text is 9 words
  (the 5-word title and a hidden no-JavaScript caution), the shop carried in `data-*` attributes
  and 33 scripts, with no recognised mount node; Chromium renders 6,714 words from the same URL.
  0.4.15 printed `ok — server-rendered content, bot allowed` on all eight rows and called the 9
  words a thin page to rewrite. The shell heuristic now also fires on a page under 30 words whose
  document is over 50 kB, and the finding names the shape it saw. Checking the same host, a
  browser-named curl request got HTTP 200, 43 bytes from `server: AkamaiNetStorage` whose whole
  body was `Reference  #18.1bd91102.…` — Akamai's bare error reference; `edgeMitigation` now
  names it `Akamai reference error` and it is treated like a block page (rows read `error` when a
  plain request met it too, `ua-blocked` when only the crawler did, never a thin page to
  rewrite). 286 tests; the five new regression tests fail on 3312627 and pass here; the live
  re-sweep of the 30 sites changes only rakuten.co.jp.
- **A client-rendered SvelteKit shell was called server-rendered content, and a report contradicted
  itself about Googlebot.** A 1 January 2027 sweep of 30 fresh live sites found crates.io answering
  HTTP 200 with 5,989 bytes whose only text is its 4-word `<title>`: the body is SvelteKit's empty
  `<div style="display: contents">` holding only the bootstrap script that imports the app and calls
  `kit.start()`. With no id on the div, the shell marker missed it and 0.4.15 printed `ok —
  server-rendered content, bot allowed` on all eight rows and advised putting the page's main copy
  in the server response. The shell marker now also matches SvelteKit's empty `display: contents`
  div holding only a script. www.tiktok.com refused a Googlebot-named request with HTTP 403 while
  the seven AI crawlers got HTTP 200 (robots.txt disallows them): the warning read "That is what CDN
  verification of Googlebot looks like from anywhere but Google; check Search Console before
  treating it as a block" while the fix line said "Googlebot was refused with HTTP 403; check
  WAF/CDN bot rules, user-agent filtering and rate limits", because the fix line counted only `ok`
  rows while the warning counted every crawler answered under HTTP 400. Both now use the same test.
  281 tests; the two new regression tests fail on ee748de and pass here; the live re-sweep of the
  30 sites changes only crates.io and tiktok.
- **A HUMAN sensor script on a real page was read as a HUMAN challenge, and two more application
  shells as server-rendered content.** A 31 December sweep of 30 fresh live sites found
  www.target.com answering a plain browser request with its real 356-word home page (title "Target :
  Expect More. Pay Less.", the full nav) — and 0.4.15 printed *"A plain request met HUMAN challenge
  (HTTP 200, 356 words): this is a rule at the edge, and the page that answered the browser request
  is the gate, not the content."* The only HUMAN evidence was `window._pxAppId`, HUMAN's sensor
  script, which sits on every page of a site that uses HUMAN (www.walmart.com's real 248-word home
  page carries it too, and was mislabelled on 27 December). The challenge document itself carries
  the `px-captcha` element (bloomberg.com's 403, wayfair.com's 429) or the denial title
  "Access to this page has been denied" / "Pardon Our Interruption" next to the sensor; the sensor
  alone is no longer a challenge. www.delta.com answered HTTP 200 from S3 with an 8,362-byte Angular
  shell whose only text is its 12-word `<title>`, an empty `<idp-root>` and module scripts;
  www.orange.fr/portail answered HTTP 200 with a 1,264-byte page whose only text is a zero-width
  joiner, an empty `<main id="sg1-sections">` and external scripts. 0.4.15 printed `ok —
  server-rendered content, bot allowed` on all eight rows of both. The shell marker now also matches
  custom-element roots ending in `-root` (`<idp-root>`, not just `<app-root>`/`<hp-app-root>`) and an
  empty `<main>`. 279 tests; the three new regression tests fail on 77c43c0 and pass here; the live
  re-sweep of the 30 sites changes only target, delta and orange.
- **Two more shapes a 31 December sweep of 30 fresh live sites read as an application shell when the
  page was a gate.**
  www.skyscanner.net answered every client with HTTP 307 to
  `/sttc/px/captcha-v2/index.html?url=…` — HUMAN's (formerly PerimeterX) hosted captcha, a 708-byte,
  1-word React shell served from S3 — and 0.4.15 printed `js-dependent`,
  *"the raw HTML is an application shell (1 words); repeat with --render"* and *"Only 1 words of text
  in the HTML: put the page's main copy in the server response, not behind a script."* on seven rows.
  The landing body carries no product marker; the redirect path does, so `edgeMitigation` now names
  `HUMAN challenge` from a `/px/captcha-v2/` redirect target when the page it lands on has under 50
  words, and the rows read `challenged`.
  www.europarl.europa.eu answered a plain browser request to `/` with HTTP 200 and a 59-byte
  `<meta http-equiv="refresh" content="0; url=/portal/en" />` stub while every crawler got HTTP 403
  from CloudFront; 0.4.15 audited the stub as the page — 0 words, *"The raw HTML has no readable text
  at all. Either the page is a JavaScript shell or it is not HTML."* and *"Only 0 words of text in the
  HTML: put the page's main copy in the server response, not behind a script."* — though a browser
  follows the refresh to the 1,176-word page. An instant (0-second) meta refresh carrying a URL is
  now followed in the same redirect chain for every client; a delayed refresh is not (Akamai Bot
  Manager's bm-verify gate sets 5 seconds and is named first). On europarl the baseline is the
  landing page (1,176 words) and the finding is the eight crawlers refused HTTP 403. 275 tests; the
  three new end-to-end tests fail on de46f7d and pass here.
- **An Imperva block page served with HTTP 200 is a refusal, not server-rendered content.** A
  31 December sweep of 30 fresh live sites found www.boehringer-ingelheim.com answering a plain
  browser request and all eight crawlers with HTTP 200 and a 1 kB Imperva (formerly Incapsula)
  incident page — an empty document whose iframe loads `/_Incapsula_Resource?…` and whose only
  text is "Request unsuccessful. Incapsula incident ID: …" (6 words). 0.4.15 printed `ok —
  server-rendered content, bot allowed` on all eight rows, *"Only 6 words of text in the raw
  HTML. Thin pages are hard for any crawler to make sense of."* and told the owner to put the
  page's main copy in the server response. The incident document is now named `Imperva block`
  from the resource path plus the incident text; when a plain request met the same block page
  the rows read `error` naming the edge and the finding says the edge refused a plain request
  too, and when only the crawler met it the row reads `ua-blocked`. The gate's words are no
  longer reported as a thin page or given copy advice. 269 tests; the four new regression tests
  fail on d9a926f and pass here.
- **A one-word Angular shell is not "server-rendered content", and the Googlebot row no
  longer contradicts itself.** A 30 December sweep of 30 fresh live sites found
  www.ryanair.com answering HTTP 200 at /de/de with 4,734 bytes of HTML whose only readable
  text is the `<title>` "Ryanair" (1 word), an empty `<hp-app-root>` custom element and
  module scripts; 0.4.15 printed `ok — server-rendered content, bot allowed` on all eight
  rows, because the shell marker only knew `<div id="root">` and friends. Custom-element
  roots (`<app-root>`, `<hp-app-root>`) now count as the app mount node, so ryanair's rows
  read `js-dependent`. And www.dw.com (robots.txt disallows seven crawlers, Googlebot is
  allowed and gets the 0-word shell) printed *"JavaScript-only content for Googlebot: …,
  because these crawlers do not run JavaScript"*, two lines above *"Googlebot is the
  exception: it renders JavaScript before indexing"*, and the fix line said
  *"Googlebot does not run JavaScript: server-render the page text"*; the warning and the
  fix line no longer claim Googlebot does not run JavaScript. 265 tests; the four new
  regression tests fail on ca5c0de and pass here.
- **robots.txt is read as a crawler when the browser request is challenged.** A 30 December
  sweep of 30 fresh live sites found www.amnesty.org answering the browser-named request to
  `/robots.txt` with Cloudflare's 403 challenge while curl and GPTBot read the real file — HTTP
  200, 1,906 bytes, `User-agent: PerplexityBot` / `Disallow: /`. 0.4.15 printed `PerplexityBot …
  ok — server-rendered content, bot allowed`, *"robots.txt at … could not be read (HTTP 403).
  Without a readable robots.txt there are no rules, so every crawler is allowed by default"* and
  *"All 8 crawler rows below got the page through it"*. When the browser-named request gets no
  usable robots file (a failed fetch, 4xx/5xx other than 404/410, a challenge page or HTML), the
  rules are now read again as plain `curl/8.5.0` and then as the crawlers, the first usable
  answer is used, and an INFO line says which client read them. On amnesty.org `PerplexityBot`
  now reads `robots-blocked` (reason: `robots.txt Disallow: / disallows /en/`), the no-rules
  warning is gone, and the edge error names the seven crawlers the gate let through; the same
  site answered the browser request for the page with that challenge too. www.decathlon.de
  answered the browser 403 for `/robots.txt` while the 2,183-byte file was readable and is read
  the same way (a manual curl returned 503 once that evening, so the fallback also tries the
  crawlers after curl). A robots.txt refused to every client (www.bauhaus.info,
  www.willhaben.at) still reports the file unreadable. 261 tests; the two new regression tests
  fail on 7fc960f and pass here.
- **A Fastly "Client Challenge" is a challenge, not server-rendered content — and refusal advice no
  longer names one status for every crawler.** A 30 December sweep of 30 fresh live sites found
  www.hornbach.de answering a plain browser request and GPTBot, ChatGPT-User and Googlebot with
  Fastly's 37-word page titled "Client Challenge" (script from `/_fs-ch-1T1wmsGaOgGaSxcX/`), while
  OAI-SearchBot, ClaudeBot, PerplexityBot, CCBot, meta-externalagent and a plain `curl` got the
  1,925-word shop page; 0.4.15 printed `ok — server-rendered content, bot allowed` on the three
  rows and *"Only 37 words of text in the HTML: put the page's main copy in the server response"*.
  The gate is now named `Fastly challenge` from its title plus its asset path (neither alone), the
  three rows read `challenged`, and the finding names the five crawlers the gate let through.
  www.theatlantic.com answered four crawlers HTTP 403 and meta-externalagent HTTP 402 while a plain
  request got 403; 0.4.15 printed *"5 crawlers were refused HTTP 403"* and is now grouped by
  status. 258 tests; the three new regression tests fail on 3d8f465 and pass here.
- **Three more report lines that were wrong on live sites (29 Dec sweep of 30 fresh sites).**
  www.dm.de serves a plain browser request a 7-word application shell and seven of eight crawlers a
  1,778-word server-rendered page; 0.4.15 printed *"Only 7 words of text in the raw HTML. Thin pages
  are hard for any crawler to make sense of."* and *"put the page's main copy in the server
  response"* beside seven `ok` rows that already had it (only meta-externalagent got the shell, and
  the js-dependent line names it). The thin-page note and fix are now dropped when any answered
  crawler received the page. www.adidas.de answered Googlebot HTTP 403, timed out six crawlers and
  dropped the HTTP/2 stream for meta-externalagent; 0.4.15 named all eight *"no answer within 15s"*.
  Failed rows are now grouped by what happened: each transport error names its own bots, rows that
  got an error answer get the status line. www.zara.com/de answers a browser-named request with
  Akamai Bot Manager's bm-verify interstitial (HTTP 200, 0 words) and all eight crawlers with
  Akamai's 403 denial; 0.4.15 called the gate *"either a JavaScript shell or it is not HTML"* and
  advised putting the copy in the server response. The interstitial is now named `Akamai Bot
  Manager challenge` (a `bm-verify=` token plus `/_sec/verify?provider=interstitial` or
  `triggerInterstitialChallenge()`) and its word count is treated as the gate. 255 tests; the five
  new regression tests fail on 904b757 and pass here.
- **A "Verifying Device" page is a challenge, not server-rendered content.** A 29 December sweep of
  30 live sites found www.thetimes.co.uk (redirecting to www.thetimes.com) answering every client
  with HTTP 200 and a 1,340-byte page titled "Verifying Device" whose script and stylesheet load
  from toadmash.net; the page's own text is 14 words. 0.4.15 printed `ok — server-rendered content,
  bot allowed` for GPTBot, OAI-SearchBot, ChatGPT-User and Googlebot and advised the owner to *"put
  the page's main copy in the server response"*. The gate is now named `ToadMash device check` from
  its title plus its script host (neither alone is enough), rows read `challenged`, and the finding
  says a plain request met the device check too rather than calling the 14 words a thin page.
- **A challenge or error answer is not called an application shell.** canva.com answered 0.4.15 with
  a 754 kB Cloudflare 403 challenge page and expedia.de with a 429; both are under 30 words and carry
  a bundle-sized inline script, so the report warned *"The raw HTML looks like an application shell
  (26 words of text plus an empty mount node). Add --render…"* on a response that is not a page. The
  shell heuristic now applies only to a 2xx page that is not a challenge. 250 tests; the four new
  regression tests fail on 6570c5c and pass here.
- **A browser-named request that meets a challenge while the crawlers get the page is no longer
  reported as a page that fails for browsers.** A 29 December sweep of 30 live sites found that
  vinted.de answers the request that names itself Chrome on macOS with Cloudflare's HTTP 403 gate
  (118 words of its own explanation — longer than the 50-word guard) while a plain curl and all
  eight crawlers receive the real 961-word page; its checkout copy also contains "Just a moment
  while we process your payment.", which the Cloudflare detector took for a challenge on its own.
  0.4.15 printed `ok — server-rendered content, bot allowed` on the eight rows beside *"A plain
  request met Cloudflare challenge too (HTTP 403, no page). Nothing below is a content verdict
  until a browser passes the challenge"* and the fix *"The page itself returned HTTP 403 to a
  normal browser."* A challenge answer that arrives with a 4xx status is the gate whatever its
  length, so a crawler that got the page reads *"HTTP 200 with 961 words for the crawler while a
  plain browser request met the Cloudflare challenge (118 words): the gate let this crawler
  through to the page"*; the baseline finding names the crawlers that were let through (allianz.de
  and tripadvisor.com the same morning: ClaudeBot, OAI-SearchBot and ChatGPT-User) instead of
  calling everything below unmeasured; the "page itself returned HTTP 403 to a normal browser" line
  is dropped when the plain answer was a challenge; and "Just a moment" is matched only as the
  challenge document's title, not as ordinary page copy. 245 tests; the four new regression tests
  fail on b0af706 and pass here.
- **A crawler that an Anubis policy lets through is no longer called a stripped page.** Anubis
  decides by user-agent rules, and some sites use them the other way round: gcc.gnu.org/bugzilla
  and gitlab.freedesktop.org answered a plain browser request with the proof-of-work page (HTTP 200,
  222 words of the gate's own explanation) while CCBot received the real page (101 and 62 words) and
  a plain curl got the same page. 0.4.15 compared the crawler with the gate's word count, called the
  real page `ua-generic` — *"the same stripped page goes to every client that is not a browser"*,
  *"against 222 to a browser"* — and told the owner to *"serve the page text in the HTML for all
  clients"*, copy the crawler already had. When the plain request met a challenge page, a crawler
  that was served a page is now `ok` with a reason that names both counts
  (*"HTTP 200 with 101 words for the crawler while a plain browser request met the Anubis challenge
  (222 words): the gate let this crawler through to the page"*), and the baseline finding says the
  rows show what the policy sent each crawler instead of calling everything below unmeasured.
  241 tests; the two new regression tests fail on b41c7ce and pass here.
- **An Anubis proof-of-work page is a challenge, not "server-rendered content".** Anubis
  (anubis.techaro.lol) is an open-source bot wall that answers `200` with a small HTML page carrying
  its challenge as JSON in `<script id="anubis_challenge">`; a browser solves the proof-of-work in
  JavaScript and a crawler never does. On 28 December 2026 a sweep of live sites found
  lore.kernel.org, git.kernel.org, bugzilla.kernel.org, src.fedoraproject.org and anubis.techaro.lol
  all answering 0.4.15 with that page, and the report printed `ok — server-rendered content, bot
  allowed` on every row and `No crawler-visible problem found on this URL.` — the gate's own
  explanation counted as the site's copy. The challenge script plus Anubis's version or asset marker
  is now named `Anubis challenge`; its rows read `challenged`; the report says the page sits behind
  an Anubis policy file rather than a CDN's IP verification, and the fix line points at Anubis's bot
  policy. Anubis's interstitial runs from 65 to 186 words, so that one product is recognised by its
  markup with a 300-word ceiling instead of the 50-word guard that identifies the other products'
  pages. 239 tests; the three new regression tests that assert the gate is recognised fail on
  4ff982c and pass here.
- **A crawler served a real page is no longer called js-dependent because the browser's request got
  an app shell.** A 27 December sweep of 27 live sites caught one shape the shell heuristic got
  wrong: www.instagram.com answers a plain browser request with a 1-word application shell and every
  one of the eight crawlers with a 122-word server-rendered login page. The report printed
  `js-dependent` on all eight rows — *"the raw HTML is an application shell (1 words)"* next to a
  word count of 122 — and warned that the crawlers *"get almost nothing"*. A crawler that received
  30 words or more while the plain request got the shell is now `ok`, with a reason naming both
  counts (*"HTTP 200 with 122 words for the crawler while a plain browser request gets an application
  shell (1 words)"*); the js-dependent warning quotes the word counts of the rows it names; and the
  thin-page note and advice are dropped for this shape, because the crawlers already receive a page
  in the server response. 235 tests; the three new regression tests fail on 0.4.15 and pass here.

## 0.4.15 — 2026-12-26

- **A refused plain request is no longer called a thin page.** When the edge refuses the page to a
  plain request as well (HTTP 403 from Akamai, or a site's own refusal), the report already said
  *"Nothing below is a content verdict until that is answered"* and then added *"Only 8 words of text
  in the raw HTML. Thin pages are hard for any crawler to make sense of."* — counting the refusal
  page's own words as the site's copy and sending the owner off to rewrite text no crawler ever got.
  The thin-page note and the "no readable text at all" warning now only appear when the plain request
  returned a page (2xx). Seen live on zeit.de (8 words) and bahn.de (17 words, Akamai denial) on
  22 December 2026.
- **A redirect without a target is not a page, and an AWS WAF challenge body is named.** A 25
  December sweep of 14 live sites caught three wrong lines left in the release: (1) www.faz.net
  answered a plain request with HTTP 302 and no Location header, its 586-byte script body was called
  *"no readable text"* and *"Only 0 words of text in the HTML: put the page's main copy in the server
  response"*, while every crawler was served the 5,043-word article — the page-level notes now
  require a 2xx answer, and a 3xx that survives redirect-following is reported as *"The plain request
  ended at HTTP 302 instead of a page"*; (2) www.booking.com answered a plain request and seven of
  eight crawlers with HTTP 202, an 8.8 kB script-only AWS WAF challenge page and **no**
  `x-amzn-waf-action` header, and each row said `ok — server-rendered content, bot allowed` —
  `AwsWafIntegration.` in the body is now recognised as `AWS WAF challenge`, and a script-only page
  served to browser and crawler alike no longer reads as server-rendered content; (3)
  www.kleinanzeigen.de cut every crawler's HTTP/2 stream mid-response while a plain request got the
  page, and the report ended with *"No crawler-visible problem found on this URL."* — rows that could
  not be measured now add a warning naming the error. 231 tests; the four new regression tests fail
  on the previous commit and pass here.

## 0.4.14 — 2026-12-19

- **A refused Googlebot request is no longer called a site blocking Google.** A CDN that verifies
  Googlebot checks the address against Google's published ranges and refuses a request that only
  claims the name; that is what most sites behind Cloudflare, Akamai, Azure Front Door or Sucuri
  answer to `botglass` from anywhere but Google. The tool reported that as `ua-blocked` and advised
  *"check WAF/CDN bot rules"*, which sends a site owner looking for a problem they do not have —
  and the report contradicts itself, because the AI crawlers were served in the same run. When
  Googlebot is the only name refused and the AI crawlers were served, both the warning and the fix
  line now say so and point at Search Console instead. Measured on 14 December: 6 of 80 homepages
  that serve a browser refuse a Googlebot-named request (ottobock.com, aholddelhaize.com,
  computacenter.com, nccgroup.com, persimmonhomes.com, veil.uk), and three German mid-caps refused
  Googlebot while serving all seven AI names. 226 tests.

## 0.4.13 — 2026-12-13

- **"The URL itself fails" now means what it says, and the three causes behind it are told apart.**
  Auditing 45 real sites: stackoverflow.com answers the crawler **402** (its "pay to crawl" code) and a
  plain request **403**, and 0.4.12 printed *"the URL itself fails"* — false, because a browser loads
  the page normally. Now a 404/410 on both sides says the page does not exist, a 5xx on both says the
  server failed, and any other 4xx on both says the edge refused both. 402 counts as a refusal, because
  sites use it deliberately to refuse crawlers.
- **Transport failures are named, not pasted.** ebay.de drops the HTTP/2 stream for crawlers, and the
  report carried *"Stream closed with error code NGHTTP2_INTERNAL_ERROR ERR_HTTP2_STREAM_ERROR"*. It
  now reads *"the connection was closed mid-response (HTTP/2 stream error)"*, and the fix line follows
  the measured cause instead of always saying *"fix reachability, TLS or the redirect chain"* — advice
  that sent people to inspect certificates when an edge had dropped the connection.
- Evidence: the same 45-site sweep before and after — raw error text in verdicts **8 → 0**, "the URL
  itself fails" **10 → 0**; 223 tests.

## 0.4.12 — 2026-12-10

- **A gated page is not a thin page.** A challenge page is three or four words by design, and the
  report added "Thin pages are hard for any crawler to make sense of" underneath the finding that
  says the page was gated — advice to rewrite copy no crawler ever received. The thin-page finding
  now skips a page that a challenge product answered (seen live on indeed.com, Cloudflare, 9 Dec).

## 0.4.11 — 2026-12-09

- **A challenge is its own verdict, and AWS WAF is recognised.** amazon.de answered GPTBot with
  **HTTP 202, an empty body and `x-amzn-waf-action: challenge`**, while a plain `curl` request to the
  same URL got **2.7 MB**; 0.4.10 printed `ok — server-rendered content, bot allowed` for that row,
  because an empty page compares equal to an empty baseline and none of the comparison rules had
  anything to compare. It also could not name AWS WAF at all: the product writes nothing in the body,
  only a header, and the header list did not carry it. Both are fixed:
  - `AWS WAF challenge` and `AWS WAF captcha` are recognised from `x-amzn-waf-action`, and every
    challenge product (Cloudflare, Vercel, DataDome, HUMAN, AWS WAF) now has one rule: a response
    carrying a challenge signature whose text is under 50 words is **`challenged`**, a new verdict
    that says the edge served the gate rather than the content. A `200` Cloudflare interstitial that
    used to read `cloaked` — as if the site were serving a different article on purpose — is
    `challenged` too, because the difference is a gate, not a per-crawler choice.
  - A 2xx with **zero bytes** is `error` ("the server sent nothing to this client"), not `ok`, even
    when no product signed it.
- **A challenge is sampled twice, because it clears by itself.** Measured on amazon.de the same
  minute: 4 of 10 identical GPTBot requests received the 2.7 MB page, 4 a 2 KB gate, 2 the empty 202.
  When the first request meets a gate, the audit asks once more (0.8 s later); if the second answer
  is a page, that page becomes the baseline and a finding says the site answers the same client
  differently — "one check is a sample, not its rule" — instead of reporting whichever answer came
  first as the site's policy.
- **Advice follows the verdict**: `challenged` rows get one line about the edge (allow the crawlers
  you want with a verified-bot rule, or serve the page before the challenge applies), and a gated
  page no longer produces "put the page's main copy in the server response" — that sentence measured
  the gate's word count, not the article's.
- **Verified:** fixtures for the AWS WAF shape, an unsigned empty body, and a challenge that clears on
  the retry; the Cloudflare 403 and 200 challenge tests now expect `challenged`. 216 tests, 214 pass,
  2 Playwright-gated. Re-audited the same 16 live sites before and after: 15 pages unchanged, one row
  moved (nytimes.com Googlebot, an edge refusal with a challenge signature, `error` → `challenged`),
  and amazon.de's Googlebot row no longer says `ok` over a body that was never served.

## 0.4.10 — 2026-12-09

- **The two surfaces an agent reads now name every verdict.** 0.4.9 added `ua-generic`, and both
  agent-facing descriptions still listed the old six: the skill file (`skills/botglass/SKILL.md`,
  installed with `npx skills add yardworkdev/botglass`) and the MCP server's `initialize`
  instructions, which are the only words a client reads before calling a tool. An agent that
  received `ua-generic` was told to hunt a per-crawler WAF rule that does not exist, and `cloaked`
  was described as any crawler/browser difference instead of one made per crawler. Both now carry
  all seven verdicts, the note that every audit also fetches as `curl/8.5.0`, and the sentence that
  separates the two look-alike verdicts. No behaviour changed: the code reporting verdicts is
  identical to 0.4.9.
- **Two tests hold it.** `test/skill.test.ts` fails when a verdict in `VERDICTS` has no row in
  SKILL.md (proved by deleting the `ua-generic` row: the suite fails with "add a row for every
  verdict") and `test/mcp.test.ts::initialize` fails when the instructions omit one. 213 tests
  (211 pass, 2 Playwright-gated).

## 0.4.9 — 2026-12-08

- **A page stripped for every bot is no longer reported as cloaking aimed at one crawler.** bing.com
  measured today: seven crawler identities receive **35 words**, and `curl`, `python-requests` and
  `wget` receive **byte-identical text** (similarity 1.000), while a Chrome user agent gets 77. 0.4.8
  printed `cloaked — text only 37% similar to the browser version` for seven of them, which tells a
  site owner that bing targets AI crawlers; it does not, it strips the page for anything that is not
  a browser. Every audit now also fetches the URL as `curl/8.5.0`, a client no bot rule names. When
  the crawler receives the control's page (same text, or word counts within a handful of words), the
  verdict is the new **`ua-generic`**, the reason names both word counts, the finding says the rule
  is about clients rather than crawlers, and the advice is to serve the text to all clients instead
  of chasing a WAF rule that does not exist.
- **google.com moves for the same reason**, and it was the 0.4.7 headline: GPTBot and ClaudeBot get
  21 words, `curl` gets 24, a Chrome user agent gets 402 — three different stubs, so 0.4.7's
  `cloaked (21 vs 392)` named the right symptom with the wrong cause. It now reads `ua-generic`.
- The distinction is pinned by fixtures in both directions: a page stripped for every non-browser
  client (including one crawler that gets two words more, as bing.com does) is `ua-generic` for all
  eight; a page stripped for GPTBot alone, while `curl` gets the article, stays `cloaked`; and a
  live check keeps `wikipedia.org` → ClaudeBot **403 vs 200 for curl** as `ua-blocked`, because there
  the refusal really is aimed at the crawler. 212 tests, 210 pass, 2 skipped (Playwright-gated).
- Cost: one extra request per page, made after the baseline and before the crawlers.

## 0.4.8 — 2026-12-08

- **A refusal is not an outage, whatever code the site picked.** Refusals were recognised only from
  five standard statuses (401/403/406/429/451); every other 4xx became `error HTTP 471` with advice
  about the *page*, which is an outage label on a block and leaves the reader nothing to do. Two
  sites in the 6 Dec evidence set do exactly this: **spiegel.de answers 471 to GPTBot**, x.com
  answered **402**. Now any 4xx the crawler alone receives, while a plain request to the same URL
  gets 2xx, is `ua-blocked`, and the reason says when the code is the site's own rather than a
  standard one. A 5xx, and a 404 for both sides, stay `error`.
- **The report says what it measured.** The baseline is a plain HTTP request with a browser
  user-agent, no JavaScript and no cookies, so "a plain browser got the same" claimed a browser we
  never ran; it now reads "a plain request (no JavaScript) got the same". The same correction in
  four places: the both-refused reason, the edge finding, the "URL itself fails" advice and the
  URL-level advice.
- The `ua-blocked` finding names the status codes it actually saw instead of a fixed list
  `(403/406/429)`, which had already dropped 401 and 451.
- Re-audited ten major sites after the change: totals unchanged (4 ok · 48 robots-blocked ·
  16 ua-blocked · 12 error). Both live examples announce themselves in robots.txt, which decides a
  row before the status is read (spiegel.de disallows six crawlers, x.com seven), so no live verdict
  moves today; a raw fetch confirms the responses (spiegel.de — GPTBot 471, plain 200; x.com —
  GPTBot 402, plain 200), and a fixture that serves 471 to crawlers and 200 to everyone else pins
  the rule. 210 tests, 208 pass, 2 skipped (Playwright-gated).

## 0.4.7 — 2026-12-07

- **A silent bot wall is no longer reported as `ok`.** On 7 Dec, `botglass 0.4.6 https://google.com/`
  printed `ok — server-rendered content, bot allowed` while GPTBot received HTTP 200 with 21 words
  (a consent/legal stub) and a plain browser received 386. The old cloaking rule only looked at
  responses of 30 words or more on the crawler side, and a wall is usually shorter than that. The
  rule now also fires on a measured shape: a browser page of at least 100 words while the crawler
  gets less than a fifth of them. Thin pages served to both sides (60 vs 20 words) stay `ok`, and a
  crawler that receives *more* text is untouched.
- The same rule catches a WAF that answers with HTTP 200 and a challenge page instead of 403: the
  test fixture serves a Cloudflare interstitial that way, and 0.4.7 reports `cloaked` with the word
  counts and `(Cloudflare challenge)` in the reason, where 0.4.6 said `ok`.
- Re-audited 34 sites as GPTBot after the change: one verdict changed, google.com from `ok` to
  `cloaked`; the other fetched pages were unchanged. Two finding lines also said "GPTBot receive"
  and "GPTBot are refused" for a single crawler; they now agree in number. 206 tests, 204 pass,
  2 skipped (Playwright-gated).

## 0.4.6 — 2026-12-06

- **The report names the product that blocked you, and stops calling a challenge a rate limit.**
  `edgeMitigation` knew Cloudflare and DataDome; it now also recognises Vercel
  (`x-vercel-mitigated`, observed live on yardwork.dev), Akamai's own denial page (only with
  `Server: Akamai*` *and* its stock "Access Denied" body — a branded 403 behind Akamai is still
  unnamed, because the rule may be the site's), DataDome's captcha host in the body, and HUMAN's
  captcha shell (seen live on bloomberg.com). A refusal that named a product used to say "check
  rate limits at your edge" when the status was 429, which contradicted the name in the same
  sentence; it now says "check the edge's bot rules".
- Measured before the change, 6 Dec: of 60 major sites fetched as GPTBot by hand, **23 refused
  the crawler outright**; among those, Akamai answered 5 (airbnb, zalando, idealo, salesforce,
  sap), Cloudflare 5, DataDome 3 (forbes, paypal, reuters) and HUMAN 1 (bloomberg). Not a random
  sample — the list was chosen by hand — but the four products are the ones a site owner will
  meet, and now three of the four are named. Live checks after the change: yardwork.dev →
  "refused HTTP 429 by Vercel challenge", bloomberg.com → "by HUMAN challenge", airbnb.com →
  "refused with HTTP 403 by Akamai denial". 204 tests, 202 pass, 2 skipped.

- **Installable as an agent skill, and as a plugin.** `skills/botglass/SKILL.md` carries the
  job rather than the command: how to run the check, what each verdict means, how the second
  run proves a fix, and what the tool cannot see (User-Agent is a claim, robots.txt is parsed
  not obeyed, one fetch is a snapshot). `npx skills add yardworkdev/botglass` installs it with
  no account; `.claude-plugin/marketplace.json` and `.claude-plugin/plugin.json` make the same
  repository a Claude Code plugin marketplace, so `/plugin install botglass --marketplace
  yardworkdev/botglass` works in one step.
- `test/skill.test.ts` holds the three files to the tool: the skill's frontmatter, the plugin
  version, and every install pin in the README, the site, `server.json` and the skill must name
  the released version. A release that forgets one now fails the suite instead of shipping a
  skill that points at an older tarball.

## 0.4.5 — 2026-12-03

Found by running the 0.4.4 tarball from an empty prefix against 50 hostile but
plausible inputs (a stalled server, a bad certificate, a 500 on robots.txt, a
paste of `file:///etc/passwd`, a corrupt baseline file). Every line below is a
case where the report said something untrue or unactionable.

- **The report now names why a fetch failed.** `fetch` throws one error whose
  message is always "fetch failed"; the reason is in its `cause`. DNS failure,
  connection refused, an expired or self-signed certificate, a timeout and a
  body that ended early each get their own sentence. Before this, a self-signed
  staging site and a typo in a hostname produced the same text: `fetch failed:
  fetch failed`.
- **A page that never arrived no longer gets content advice.** With the body
  cut off mid-response the report said "Only 0 words of text in the HTML: put
  the page's main copy in the server response, not behind a script" — advice
  about a page nobody had read. Word-count advice now requires a completed
  fetch.
- **An unreadable robots.txt is reported as what crawlers treat it as.** A
  5xx or 429 on `/robots.txt` used to print "bot allowed" for all eight bots
  with no note; RFC 9309 says a crawler that cannot read the file must treat
  the site as disallowed until it can. A robots.txt served as HTML (an SPA
  fallback) is named too. A 404 stays quiet, because that is a normal site.
- **Bad input is one sentence, not a stack trace.** An empty argument, a line
  of junk in a `--urls` file (named with its line number) and a non-http scheme
  are usage errors with a plain message. `file:///etc/passwd` used to be
  rewritten into `https://file///etc/passwd` and audited.
- **A corrupt baseline is refused instead of overwritten.** Silently replacing
  it made the next diff report "no changes", which reads as "the fix changed
  nothing". The file is now left untouched; `--update-baseline` is the explicit
  way to replace one.
- `--timeout` says what it always meant: per request, one request per crawler,
  so a site that stops answering costs up to 8x the value.

## 0.4.4 — never published; every change below ships in 0.4.5

- **A refusal at the edge is no longer reported as a broken site.** When a crawler and a
  plain browser both receive HTTP 401/403/429/451, the verdict reason now says the edge
  refused both, and the fix line points at bot management, rate limits or authentication
  at the edge. Before this, `botglass https://medium.com` told people to "fix reachability,
  TLS or the redirect chain" for a site whose only problem is a Cloudflare challenge;
  wsj.com (401 to everyone) and bloomberg.com were misdiagnosed the same way.
- The report records the `Server` header and a `mitigation` field naming the bot-management
  product, and only from that product's own signature (`cf-mitigated`, `__cf_chl`,
  DataDome headers or interstitial). A refusal from an unknown server names no product.
- A 4xx/5xx the crawler got while a browser loaded the page is now described as an error
  specific to those crawlers, and a genuinely unreachable URL keeps the old advice.
- Fix lines for several crawlers collapse to a count so the instruction survives the
  150-character budget the terminal prints them in; the per-bot list stays in the JSON.
- `server` and `mitigation` are additive fields in `BotResult`: the JSON schema version is
  unchanged, and old baselines and reports still read.

- `--render` works from the installs the README documents. Playwright is now looked for in
  the directory botglass runs in (then `INIT_CWD`) before the module's own dependency tree,
  so the `npx -y github:…` form and a global install find the Playwright installed in your
  project instead of reporting it missing. Measured proof: the same command that answered
  "Playwright is not installed" now prints the rendered word count.
- A Playwright install without its browser now says `npx playwright install chromium` instead
  of a raw `browserType.launch` error.
- A render that fails no longer turns an application shell into a measured `ok`: the shell
  heuristic applies whenever no render succeeded, so a 3-word app shell stays `js-dependent`
  with `confidence: "heuristic"` rather than claiming server-rendered content.
- Docs: the sample output header says 0.4.3 (it still said 0.3.0), the `--render` section
  says where Playwright is looked up, and the 0.4.3 entry below is corrected — the npm
  registry has no botglass package, so installs use the release asset.
- The compact JSON (`--compact --json`) now says whether the browser render ran: `render` is
  `{ok, error}` when `--render` was used and `null` when it was not, so an agent reading the
  file can tell a skipped render from a page that needed none. Before, `renderedWords` was
  `null` in both cases and the reason existed only in the terminal output. One test.

- **`--image <file>` writes the result as a 1200×630 PNG card**, for a post, an issue or a
  chat, with `--theme light|dark`. The card carries the count, the verdict per crawler, the
  URL, the fetch time and the caveat that bounds the number: every request carried the
  crawler's user agent, not its IP range. It prints "browser render not measured" rather than
  filling the gap when `--render` was not used, and it says so when the page answered an
  error instead of showing a table that looks like a result.
- The card is built from `cardHtml`, a pure function, so the layout is testable without a
  browser. `test/card-layout.test.ts` measures the rendered height in Chromium across both
  themes and three verdict shapes and fails if anything — the caveat included — falls
  outside the 630px frame. It skips, with a reason, where no browser is installed.
- Card copy says "Eight crawlers", not "Eight AI crawlers": Googlebot and CCBot are in every
  run and are not AI crawlers.
- `--image` finds Playwright where the user installed it, not only next to botglass itself.
  A global install or an `npx` cache run inside a project that has Playwright used to answer
  "A card needs Playwright to render the image" even when Playwright was right there; the
  card now looks in the working directory, then in the directory npm was invoked from
  (`INIT_CWD`), then in botglass's own tree. Verified by installing the packed tarball into a
  clean prefix and writing a real 2400×1260 card from a separate project.
- `npm run build` now clears `dist/` first. Stale compiled tests from another branch were
  being picked up by `npm test` and failing the suite of the branch you were actually on.

## 0.4.3 — 2026-11-21

- First npm publication, so the documented command is `npx botglass` instead of a
  GitHub install spec. README install lines, the agent/MCP handoff and the CI gate
  snippet now use the package name; the clone instructions stay for contributors.
  **Corrected 28 Nov 2026: the registry never received the package (`npm view botglass`
  is a 404), so the documented installs use the v0.4.3 release asset.**
- `prepublishOnly` runs the test suite, so a package cannot be published from a
  source tree that does not build and pass.
- No behaviour or verdict changes: 0.4.2 output and scope claims are unchanged.

## 0.4.2 — 2026-11-05

- Separate crawl permission from usage preferences: allowing retrieval while declining
  training is valid, not a contradiction. Removed advice that implied otherwise.
- Correct robots.txt usage path resolution against the IETF attachment draft's examples;
  prefer matching Content-Usage paths rather than inheriting Allow/Disallow scope.
- Scope the index to robots.txt only; HTTP Content-Usage headers were not measured.
  Remove the overall-adoption headline and unsupported explanations for failed responses.
- Preserve the original November JSON measurements unchanged and label the re-rendered
  page as historical parser output, not a retrospective corrected measurement.

## 0.4.1 — 2026-11-04

- `Content-Usage` categories outside the draft vocabulary (`train-ai`, `ai-use`, `search`) are
  now reported instead of being silently ignored — launchpad.net writes `ai=n`, which looked
  exactly like no declaration at all.
- AI Access Index: `scripts/ai-access-index.mjs` measures any `rank,domain` list and writes a
  published page plus JSON. November 2026 edition at `/ai-access-index/`.
- `--render` re-renders a saved dataset without re-measuring it.

## 0.4.0 — 2026-11-04

- Reads `Content-Usage` in robots.txt, the shared AI usage preference Anthropic, OpenAI,
  Google and Microsoft backed in November 2026 (IETF `aipref` draft). The report shows what
  the page declares (`train-ai=n`, `training not allowed`) and which group declared it.
- Flags the two contradictions that matter: declaring training allowed while robots.txt
  blocks the crawlers, and declaring `train-ai=n` while still letting every crawler fetch
  the page. Unreadable values are reported, never guessed.
- `trainAi` in the compact report, so an agent sees the declared preference in one field.
- Content-Usage lines no longer get discarded with unknown robots.txt fields.
- 118 tests.

## 0.3.0 — 2026-11-04

- `botglass mcp`: a stdio MCP server, so agents call botglass as a tool instead of
  shelling out. Tools: `audit_url` and `audit_sitemap`, both returning the compact verdicts
  and fixes. Hand-rolled JSON-RPC, still zero dependencies; protocol frames are the only
  thing written to stdout.
- The MCP server is tested by a client that spawns the real binary and speaks JSON-RPC at it:
  initialize, tools/list, both tools, unknown tool, unknown method, missing arguments.
- 103 tests.

## 0.2.0 — 2026-11-04

- Every page ends in a `FIX` list: one instruction per cause, not per bot, so eight
  crawlers failing the same way produce one line ("GPTBot and ClaudeBot do not run
  JavaScript: server-render the page text").
- `--compact`: agent-sized output. One line per page plus its first fix, and a JSON
  projection (`--compact --json`) with the page text dropped — 23 KB became ~2 KB.
- `--baseline <file>` / `--update-baseline`: run once to diagnose, run again to prove the
  fix. The report gains a "Changes since …" section: verdict flips, word-count moves, HTTP
  changes, pages added or missing.
- `schemaVersion` in both the full and the compact JSON.
- The compact view shows rendered words from the same counter as the report (82 vs 80 is
  gone).
- 95 tests, including a real baseline round-trip and the CLI's compact output as a child
  process.

## 0.1.1 — 2026-11-03

- Several URLs on one command line are all audited instead of the extras being dropped.
- The `js-dependent` line and the page header quote the same word counts (the header used a
  second tokenizer, so it could say 82 rendered next to a note about 80).
- `--max-js-only` now measures the share of rendered words missing from the raw HTML, the
  same number the report prints, instead of a sentence-overlap score that said 56% while the
  report said 96%.
- A bot that gets an empty 200 while a browser gets text is now `cloaked` instead of `ok`.
- The Googlebot row says that Googlebot also renders JavaScript, so it is not mistaken for
  proof that Google cannot see the page.
- The crawler column widens for `meta-externalagent`; it no longer runs into the status column.
- 70 tests.

## 0.1.0 — 2026-11-03

First release.

- `botglass <url>`: fetch one URL as eight crawler identities plus a browser baseline.
- Verdicts per bot: `ok`, `js-dependent`, `cloaked`, `robots-blocked`, `ua-blocked`, `error`.
- robots.txt parsing with RFC 9309 matching (longest path, `Allow` wins ties, `*` groups).
- Cloaking detection by 5-word-shingle Jaccard similarity against a plain-browser fetch.
- Optional `--render` (Playwright) to measure JavaScript-only content, with missing-sentence
  samples; a labelled shell heuristic when Playwright is absent.
- Batch mode: `--sitemap`, `--urls`, `--max-pages`.
- Reports: terminal table, `--json`, standalone `--html`.
- CI gates: `--fail-on`, `--max-js-only`, exit codes 0/1/2.
- 65 tests including a local fixture server and the real CLI as a child process.
