/**
 * Driving the real binary the way a user does: a separate process, real argv,
 * real exit codes, real files on disk.
 */

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { startFixture, type Fixture } from "./fixture.js";
import { VERSION } from "../src/version.js";

const run = promisify(execFile);
const cli = fileURLToPath(new URL("../src/cli.js", import.meta.url));

let fixture: Fixture;
let workdir: string;

interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
}

async function botglass(...args: string[]): Promise<CliResult> {
  try {
    const { stdout, stderr } = await run(process.execPath, [cli, ...args], {
      cwd: workdir,
      timeout: 60_000,
    });
    return { code: 0, stdout, stderr };
  } catch (err) {
    const error = err as { code?: number; stdout?: string; stderr?: string };
    return { code: error.code ?? -1, stdout: error.stdout ?? "", stderr: error.stderr ?? "" };
  }
}

before(async () => {
  fixture = await startFixture();
  workdir = await mkdtemp(join(tmpdir(), "botglass-cli-"));
});

after(async () => {
  await fixture.close();
});

test("a single URL prints a report and exits 0", async () => {
  const result = await botglass(`${fixture.base}/ssr`, "--bots", "GPTBot", "--delay", "0", "--no-color");
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, new RegExp(`botglass ${VERSION.replace(/\./g, "\\.")}`));
  assert.match(result.stdout, /GPTBot/);
  assert.match(result.stdout, /\bok\b/);
  assert.match(result.stdout, /Totals: 1 ok/);
});

test("Content-Usage path rules are resolved for the audited page", async () => {
  const specific = await botglass(`${fixture.base}/ssr`, "--bots", "GPTBot", "--delay", "0", "--no-color");
  assert.equal(specific.code, 0, specific.stderr);
  assert.match(specific.stdout, /USAGE train-ai=y \(training allowed\), declared in User-agent: \*/);

  const inherited = await botglass(`${fixture.base}/thin`, "--bots", "GPTBot", "--delay", "0", "--no-color");
  assert.equal(inherited.code, 0, inherited.stderr);
  assert.match(inherited.stdout, /USAGE train-ai=n \(training not allowed\), declared in User-agent: \*/);

  // /private has its own Content-Usage rule, but it is Disallowed, so no
  // preference is implied for it.
  const disallowed = await botglass(`${fixture.base}/private`, "--bots", "GPTBot", "--delay", "0", "--no-color");
  assert.equal(disallowed.code, 0, disallowed.stderr);
  assert.doesNotMatch(disallowed.stdout, /USAGE/);
});

test("--json and --html write the files they promise", async () => {
  const json = join(workdir, "report.json");
  const html = join(workdir, "report.html");
  const result = await botglass(
    `${fixture.base}/ssr`,
    "--bots",
    "GPTBot,ClaudeBot",
    "--delay",
    "0",
    "--json",
    json,
    "--html",
    html,
    "--no-color",
  );
  assert.equal(result.code, 0, result.stderr);

  const parsed = JSON.parse(await readFile(json, "utf8")) as {
    tool: string;
    pages: Array<{ verdicts: Array<{ verdict: string }> }>;
  };
  assert.equal(parsed.tool, "botglass");
  assert.equal(parsed.pages.length, 1);
  assert.deepEqual(
    parsed.pages[0]?.verdicts.map((v) => v.verdict),
    ["ok", "ok"],
  );

  const page = await readFile(html, "utf8");
  assert.match(page, /^<!doctype html>/);
  assert.match(page, /class="page"/);
});

test("--fail-on turns a verdict into exit code 1", async () => {
  const result = await botglass(
    `${fixture.base}/secret`,
    "--bots",
    "GPTBot",
    "--delay",
    "0",
    "--fail-on",
    "robots-blocked",
  );
  assert.equal(result.code, 1);
  assert.match(result.stderr, /gate failed/);
  assert.match(result.stderr, /GPTBot: robots-blocked/);
});

test("clean pages do not fail a gate that only names other verdicts", async () => {
  const result = await botglass(
    `${fixture.base}/ssr`,
    "--bots",
    "GPTBot",
    "--delay",
    "0",
    "--fail-on",
    "ua-blocked,error",
    "--quiet",
  );
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, "");
});

test("several URLs on the command line are all audited", async () => {
  const result = await botglass(
    `${fixture.base}/ssr`,
    `${fixture.base}/thin`,
    "--bots",
    "GPTBot",
    "--delay",
    "0",
    "--no-color",
  );
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /2 page\(s\)/);
  assert.match(result.stdout, new RegExp(`${fixture.base}/ssr`));
  assert.match(result.stdout, new RegExp(`${fixture.base}/thin`));
});

test("--urls audits a file of pages", async () => {
  const list = join(workdir, "urls.txt");
  await writeFile(list, `# two pages\n${fixture.base}/ssr\n${fixture.base}/thin\n`, "utf8");
  const result = await botglass("--urls", list, "--bots", "GPTBot", "--delay", "0", "--no-color");
  assert.equal(result.code, 0, result.stderr);
  const rows = result.stdout.split("\n").filter((line) => line.includes("http://127.0.0.1"));
  assert.equal(rows.length, 2);
});

test("--sitemap discovers pages and respects --max-pages", async () => {
  const result = await botglass(
    "--sitemap",
    `${fixture.base}/sitemap.xml`,
    "--max-pages",
    "1",
    "--bots",
    "GPTBot",
    "--delay",
    "0",
    "--no-color",
  );
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /1 page\(s\)/);
  assert.match(result.stdout, /\/ssr/);
});

test("--list-bots names the identities it can imitate", async () => {
  const result = await botglass("--list-bots");
  assert.equal(result.code, 0);
  for (const name of ["GPTBot", "ClaudeBot", "PerplexityBot", "Googlebot", "baseline"]) {
    assert.match(result.stdout, new RegExp(name));
  }
});

test("a usage mistake exits 2 with a message", async () => {
  const noUrl = await botglass("--bots", "GPTBot");
  assert.equal(noUrl.code, 2);
  assert.match(noUrl.stderr, /a URL, --sitemap or --urls is required/);

  const unknownBot = await botglass(`${fixture.base}/ssr`, "--bots", "NotABot");
  assert.equal(unknownBot.code, 2);
  assert.match(unknownBot.stderr, /Unknown bot/);

  const badVerdict = await botglass(`${fixture.base}/ssr`, "--fail-on", "everything");
  assert.equal(badVerdict.code, 2);
  assert.match(badVerdict.stderr, /unknown verdict/);

  const orphanBaseline = await botglass(`${fixture.base}/ssr`, "--update-baseline");
  assert.equal(orphanBaseline.code, 2);
  assert.match(orphanBaseline.stderr, /--update-baseline needs --baseline/);
});

test("--compact gives an agent a small, text-free report", async () => {
  const result = await botglass(
    `${fixture.base}/client-only`,
    "--bots",
    "GPTBot",
    "--delay",
    "0",
    "--compact",
    "--json",
    "compact.json",
    "--no-color",
  );
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /js-dependent/);
  assert.match(result.stdout, /fix: /);
  assert.doesNotMatch(result.stdout, /bot\s+status\s+words/);

  const written = JSON.parse(await readFile(join(workdir, "compact.json"), "utf8"));
  assert.equal(written.schemaVersion, 1);
  assert.equal(written.pages[0].bots[0].verdict, "js-dependent");
  assert.equal(written.pages[0].bots[0].text, undefined);
  assert.ok(written.pages[0].advice.length > 0);
  assert.ok(JSON.stringify(written).length < 4000, "compact JSON must stay small");
});

test("--baseline turns the next run into a diff", async () => {
  const baselinePath = join(workdir, "baseline.json");
  await writeFile(
    baselinePath,
    JSON.stringify({
      schemaVersion: 1,
      tool: "botglass",
      createdAt: "2026-11-01T09:00:00.000Z",
      pages: [
        {
          url: `${fixture.base}/client-only`,
          httpStatus: 200,
          words: 120,
          bots: [{ bot: "GPTBot", verdict: "ok", words: 120, status: 200 }],
        },
      ],
    }),
    "utf8",
  );

  const result = await botglass(
    `${fixture.base}/client-only`,
    "--bots",
    "GPTBot",
    "--delay",
    "0",
    "--baseline",
    baselinePath,
    "--no-color",
  );
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /Changes since/);
  assert.match(result.stdout, /ok → js-dependent/);

  const rewritten = JSON.parse(await readFile(baselinePath, "utf8"));
  assert.equal(rewritten.pages[0].bots[0].verdict, "js-dependent");
});

test("a first run with --baseline writes the file and says so", async () => {
  const baselinePath = join(workdir, "fresh-baseline.json");
  const first = await botglass(`${fixture.base}/ssr`, "--bots", "GPTBot", "--delay", "0", "--baseline", baselinePath);
  assert.equal(first.code, 0, first.stderr);
  assert.match(first.stdout, /baseline written/);
  const written = JSON.parse(await readFile(baselinePath, "utf8"));
  assert.equal(written.pages[0].bots[0].verdict, "ok");

  const second = await botglass(`${fixture.base}/ssr`, "--bots", "GPTBot", "--delay", "0", "--baseline", baselinePath);
  assert.match(second.stdout, /Changes since .*: none/);
  assert.match(second.stdout, /unchanged/);
});

test("--image refuses two pages instead of writing one of them", async () => {
  const result = await botglass(`${fixture.base}/ssr`, `${fixture.base}/thin`, "--bots", "GPTBot", "--delay", "0", "--image", join(workdir, "card.png"));
  assert.equal(result.code, 2);
  assert.match(result.stderr, /exactly one page/);
});

test("--theme only accepts the two themes it prints", async () => {
  const result = await botglass(`${fixture.base}/ssr`, "--bots", "GPTBot", "--delay", "0", "--image", join(workdir, "card.png"), "--theme", "sepia");
  assert.equal(result.code, 2);
  assert.match(result.stderr, /--theme takes "light" or "dark"/);
});

test("--image writes a real 1200x630 card when a browser is available", async (t) => {
  const path = join(workdir, "card.png");
  for (const file of [path]) await rm(file, { force: true });
  // Keep the fixture's own waits short; the card is rendered from the report.
  const result = await botglass(`${fixture.base}/ssr`, "--bots", "GPTBot", "--delay", "0", "--image", path, "--quiet");
  // Two ways the environment can be short: no Playwright, or Playwright with
  // no browser downloaded. Both mean "nothing to assert here", not "the card is
  // broken", and the CLI is expected to say which in one line.
  if (result.code === 2 && /(needs Playwright|needs a Chromium)/.test(result.stderr)) {
    t.skip(result.stderr.trim());
    return;
  }
  assert.equal(result.code, 0, result.stderr);
  const png = await readFile(path);
  assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  // 2400x1260 at 2x.
  assert.equal(png.readUInt32BE(16), 2400);
  assert.equal(png.readUInt32BE(20), 1260);
});


/**
 * The first thing a stranger does with a new CLI is paste the wrong thing. A
 * stack trace is not an answer.
 */
test("an empty URL is a usage error in one line, with no stack", async () => {
  const result = await botglass("");
  assert.equal(result.code, 2);
  assert.match(result.stderr, /is empty/);
  assert.doesNotMatch(result.stderr, /\n\s+at /);
});

test("a non-http scheme is refused instead of being rewritten into a fetch", async () => {
  const result = await botglass("file:///etc/passwd");
  assert.equal(result.code, 2);
  assert.match(result.stderr, /not an http\(s\) URL/);
  assert.doesNotMatch(result.stderr, /at /);
});

test("a corrupt baseline is refused, not silently replaced", async () => {
  const path = join(workdir, "corrupt.json");
  await writeFile(path, '{"pages":', "utf8");
  const result = await botglass(`${fixture.base}/ssr`, "--bots", "GPTBot", "--delay", "0", "--baseline", path);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /cannot read the baseline/);
  assert.match(result.stderr, /--update-baseline/);
  assert.equal(await readFile(path, "utf8"), '{"pages":', "the file must be left exactly as it was");
});

test("--update-baseline is the explicit way to replace one", async () => {
  const path = join(workdir, "replace.json");
  await writeFile(path, '{"pages":', "utf8");
  const result = await botglass(`${fixture.base}/ssr`, "--bots", "GPTBot", "--delay", "0", "--baseline", path, "--update-baseline");
  assert.equal(result.code, 0);
  const written = JSON.parse(await readFile(path, "utf8")) as { tool: string };
  assert.equal(written.tool, "botglass");
});
