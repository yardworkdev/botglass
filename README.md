# botglass

See your site exactly as AI crawlers see it.

<a href="https://yardworkdev.github.io/botglass/demo.html"><img src="docs/card-excalidraw.png" width="760" alt="botglass card from a real run on excalidraw.com: eight crawlers each got HTTP 200 and three words of text, verdict js-dependent"></a>

*Card from a real run, 11 December 2026: eight crawlers, HTTP 200 for all of them, three words each — [the full report](https://yardworkdev.github.io/botglass/demo.html).*

AI crawlers fetch your HTML and never run JavaScript. A React, Next.js or Vue page can
look finished to you and near-empty to GPTBot, ClaudeBot and PerplexityBot. `botglass`
fetches the same URL as a normal browser and as eight crawlers, compares the text each
one actually receives, checks robots.txt per bot, and prints one verdict per crawler.

No account, no API key, no dashboard, no telemetry. One command, plain HTTP.

It also reads **`Content-Usage`** training preferences in robots.txt, separately from
crawl permission. HTTP response-header preferences are not measured; see the scope below.

## Install

One command, no account and no registry: install the built package from this repository's
v0.4.15 release. Node 20+ is the only requirement.

```bash
npm install -g https://github.com/yardworkdev/botglass/releases/download/v0.4.15/botglass-0.4.15.tgz
botglass https://example.com
```

Or run it without installing anything (Git and Node 20+, because npm fetches the source and
compiles TypeScript):

```bash
npx -y github:yardworkdev/botglass#v0.4.15 https://example.com
```

Both run the same v0.4.15 code. The npm registry does not carry the package yet, so plain
`npm install -g botglass` and `npx botglass` fail today; this page switches to them once it does.
The examples below use the `npx` form, which needs no install.

**MCP clients that support MCP Bundles:** the same server also ships as `botglass-0.4.15.mcpb`
([release asset](https://github.com/yardworkdev/botglass/releases/download/v0.4.15/botglass-0.4.15.mcpb))
and is listed in the official MCP registry as `io.github.rudibrdev/botglass`
([search](https://registry.modelcontextprotocol.io/?q=botglass)). It bundles the compiled
server, so there is no npm or TypeScript step — only Node 20+ at runtime.

## Hand it to your agent

Two ways. As a shell command your agent runs:

```text
Check whether AI crawlers can read our site. Run:

  npx -y github:yardworkdev/botglass#v0.4.15 <URL> --render --compact

Summarise the verdicts in two sentences and list the fixes it gives.
After we deploy a fix, run the same command again with --baseline .botglass.json
and tell me exactly what changed since the previous run.
```

Or as an MCP server, so the agent calls it as a tool. Add this to your MCP config
(Claude Code: `claude mcp add botglass -- npx -y github:yardworkdev/botglass#v0.4.15 mcp`;
Cursor and others: the same command in `.cursor/mcp.json` / `mcp.json`):

```json
{
  "mcpServers": {
    "botglass": {
      "command": "npx",
      "args": ["-y", "github:yardworkdev/botglass#v0.4.15", "mcp"]
    }
  }
}
```

It exposes two tools: `audit_url` (one page) and `audit_sitemap` (up to 50 pages), both
returning the compact verdicts and fixes. Stdio only; nothing listens on a port.

[![yardworkdev/botglass MCP server](https://glama.ai/mcp/servers/yardworkdev/botglass/badges/score.svg)](https://glama.ai/mcp/servers/yardworkdev/botglass)
— the [Glama listing](https://glama.ai/mcp/servers/yardworkdev/botglass) shows both tools and
their quality score.

`--compact` keeps the answer small enough to read in context; `--baseline` turns the
second run into proof that the fix worked.

Or as a skill, so the agent carries the instructions instead of you pasting them:

```bash
npx skills add yardworkdev/botglass
```

Claude Code can install it as a plugin in one step:

```text
/plugin install botglass --marketplace yardworkdev/botglass
```

The skill is [`skills/botglass/SKILL.md`](skills/botglass/SKILL.md): how to run the check,
what each verdict means, and what the tool cannot see. The same repository is a plugin
marketplace (`.claude-plugin/marketplace.json`), so `claude plugin marketplace add
yardworkdev/botglass` also works. No account, no registry, no review.

## Quick start

```bash
npx -y github:yardworkdev/botglass#v0.4.15 https://example.com
```

Requires Node 20 or newer, plus Git for this install form. For a reusable command without
the npx wrapper, keep a clone:

```bash
git clone https://github.com/yardworkdev/botglass
cd botglass
npm install
npm test          # builds, then runs the whole suite
node dist/src/cli.js https://example.com
```

Wherever the rest of this page says `botglass`, read
`npx -y github:yardworkdev/botglass#v0.4.15` (or `node dist/src/cli.js` in a clone) until the
npm package exists.

## What it prints

Real output, from `botglass https://excalidraw.com https://nextjs.org --render` (the
nextjs.org rows are trimmed):

```
botglass 0.4.15  2 page(s), 8 bots, render on

https://excalidraw.com/
  HTTP 200, 3 words in raw HTML, 80 words rendered
  bot                status  words  verdict         note
  GPTBot             200     3      js-dependent    raw HTML carries 3 of the 80 words a browser renders (96% missing)
  OAI-SearchBot      200     3      js-dependent    raw HTML carries 3 of the 80 words a browser renders (96% missing)
  ChatGPT-User       200     3      js-dependent    raw HTML carries 3 of the 80 words a browser renders (96% missing)
  ClaudeBot          200     3      js-dependent    raw HTML carries 3 of the 80 words a browser renders (96% missing)
  PerplexityBot      200     3      js-dependent    raw HTML carries 3 of the 80 words a browser renders (96% missing)
  CCBot              200     3      js-dependent    raw HTML carries 3 of the 80 words a browser renders (96% missing)
  Googlebot          200     3      js-dependent    raw HTML carries 3 of the 80 words a browser renders (96% missing)
  meta-externalagent 200     3      js-dependent    raw HTML carries 3 of the 80 words a browser renders (96% missing)

https://nextjs.org/
  HTTP 200, 653 words in raw HTML, 619 words rendered
  GPTBot             200     653    ok              server-rendered content, bot allowed
  ClaudeBot          200     653    ok              server-rendered content, bot allowed
  ...
```

The exit code stays 0 until you ask for a gate with `--fail-on` or `--max-js-only`.

## Verdicts

| verdict | meaning | how it is decided |
| --- | --- | --- |
| `ok` | the crawler gets the page | 2xx, robots allows it, text matches a browser |
| `js-dependent` | content arrives only after JavaScript | measured with `--render` (raw text under half of the rendered text, rendered page at least 50 words), otherwise a labelled heuristic (near-empty body plus an app mount node: `<div id="root">` and friends, a custom element ending in `-root` such as `<app-root>` or `<idp-root>`, an empty `<main>`, SvelteKit's `<div style="display: contents">` holding only its bootstrap script, or a page under 30 words whose HTML document is over 50 kB) |
| `ua-generic` | the page is stripped for every client that is not a browser, so this crawler is not being singled out | a plain `curl` request receives the same short page (same text, or word counts within a few words of each other) while a browser gets materially more — the rule in front of the site is about clients, not about this crawler |
| `cloaked` | the crawler gets different or far less text than a browser, and not because it is a bot | 5-word-shingle Jaccard similarity below 0.5 with at least 30 words on both sides, or a browser page of 100+ words while the crawler gets under a fifth — and the short page is *not* the one a plain `curl` request gets |
| `challenged` | the edge answered a challenge page, not the content | a recognised challenge product signed the response and the text inside it is the interstitial itself — under 50 words for a CDN or WAF (AWS WAF answers `202` with `x-amzn-waf-action: challenge`, or `202` whose script-only body calls `AwsWafIntegration`; Cloudflare, Vercel, DataDome, HUMAN from its `px-captcha` element or its denial title next to the sensor script), ToadMash's device check (`<title>Verifying Device</title>` plus a script from `toadmash.net`, 14 words), Fastly's client challenge (`<title>Client Challenge</title>` plus an asset path under `/_fs-ch-<id>/`, 37 words), a redirect to HUMAN's hosted captcha (`/px/captcha-v2/…`, a 1-word shell), Akamai Bot Manager's bm-verify interstitial (a `bm-verify=` token plus `/_sec/verify?provider=interstitial` or `triggerInterstitialChallenge()`, 0 words), or Anubis's own proof-of-work page (`<script id="anubis_challenge">`, 65–186 words), or Alibaba's anti-bot punish page (`/_____tmd_____/punish` with `x5secdata=` in a 200 script-only body, 0 words) — the request never reached the origin, and answering a challenge is something no crawler does |
| `robots-blocked` | robots.txt forbids this crawler here | RFC 9309 matching: longest path wins, `Allow` wins ties, `*` groups respected |
| `ua-blocked` | the server refuses the crawler | any 4xx for the bot while a plain request gets 2xx — the standard refusal codes (401/403/406/429/451) on their own, and any other 4xx (spiegel.de's 471, x.com's 402) when only the crawler gets it — or a block page served with HTTP 200 to the bot while a plain request gets the page (Imperva's incident page, Akamai's bare `Reference #18.…` line) |
| `error` | nothing useful to say about the content | no answer at all, a 5xx, or the same failure for a plain request too — including an edge that refuses both, named when its signature is recognised, and a block page such as Imperva's, Akamai's reference error or Cloudflare's "Sorry, you have been blocked" page |

Every verdict carries the numbers that produced it, and the JSON and HTML reports keep
`confidence: "measured"` or `"heuristic"` so a heuristic is never mistaken for a fact.

## AI usage preferences (`Content-Usage`)

robots.txt used to answer one question: may this crawler fetch this page? The `Content-Usage`
signal in the IETF `aipref` draft answers a second one: may this content be used for training?
Anthropic, OpenAI, Google and Microsoft committed to it in November 2026.

```txt
User-agent: *
Allow: /
Content-Usage: train-ai=n, search=y
```

Crawl permission and usage preferences answer different questions. Allowing retrieval
while declining training is valid; botglass does not recommend blocking search or other
retrieval just because `train-ai=n` is declared.

botglass reads **robots.txt only**. It does not inspect HTTP `Content-Usage` response
headers, which are another attachment mechanism defined by the draft. A missing robots.txt
preference therefore does not establish that the page has no preference.

The audit and index resolve usage for the **generic baseline crawler**, not separately for
every bot. Bot-specific Content-Usage groups may therefore differ from the displayed value.
The resolver follows the attachment draft's worked path examples and separates crawl
permission from usage. Explicit preference tokens in the current vocabulary are `y` and `n`;
other values mean unknown, not “contact the owner”. `--compact` carries the resolved
robots.txt training preference as `trainAi`. This is a draft-specific implementation, not
a claim of complete Structured Fields conformance or provider compliance.

## Crawlers it imitates

GPTBot, OAI-SearchBot, ChatGPT-User, ClaudeBot, PerplexityBot, CCBot, Googlebot,
meta-externalagent — plus a plain Chrome baseline. `--list-bots` prints the set.
User-Agent strings come from each vendor's public documentation and the `docs` URL is in
`src/bots.ts`.

## Options

```bash
botglass <url> [options]
botglass <url> <url> [options]   # several URLs in one run

--sitemap <url|file>   Audit every URL in a sitemap (index files are followed)
--urls <file>          Audit a newline-separated URL list (# comments allowed)
--max-pages <n>        Cap the number of pages audited (default 10)
--bots <a,b>           Only these crawlers (default: all)
--render               Also render with JavaScript (needs Playwright)
--samples              Print the first missing sentences for js-dependent pages
--json <file>          Write the full report as JSON
--html <file>          Write a standalone HTML report
--image <file>         Write the result as a 1200x630 PNG card (needs Playwright;
                       one page per card)
--theme <light|dark>   Card colours (default: light)
--compact              Agent-sized output: verdicts and fixes, no page text
--baseline <file>      Compare against a saved baseline and list what changed
--update-baseline      Overwrite the baseline file with this run
--fail-on <verdicts>   Comma-separated verdicts that should exit 1
--max-js-only <0..1>   Fail when more than this share of rendered text is JS-only
--timeout <ms>         Per-request timeout (default 15000). The crawlers are
                       fetched one at a time, so a site that stops answering
                       costs up to 8x this; --concurrency parallelises pages
--delay <ms>           Delay between requests to the same host (default 400)
--concurrency <n>      Pages audited in parallel (default 1)
--no-robots            Skip robots.txt
--no-color             Plain output even on a TTY
--quiet                Write no terminal report
--list-bots            Print the crawler identities and exit
```

## A card you can post

```bash
botglass https://example.com --render --image card.png
```

One page's result as a 1200×630 PNG: the count, the verdict per crawler, the URL, the time,
and the sentence that keeps it honest — every request carried the crawler's user agent, not
its IP range, so the number is what the site returns to a request claiming to be that bot.
No logo, no links, no tracking pixel; the file works pasted into a post, an issue or a chat.

It prints only what the run measured. Without `--render` the card says *browser render not
measured* rather than filling the gap, and a page that answered an error says so instead of
showing an empty table. One card per run: with several pages, audit them one at a time or
pass `--max-pages 1`.

## Batch mode

```bash
botglass --sitemap https://example.com/sitemap.xml --max-pages 50 --html report.html
botglass --urls pages.txt --bots GPTBot,ClaudeBot --json report.json
```

Requests go out one page at a time by default with a 400 ms gap, so a run does not look
like an attack. Raise `--concurrency` only when you own the site.

## Rendering once, measuring properly

`--render` uses Playwright to load the page in Chromium and compare the rendered text with
the raw HTML. It is not installed by default:

```bash
npm install --save-dev playwright
npx playwright install chromium
botglass https://example.com --render --samples
```

Run it from the project where you installed Playwright: `botglass` looks there first, so
this works with the global install and with the `npx` form above, not just from a clone.
If Playwright is installed but its browser is not, the tool names the command that fixes
it instead of failing quietly.

Without Playwright the tool still runs; `js-dependent` then comes from the shell heuristic
and says `confidence: "heuristic"`.

## CI

```yaml
- name: Crawler visibility gate
  run: npx -y github:yardworkdev/botglass#v0.4.15 https://example.com --fail-on ua-blocked,error,cloaked
```

Exit codes: `0` pass, `1` gate failed, `2` usage or runtime error. `--json` writes a
report you can archive; `--html` writes one a human can read without the tool.

## Proving a fix

The first run tells you what is wrong. The second run proves it changed.

```bash
botglass https://example.com --render --baseline .botglass.json   # writes it
# ...deploy the fix...
botglass https://example.com --render --baseline .botglass.json   # compares, then updates
```

```
Changes since yesterday: 2
  https://example.com/
     ClaudeBot: ok → js-dependent
     ClaudeBot: 80 → 3 words
```

The baseline file holds verdicts and word counts only — never page text — so it is safe to
commit or keep in CI. `--update-baseline` overwrites it; plain `--baseline` also refreshes
it after comparing, so the next run measures against the newest state.

## Limits (read these)

- **User-Agent is a claim, not a proof.** A site that blocks real GPTBot by IP range will
  still answer a request that merely says `User-Agent: GPTBot`. `botglass` tells you what
  the server does with that identity, which is what a crawler-visible content problem
  usually depends on.
- **robots.txt is parsed, not obeyed.** The tool fetches anyway, because seeing whether the
  server enforces its own rules is useful. A compliant crawler would stop at the block.
- **robots.txt is read as a crawler when the browser request is turned away.** A bot gate in
  front of `/robots.txt` can challenge or refuse the browser-named request while crawlers get
  the file (www.amnesty.org, 30 Dec 2026: browser 403 challenge, curl and GPTBot 200 with
  `User-agent: PerplexityBot` / `Disallow: /`). When the browser-named request receives no
  usable robots file (a failed fetch, 4xx/5xx other than 404/410, a challenge page or HTML),
  botglass asks again as plain `curl/8.5.0` and then as each crawler, uses the first usable
  answer, and says in the report which client read the rules. A 404 or 410 is still treated as
  "no file".
- **`cloaked` from similarity is a heuristic; the stub rule is measured.** They name the numbers
  behind them; if the numbers look wrong, the verdict is wrong. A browser page of at least 100
  words against a crawler response under a fifth of that is a plain word count, not a guess, and
  that is the shape a silent bot wall usually takes. `--render` moves `js-dependent` from heuristic
  to measured.
- **Every audit also asks as `curl`.** One extra request per page, sent as `curl/8.5.0` — a client
  no bot-management rule names. Without it the tool can only compare a crawler to a browser, and a
  page stripped for every bot reads as cloaking aimed at one; with it, `ua-generic` says which. When
  that request fails or is refused, the verdicts fall back to the browser comparison.
- **A challenge is a gate, not the page.** When AWS WAF, Cloudflare, Vercel, DataDome, HUMAN, ToadMash,
  Fastly, Akamai Bot Manager, Anubis or Alibaba answers a client with a challenge instead of content, the row says
  `challenged` and names the
  product; nothing was served to that client, so there is no text to compare. AWS WAF sends it as
  `202` with an empty body and `x-amzn-waf-action: challenge`, or as a `202` whose script-only body
  calls `AwsWafIntegration` (booking.com, 25 December 2026); both signatures are read, because the
  header is not always there. Anubis (anubis.techaro.lol) answers `200` with a small HTML page that
  carries the challenge in `<script id="anubis_challenge">` (lore.kernel.org, src.fedoraproject.org,
  28 December 2026): a browser solves the proof-of-work in JavaScript and a crawler does not, so what
  arrives is the gate — and its own explanation, 65 to 186 words, is not the site's copy. ToadMash's
  device check answers `200` with a 14-word "Verifying Device" page whose script loads from
  `toadmash.net` (www.thetimes.co.uk, 29 December 2026); it is the gate for the same reason, and its
  word count is not a thin page to rewrite. Fastly's client challenge answers `200` with a 3 kB page
  titled "Client Challenge" whose script loads from `/_fs-ch-<id>/` (www.hornbach.de, 30 December
  2026: the gate for GPTBot, ChatGPT-User and Googlebot, the 1,925-word shop page for the other
  five crawlers and a plain `curl`). Akamai Bot Manager's bm-verify interstitial answers `200`
  with a 2 kB, 0-word page: a meta refresh carrying a single-use `bm-verify=` token, an iframe to
  `/_sec/verify?provider=interstitial` and `triggerInterstitialChallenge()` (www.zara.com/de,
  29 December 2026), while its crawler requests got Akamai's 403 denial page. The application-shell
  heuristic is only applied to a 2xx
  page: a challenge or error body is the edge's markup, not the site's app shell.
  HUMAN's (formerly PerimeterX) hosted captcha can also be the end of a redirect: www.skyscanner.net
  answered every client with a 307 to `/sttc/px/captcha-v2/index.html?…`, a 708-byte, 1-word React
  shell served from S3 (31 December 2026). The landing body names no product; the redirect path does,
  so the rows read `challenged` and the challenge advice names HUMAN.
  HUMAN's sensor script (`_pxAppId`, `px-cdn.net`) is not itself a challenge: it sits on every page
  of a site that uses HUMAN, including www.target.com's real 356-word home page and www.walmart.com's
  248-word home page (31 and 27 December 2026), which 0.4.15 named a HUMAN challenge. The challenge
  document carries the `px-captcha` element (bloomberg.com's 403, wayfair.com's 429) or its denial
  title next to the sensor.
- **Two more application-shell shapes are not "server-rendered content".** www.delta.com answered
  HTTP 200 with an 8,362-byte Angular shell whose only text is its 12-word `<title>` and an empty
  `<idp-root>` (31 December 2026); www.orange.fr/portail answered with a 1,264-byte, 1-word shell
  whose only body elements are an empty `<header>`, an empty `<main id="sg1-sections">` and a
  `<template>`. The shell heuristic now matches any custom element ending in `-root` and an empty
  `<main>`; 0.4.15 called both "ok — server-rendered content, bot allowed".
- **A client-rendered SvelteKit shell is an application shell too, and the Googlebot verification
  line now matches its warning.** crates.io answered HTTP 200 with 5,989 bytes of SvelteKit HTML
  whose only text is its 4-word `<title>`: the body is SvelteKit's empty
  `<div style="display: contents">` holding only the bootstrap script that imports the app and calls
  `kit.start()` (1 January 2027). With no id on the div the shell marker missed it, and 0.4.15
  printed "ok — server-rendered content, bot allowed" on all eight rows. www.tiktok.com refused a
  Googlebot-named request with HTTP 403 while the seven AI crawlers got HTTP 200 (robots.txt
  disallows them): the warning read "That is what CDN verification of Googlebot looks like … check
  Search Console before treating it as a block" while the fix line still said "check WAF/CDN bot
  rules", because it counted `ok` rows rather than served ones.
- **An instant meta refresh is followed like a redirect.** www.europarl.europa.eu answered a plain
  request to `/` with HTTP 200 and a 59-byte `<meta http-equiv="refresh" content="0; url=/portal/en" />`
  stub while every crawler got HTTP 403 from CloudFront (31 December 2026): the stub is 0 words, and
  auditing it as the page said "The raw HTML has no readable text at all. Either the page is a
  JavaScript shell or it is not HTML" beside eight refused rows. A 0-second meta refresh with a URL is
  followed the way a browser follows it, in the same redirect chain; a delayed refresh is a page that
  stays visible (Akamai Bot Manager's bm-verify gate sets 5 s and is recognised first) and is not
  followed.
- **A block page served with HTTP 200 is a refusal, not content.** Imperva (formerly Incapsula)
  answers a request its bot rules refuse with `200` and a 1 kB incident page — an empty document
  whose iframe loads `/_Incapsula_Resource?…` and whose only text is "Request unsuccessful.
  Incapsula incident ID: …" (6 words). It is named `Imperva block`: the rows read `error` with the
  edge named when a plain request met the same page (www.boehringer-ingelheim.com, 31 December
  2026), and `ua-blocked` when only the crawler did; its words are never reported as a thin page
  to rewrite.
- **Akamai's bare error reference is an edge error, not the page.** www.rakuten.co.jp answered
  some browser-named requests with HTTP 200, 43 bytes and `server: AkamaiNetStorage`, the whole
  body one line: `Reference  #18.1bd91102.…` (1 January 2027). It is named `Akamai reference
  error` from the server name plus that line and treated like a block page: `error` when a plain
  request met it too, `ua-blocked` when only the crawler did, and its two words are not a thin
  page to rewrite.
- **A thin page in an oversized HTML document is an application shell.** www.rakuten.co.jp also
  answers HTTP 200 with 167 kB of HTML whose readable text is 9 words — the title and a hidden
  no-JavaScript caution — with the shop in `data-*` attributes and 33 scripts and no recognised
  mount node; Chromium renders 6,714 words from it (1 January 2027). 0.4.15 printed "ok —
  server-rendered content, bot allowed" on all eight rows. The shell heuristic now also fires on
  a page under 30 words whose document is over 50 kB, and the warning says which shape it saw
  (`plus an empty mount node`, `plus a large inline script`, `in a N kB document`).
- **Cloudflare's block page is named, and a refusal over rows that got the page is not "nothing
  below is a content verdict".** www.currys.co.uk answered botglass's Chrome user agent with
  Cloudflare's "Attention Required! | Cloudflare" page — HTTP 403, 6 kB, `Sorry, you have been
  blocked`, `cf-error-details` — a different document from its challenge (curl with the same user
  agent got the 385 kB managed challenge), while PerplexityBot and CCBot got the real 1,025-word
  shop page (1 January 2027). 0.4.15 named no product and printed "The edge in front of your
  origin refused a plain request too (HTTP 403). Nothing below is a content verdict until that is
  answered." over two rows that were content verdicts. The page is named `Cloudflare block` and
  treated like the other block pages; and when a plain request is refused while some crawler rows
  got a page (www.yahoo.co.jp: HTTP 403 to the browser-named request and six crawlers, HTTP 200
  with 230 words for Googlebot), the report names the rows that got through instead.
- **Alibaba's punish captcha is a challenge, not cloaking.** www.aliexpress.com answered CCBot,
  Googlebot and meta-externalagent with HTTP 200 and a 2 kB script page (0 words) whose only action
  is a JavaScript redirect to `/_____tmd_____/punish?x5secdata=…` (`action: "captcha"`), while a
  browser and the other five crawlers got the 520-word shop page (1 January 2027). 0.4.15 called
  those three rows `cloaked` and advised serving them the browser's text. It is named `Alibaba
  challenge`, and the fix line points at the site's anti-bot rules.
- **A zero-word shell for the browser is not "no readable text" when crawlers got the page.**
  www.dazn.com answered the plain request with a 102 kB, 0-word application shell (inline script,
  empty mount node) and all eight crawlers with the 822-word page (1 January 2027); 0.4.15 warned
  "The raw HTML has no readable text at all" beside eight `ok` rows that carried the text. That
  warning is now skipped when a crawler row carries the page; the shell note about the browser
  request stays.
- **One fetch is a snapshot.** CDNs, A/B tests and bot management change answers; amazon.de gave four
  different answers to ten identical requests in one minute on 9 Dec 2026. When the first request meets
  a challenge the audit asks once more and reports it if the answer changed — the report prints the
  fetch time for the same reason.
- **A refusal is not an outage.** When the crawler and a plain browser both get
  401/403/429/451, the verdict says the edge refused both instead of blaming your TLS.
  The bot-management product is named only where its own signature is in the response
  (`cf-mitigated`, `__cf_chl`, DataDome headers), so `server: cloudflare` alone never
  turns a plain 403 into "Cloudflare".
- **JavaScript-rendered text is not "visible to crawlers".** Googlebot renders JS; GPTBot,
  ClaudeBot and PerplexityBot do not. A green Googlebot row does not help the others.

## Development

```bash
npm install
npm test              # 218 tests: unit, fixture-server integration, real CLI subprocess
npm run build         # tsc -> dist/
```

The test suite starts a local fixture server with a server-rendered page, a client-only
shell, a page that cloaks per User-Agent, a bot-only 403, an edge challenge that refuses
every client, a 429 to everyone, a robots-blocked path, a redirect and a 404, then asserts
every verdict, the advice line printed for it and the CLI exit codes against it. No network
access is needed to run the tests.

Layout: `src/audit.ts` (verdict rules, pure), `src/robots.ts`, `src/html.ts`,
`src/diff.ts` (shingles and missing sentences), `src/report/` (text, HTML, gate),
`src/cli.ts` (arguments and exit codes).

## Sample report

[docs/demo.html](docs/demo.html) — two live pages, eight bots, rendering on. The site itself
([yardworkdev.github.io/botglass](https://yardworkdev.github.io/botglass/)) links the report and the index.

## AI Access Index

[The November 2026 edition](https://yardworkdev.github.io/botglass/ai-access-index/) measures the
300 most-visited domains on the web: who blocks which AI crawler, who declares a
`Content-Usage` preference, and how many homepages have no server-rendered text at all.
Raw data sits next to it as JSON.

Reproduce or extend it:

```bash
node scripts/ai-access-index.mjs --domains tranco.csv --limit 300 --out docs/ai-access-index
```

`tranco.csv` is any `rank,domain` file — the [Tranco list](https://tranco-list.eu/) works. The
run makes two requests per domain, sends `botglass` as its User-Agent, and takes about a
minute at the default concurrency.

## License

MIT. See [LICENSE](LICENSE).
