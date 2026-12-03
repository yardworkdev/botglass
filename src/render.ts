/**
 * Optional JavaScript rendering, used only for the raw-vs-rendered diff.
 *
 * Playwright is not a dependency: it is imported at run time so a user who only
 * wants the per-bot fetch never downloads a browser. If it is missing, the CLI
 * explains how to add it and carries on with the rest of the audit.
 *
 * Where Playwright is looked for matters, and it is looked for in one place only:
 * `browser.ts` tries the directory the user ran from, then the directory npm was
 * invoked from, then botglass's own tree. Both renderers use it, so the two
 * cannot drift apart again.
 */

import { loadPlaywright } from "./browser.js";
import type { Renderer, RenderResult } from "./types.js";

export const NOT_INSTALLED =
  "Playwright is not installed, so --render cannot measure the JavaScript version. " +
  "Install it where you run botglass: `npm i -D playwright && npx playwright install chromium`, " +
  "then repeat with --render. Without it botglass still runs and labels JavaScript-only " +
  "verdicts as heuristic.";

export const NO_BROWSER =
  "Playwright is installed but its Chromium build is missing. Run `npx playwright install chromium`.";

export interface PlaywrightRendererOptions {
  timeoutMs: number;
  /** Viewport width; wide screens get the desktop layout most crawlers see. */
  viewport?: { width: number; height: number };
  userAgent?: string;
}

function explainLaunchError(message: string): string {
  if (/Executable doesn't exist|playwright install|browserType\.launch/i.test(message)) {
    return `${message.split("\n")[0]}\n${NO_BROWSER}`;
  }
  return message;
}

export async function createPlaywrightRenderer(
  options: PlaywrightRendererOptions,
): Promise<Renderer> {
  const playwright = await loadPlaywright();
  if (!playwright) throw new Error(NOT_INSTALLED);

  const loaded = playwright;

  return async (url: string): Promise<RenderResult> => {
    let browser;
    try {
      browser = await loaded.chromium.launch({ args: ["--no-sandbox"] });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        error: explainLaunchError(message),
        text: "",
        wordCount: 0,
        title: "",
      };
    }
    try {
      const page = await browser.newPage({
        viewport: options.viewport ?? { width: 1440, height: 900 },
        ...(options.userAgent ? { userAgent: options.userAgent } : {}),
      });
      await page.goto(url, {
        waitUntil: "networkidle",
        timeout: options.timeoutMs,
      });
      const text = await page.evaluate(() => document.body?.innerText ?? "");
      const title = await page.title();
      const words = text
        .split(/\s+/)
        .map((w) => w.trim())
        .filter((w) => w.length > 0).length;
      await page.close();
      return { ok: true, error: null, text, wordCount: words, title };
    } catch (err) {
      return {
        ok: false,
        error: explainLaunchError(err instanceof Error ? err.message : String(err)),
        text: "",
        wordCount: 0,
        title: "",
      };
    } finally {
      await browser.close();
    }
  };
}
