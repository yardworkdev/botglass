/**
 * Where Playwright is looked for is a user-visible behaviour: a global install
 * of botglass run inside a project that has Playwright must find that project's
 * copy. These tests build a throwaway project with a stub "playwright" package
 * and prove the loader picks it up — from the working directory, and from the
 * directory npm was invoked from (INIT_CWD) when the working directory has none.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadPlaywright, searchDirs } from "../src/browser.js";

async function projectWithStubPlaywright(marker: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "botglass-pw-"));
  const pkgDir = join(dir, "node_modules", "playwright");
  await mkdir(pkgDir, { recursive: true });
  await writeFile(
    join(pkgDir, "package.json"),
    JSON.stringify({ name: "playwright", version: "0.0.0-stub", type: "module", main: "index.js" }),
  );
  await writeFile(join(pkgDir, "index.js"), `export const chromium = { marker: ${JSON.stringify(marker)} };\n`);
  return dir;
}

async function inDir<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  const previous = process.cwd();
  process.chdir(dir);
  try {
    return await fn();
  } finally {
    process.chdir(previous);
  }
}

test("finds Playwright installed in the directory the user ran from", async () => {
  const dir = await projectWithStubPlaywright("cwd");
  const found = await inDir(dir, () => loadPlaywright());
  assert.ok(found, "expected the project's own Playwright to be found");
  assert.equal((found.chromium as unknown as { marker: string }).marker, "cwd");
});

test("falls back to INIT_CWD when the working directory has no Playwright", async () => {
  const withPw = await projectWithStubPlaywright("init-cwd");
  const withoutPw = await mkdtemp(join(tmpdir(), "botglass-empty-"));
  const previous = process.env.INIT_CWD;
  process.env.INIT_CWD = withPw;
  try {
    const found = await inDir(withoutPw, () => loadPlaywright());
    assert.ok(found, "expected INIT_CWD's Playwright to be found");
    assert.equal((found.chromium as unknown as { marker: string }).marker, "init-cwd");
  } finally {
    if (previous === undefined) delete process.env.INIT_CWD;
    else process.env.INIT_CWD = previous;
  }
});

test("search order is working directory first, then INIT_CWD", async () => {
  const previous = process.env.INIT_CWD;
  process.env.INIT_CWD = "/somewhere/else";
  try {
    assert.deepEqual(searchDirs(), [process.cwd(), "/somewhere/else"]);
  } finally {
    if (previous === undefined) delete process.env.INIT_CWD;
    else process.env.INIT_CWD = previous;
  }
});
