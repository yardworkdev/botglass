/**
 * Finding Playwright at run time.
 *
 * Playwright is not a dependency of botglass: it is imported only when a run
 * needs a real browser (`--render`, `--image`), so someone who only wants the
 * per-bot fetch never downloads one. Where it is looked for matters as much as
 * whether it is installed. The tool is usually run from a directory that is not
 * its own — a global prefix, an `npx` cache, a clone — while Playwright is
 * installed in the project the user is auditing from. Resolving the bare
 * specifier therefore finds nothing for every documented install, even when the
 * user followed the README. So the working directory is tried first, then the
 * directory npm was invoked from, and only then the ordinary resolution path
 * that serves a clone.
 */

import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export interface PlaywrightPage {
  goto(url: string, options?: Record<string, unknown>): Promise<unknown>;
  title(): Promise<string>;
  evaluate<T>(fn: () => T): Promise<T>;
  waitForTimeout(ms: number): Promise<void>;
  screenshot(options?: Record<string, unknown>): Promise<unknown>;
  close(): Promise<void>;
}

export interface PlaywrightBrowser {
  newPage(options?: Record<string, unknown>): Promise<PlaywrightPage>;
  close(): Promise<void>;
}

export interface PlaywrightModule {
  chromium: {
    launch(options?: Record<string, unknown>): Promise<PlaywrightBrowser>;
  };
}

/** Directories whose node_modules are searched before this module's own. */
export function searchDirs(): string[] {
  const dirs = [process.cwd()];
  const initCwd = process.env.INIT_CWD;
  if (initCwd && initCwd !== process.cwd()) dirs.push(initCwd);
  return dirs;
}

function asPlaywrightModule(loaded: unknown): PlaywrightModule | null {
  if (!loaded || typeof loaded !== "object") return null;
  const direct = loaded as PlaywrightModule;
  if (direct.chromium) return direct;
  const viaDefault = (loaded as { default?: PlaywrightModule }).default;
  return viaDefault && viaDefault.chromium ? viaDefault : null;
}

async function importFrom(dir: string): Promise<PlaywrightModule | null> {
  try {
    const requireFrom = createRequire(join(dir, "package.json"));
    const resolved = requireFrom.resolve("playwright");
    return asPlaywrightModule(await import(pathToFileURL(resolved).href));
  } catch {
    return null;
  }
}

async function importBare(): Promise<PlaywrightModule | null> {
  try {
    // Keep the specifier opaque so TypeScript does not need playwright types.
    const specifier = "playwright";
    return asPlaywrightModule(await import(specifier));
  } catch {
    return null;
  }
}

/** Playwright from the directory the user ran from, else from our own tree. */
export async function loadPlaywright(): Promise<PlaywrightModule | null> {
  for (const dir of searchDirs()) {
    const found = await importFrom(dir);
    if (found) return found;
  }
  return importBare();
}
