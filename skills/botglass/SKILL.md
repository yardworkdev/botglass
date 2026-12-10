---
name: botglass
description: Measure whether AI crawlers can actually read a page. Fetches it as GPTBot, ClaudeBot, PerplexityBot, Googlebot and four more, checks robots.txt per crawler, compares raw HTML with rendered text, and prints one verdict per bot. Use when someone asks why their site is invisible to ChatGPT or Claude, whether AI bots are blocked, whether the content is server-rendered, or what changed after a fix.
---

# botglass

AI crawlers fetch HTML and do not run JavaScript. A React, Next.js or Vue page can look
finished in a browser and arrive nearly empty to GPTBot, ClaudeBot and PerplexityBot.
botglass fetches one URL as a normal browser and as eight crawler identities, compares the
text each one receives, checks robots.txt per crawler, and prints a verdict per crawler
with the numbers behind it. No account, no API key, no telemetry.

## Run it

Node 20 or newer and Git. Nothing to install first; npm fetches the source and compiles it,
so the first run takes half a minute.

```bash
npx -y github:yardworkdev/botglass#v0.4.12 https://example.com --compact
```

Add `--render` to measure JavaScript dependence instead of estimating it. That needs
Playwright in the project you run from (`npm install --save-dev playwright && npx
playwright install chromium`); without it the tool still runs and labels the estimate
`heuristic`. Recommended when the question is a React/Next/Vue page and Playwright is
already there.

Other forms that matter:

```bash
npx -y github:yardworkdev/botglass#v0.4.12 <url> --render --samples   # name the missing sentences
npx -y github:yardworkdev/botglass#v0.4.12 --sitemap <url> --max-pages 50 --compact
npx -y github:yardworkdev/botglass#v0.4.12 <url> --render --image card.png   # 1200x630 PNG
```

Exit code stays 0 unless you ask for a gate: `--fail-on js-dependent,ua-generic,ua-blocked,error`
exits 1 when any page has one of those verdicts, and 2 means the tool was used wrongly.

## Read the verdicts

Every audit also fetches the page as `curl/8.5.0`, so a difference the crawler shares
with an ordinary script is not read as a block aimed at that crawler.

| verdict | what it means |
| --- | --- |
| `ok` | the crawler gets the page: 2xx, robots allows it, text matches what a browser sees |
| `js-dependent` | content only appears after JavaScript (measured with `--render`, heuristic without) |
| `ua-generic` | the page is stripped for every client that is not a browser, so this crawler is not being singled out: a plain `curl` request gets the same short page while a browser gets substantially more |
| `cloaked` | the crawler gets different or far less text than a browser *and* a plain `curl` request gets the full page — a difference made per crawler |
| `challenged` | the edge served a challenge page instead of the content (AWS WAF, Cloudflare, Vercel, DataDome, HUMAN): the request never reached the site, and passing the challenge needs JavaScript, which no crawler runs |
| `robots-blocked` | robots.txt forbids this crawler on this path (RFC 9309: longest match, `Allow` wins ties) |
| `ua-blocked` | the server refuses this crawler while a plain request gets the page: 401/403/406/429/451, and any other 4xx only the crawler receives (spiegel.de answers 471, x.com 402) |
| `error` | nothing to judge: the page failed for a browser too, or the edge refused everyone |

`ua-generic` and `cloaked` are different fixes. For `ua-generic` the site hides content
from all non-browser clients and the answer is to serve the text to every client; for
`cloaked` something matches this crawler specifically and the answer lies in the WAF or
the server rule that names it.

Report the number, not just the verdict: "GPTBot received 3 words where a browser renders
80" is checkable; "the page is not visible to AI" is not.

## The second run is the proof

```bash
npx -y github:yardworkdev/botglass#v0.4.12 <url> --render --baseline .botglass.json
# fix, deploy
npx -y github:yardworkdev/botglass#v0.4.12 <url> --render --baseline .botglass.json
```

The second run prints what changed per crawler and word count. The baseline holds verdicts
and counts only, never page text, so it is safe to commit. Never hand-write one.

## One card for a post or an issue

`--image card.png` writes a 1200x630 PNG of one page's run: the count, the verdict per
crawler, the URL, the time and the sentence about User-Agent. One page per card.

## What it cannot tell you

- **User-Agent is a claim, not a proof.** A site that blocks real GPTBot by IP range still
  answers a request that only says `User-Agent: GPTBot`. The tool reports what the server
  does with that identity, which is what most content problems depend on.
- **robots.txt is parsed, not obeyed.** It fetches anyway, to show whether the server
  enforces its own rules.
- **One fetch is a snapshot.** CDNs, A/B tests and bot management change answers; the report
  prints the time of the fetch for that reason.
- **A green Googlebot row says nothing about the others.** Googlebot renders JavaScript;
  GPTBot, ClaudeBot and PerplexityBot do not.

When every crawler and the browser get the same 401/403/429/451, say the edge refuses
everyone and name it as such; that is not a site defect and not proof of bot blocking.
