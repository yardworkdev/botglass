/**
 * The shareable card: one page's result as a 1200×630 image.
 *
 * The card exists because a result someone can paste travels further than a
 * terminal screenshot they would have to retype. It is deliberately not a
 * marketing surface: it prints the numbers the audit already measured, the URL,
 * the time, and the one caveat that keeps it honest — that every request
 * carried the crawler's user agent, not its IP range. No logo, no links, no
 * per-domain page, nothing that stops being true when the site changes.
 *
 * `cardHtml` is pure so the layout can be tested without a browser; `writeCard`
 * is the only part that needs Playwright, and it is optional for the same
 * reason `--render` is.
 */

import { escapeHtml } from "./report/html.js";
import type { PageReport, RunReport, Verdict } from "./types.js";

export type CardTheme = "light" | "dark";

export interface CardOptions {
  theme: CardTheme;
}

const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

const SMALL_NUMBERS = [
  "Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
];

/** "29 Nov 2026, 20:05 UTC" — the fetch time, in the one timezone that needs no footnote. */
export function stampOf(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "unknown time";
  const day = date.getUTCDate();
  const month = MONTHS[date.getUTCMonth()] as string;
  const year = date.getUTCFullYear();
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const mm = String(date.getUTCMinutes()).padStart(2, "0");
  return `${day} ${month} ${year}, ${hh}:${mm} UTC`;
}

function count(n: number): string {
  return n <= 9 ? (SMALL_NUMBERS[n] as string) : String(n);
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

/** What the headline says, decided only from the verdicts the run measured. */
export function headline(report: RunReport, page: PageReport): { lead: string; emph: string } {
  const total = page.verdicts.length;
  const served = page.verdicts.filter((v) => v.verdict === "ok").length;
  const pageFailed = page.httpStatus !== null && page.httpStatus >= 400;

  if (pageFailed) {
    return {
      lead: "botglass asked for the page as eight crawlers.",
      emph: `The page answered HTTP ${page.httpStatus}. No crawler saw a page at all.`,
    };
  }
  if (total === 0) {
    return { lead: "No crawlers were measured.", emph: "Nothing to report." };
  }
  // "AI crawlers" would be a lie about Googlebot and CCBot, which are in every
  // run: the row names say which is which, the headline stays true for all of them.
  const lead = `${count(total)} ${plural(total, "crawler", "crawlers")} asked for the page.`;
  if (served === total) {
    return { lead, emph: `${count(total)} got the words, not an empty shell.` };
  }
  if (served === 0) {
    return { lead, emph: "None of them got it." };
  }
  return { lead, emph: `${count(served)} got the words. ${count(total - served)} did not.` };
}

/** Why the ones that were not served were not served, in the run's own words. */
function causeLine(page: PageReport): string {
  const groups = new Map<Verdict, number>();
  for (const verdict of page.verdicts) {
    if (verdict.verdict === "ok") continue;
    groups.set(verdict.verdict, (groups.get(verdict.verdict) ?? 0) + 1);
  }
  if (groups.size === 0) return "robots.txt excluded none of them";
  const order: Verdict[] = ["robots-blocked", "ua-blocked", "cloaked", "js-dependent", "error"];
  return order
    .filter((verdict) => groups.has(verdict))
    .map((verdict) => `${groups.get(verdict)} ${verdict}`)
    .join(" · ");
}

function statLine(report: RunReport, page: PageReport): string {
  const raw = `${page.baseline.wordCount} words in the raw HTML`;
  const rendered = page.jsOnly
    ? `${page.jsOnly.renderedWords} words a browser renders`
    : "browser render not measured (--render)";
  const total = page.verdicts.length;
  const blocked = page.verdicts.filter((v) => v.verdict === "robots-blocked").length;
  const robots = blocked === 0 ? "robots.txt excludes none of them" : `robots.txt excludes ${blocked} of ${total}`;
  return [raw, rendered, robots].join(" · ");
}

const THEMES: Record<CardTheme, { bg: string; fg: string; muted: string; line: string; ok: string; okbg: string; bad: string; badbg: string }> = {
  light: {
    bg: "#fbfbfa",
    fg: "#16181d",
    muted: "#5c6470",
    line: "#e3e4e8",
    ok: "#0f7b3f",
    okbg: "#e6f5ec",
    bad: "#9f1d17",
    badbg: "#fbeae8",
  },
  dark: {
    bg: "#16181d",
    fg: "#f4f5f7",
    muted: "#aeb6c2",
    line: "#2c3038",
    ok: "#74d99f",
    okbg: "#16301e",
    bad: "#ffc3ba",
    badbg: "#431f1c",
  },
};

/** The whole card as one standalone HTML file: inline CSS, no scripts, no external assets. */
export function cardHtml(report: RunReport, page: PageReport, options: CardOptions): string {
  const theme = THEMES[options.theme] ?? THEMES.light;
  const { lead, emph } = headline(report, page);
  const total = page.verdicts.length;
  const served = page.verdicts.filter((v) => v.verdict === "ok").length;
  const allServed = served === total && total > 0;
  const pillBg = allServed ? theme.okbg : theme.badbg;
  const pillFg = allServed ? theme.ok : theme.bad;
  const byBot = new Map(page.verdicts.map((verdict) => [verdict.bot, verdict]));

  const rows = page.bots
    .map((bot) => {
      const verdict = byBot.get(bot.bot);
      const ok = verdict?.verdict === "ok";
      const cells = `
      <tr>
        <td class="bot">${escapeHtml(bot.bot)}</td>
        <td class="num">${bot.status === null ? "—" : bot.status}</td>
        <td class="num">${bot.wordCount}</td>
        <td><span class="v" style="background:${ok ? theme.okbg : theme.badbg};color:${ok ? theme.ok : theme.bad}">${escapeHtml(verdict?.verdict ?? "not measured")}</span></td>
      </tr>`;
      return cells;
    })
    .join("");

  const url = escapeHtml(page.url);
  const host = escapeHtml(new URL(page.url).host);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>botglass — ${host}</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  html,body{width:1200px;height:630px}
  body{background:${theme.bg};color:${theme.fg};
    font-family:"Liberation Sans","Helvetica Neue",Arial,sans-serif;
    display:flex;flex-direction:column;padding:38px 52px 24px;letter-spacing:-0.005em}
  header{display:flex;align-items:baseline;justify-content:space-between}
  .brand{display:flex;align-items:center;gap:10px;font-size:18px;font-weight:700;letter-spacing:-0.01em}
  .mark{width:13px;height:13px;border:2px solid ${theme.fg};border-radius:2px;position:relative;top:-1px}
  .brand span{color:${theme.muted};font-weight:400;font-size:15px}
  .stamp{font-size:12.5px;color:${theme.muted};text-align:right;line-height:1.55}
  .stamp b{color:${theme.fg};font-weight:600}
  h1{font-size:43px;line-height:1.07;font-weight:700;letter-spacing:-0.027em;margin:26px 0 0}
  h1 em{font-style:normal;color:${theme.muted};font-weight:400}
  .verdict{display:flex;align-items:center;gap:15px;margin:18px 0 0}
  .pill{display:inline-flex;align-items:center;gap:8px;background:${pillBg};color:${pillFg};
    font-size:15px;font-weight:700;padding:6px 13px;border-radius:4px}
  .dot{width:7px;height:7px;border-radius:50%;background:${pillFg}}
  .sub{font-size:14.5px;color:${theme.muted};max-width:900px}
  .grid{display:flex;gap:56px;margin-top:22px}
  .main{flex:1;min-width:0}
  table{width:100%;table-layout:fixed;border-collapse:collapse;font-size:14px}
  col.c1{width:44%} col.c2{width:14%} col.c3{width:14%} col.c4{width:28%}
  th{text-align:left;font-size:10.5px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;
    color:${theme.muted};padding:0 0 8px;border-bottom:1px solid ${theme.line}}
  td{padding:7px 0;border-bottom:1px solid ${theme.line};vertical-align:baseline}
  tr:last-child td{border-bottom:none}
  td.bot{font-family:"DejaVu Sans Mono",monospace;font-size:13.5px;font-weight:700;
    white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  td.num{text-align:right;font-variant-numeric:tabular-nums;padding-right:22px}
  th.num{text-align:right;padding-right:22px}
  .v{font-size:11.5px;font-weight:700;padding:2px 9px;border-radius:3px;white-space:nowrap}
  aside{width:250px;font-size:13px;line-height:1.6;color:${theme.muted}}
  aside b{display:block;color:${theme.fg};font-size:14px;margin-bottom:6px}
  aside .causes{font-family:"DejaVu Sans Mono",monospace;font-size:12px;margin-top:14px;color:${theme.fg}}
  footer{margin-top:auto;display:flex;justify-content:space-between;align-items:flex-end;gap:40px;
    border-top:1px solid ${theme.line};padding-top:12px;font-size:12px;color:${theme.muted};line-height:1.55}
  footer .how{max-width:840px}
  footer .url{font-family:"DejaVu Sans Mono",monospace;font-size:12.5px;color:${theme.fg};white-space:nowrap}
</style>
</head>
<body>

<header>
  <div class="brand"><div class="mark"></div>botglass <span>${escapeHtml(report.version)}</span></div>
  <div class="stamp"><b>${url}</b><br>Checked ${escapeHtml(stampOf(page.fetchedAt))}</div>
</header>

<h1>${escapeHtml(lead)}<br><em>${escapeHtml(emph)}</em></h1>

<div class="verdict">
  <span class="pill"><span class="dot"></span>${served} of ${total} served</span>
  <span class="sub">${escapeHtml(statLine(report, page))}</span>
</div>

<div class="grid">
  <div class="main">
    <table>
      <colgroup><col class="c1"><col class="c2"><col class="c3"><col class="c4"></colgroup>
      <thead><tr><th>crawler</th><th class="num">status</th><th class="num">words</th><th>verdict</th></tr></thead>
      <tbody>${rows}
      </tbody>
    </table>
  </div>
  <aside>
    <b>What this is</b>
    One request per crawler identity against the URL above, with robots.txt checked for each.
    <div class="causes">${escapeHtml(causeLine(page))}</div>
  </aside>
</div>

<footer>
  <div class="how">Each request carried the crawler's user agent, not its IP range: this is what the site
  returns to a request claiming to be that bot, checked once at the time above. Nothing is inferred
  about a later visit.</div>
  <div class="url">${host}</div>
</footer>

</body>
</html>
`;
}

const NOT_INSTALLED =
  "A card needs Playwright to render the image: run `npm i -D playwright && npx playwright install chromium`, " +
  "then repeat with --image.";

interface PlaywrightModule {
  chromium: {
    launch(options?: Record<string, unknown>): Promise<{
      newPage(options?: Record<string, unknown>): Promise<{
        goto(url: string, options?: Record<string, unknown>): Promise<unknown>;
        evaluate<T>(fn: () => T): Promise<T>;
        waitForTimeout(ms: number): Promise<void>;
        screenshot(options?: Record<string, unknown>): Promise<unknown>;
        close(): Promise<void>;
      }>;
      close(): Promise<void>;
    }>;
  };
}

/**
 * Write the card as a PNG at 1200×630 (2400×1260 at 2× so it stays sharp in a
 * post). Playwright is imported at run time, exactly like the renderer.
 */
export async function writeCard(
  report: RunReport,
  page: PageReport,
  outPath: string,
  options: CardOptions,
): Promise<void> {
  let playwright: PlaywrightModule;
  try {
    const specifier = "playwright";
    playwright = (await import(specifier)) as unknown as PlaywrightModule;
  } catch {
    throw new Error(NOT_INSTALLED);
  }

  const html = cardHtml(report, page, options);
  let browser;
  try {
    browser = await playwright.chromium.launch({ args: ["--no-sandbox"] });
  } catch (err) {
    // Playwright installed but no browser downloaded is the common case on CI
    // and on a fresh clone. Name the command instead of relaying a stack.
    const detail = err instanceof Error ? err.message : String(err);
    const missing = /Executable doesn't exist|browserType\.launch/i.test(detail);
    throw new Error(
      missing
        ? "A card needs a Chromium that Playwright can start: run `npx playwright install chromium`, then repeat with --image."
        : detail,
    );
  }
  try {
    const tab = await browser.newPage({
      viewport: { width: 1200, height: 630 },
      deviceScaleFactor: 2,
    });
    await tab.goto(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`, {
      waitUntil: "load",
    });
    // Let the declared font stack settle before the screenshot.
    await tab.evaluate(() => (document as unknown as { fonts: { ready: Promise<unknown> } }).fonts.ready as unknown);
    await tab.waitForTimeout(120);
    await tab.screenshot({ path: outPath, clip: { x: 0, y: 0, width: 1200, height: 630 } });
    await tab.close();
  } finally {
    await browser.close();
  }
}
