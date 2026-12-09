/**
 * The install-as-a-skill files (skills/botglass/SKILL.md and .claude-plugin/*.json) are
 * read by tools that never run this suite: `npx skills add yardworkdev/botglass` and
 * `claude plugin marketplace add yardworkdev/botglass`. Two ways they go wrong silently —
 * a required frontmatter field missing (the skill is skipped by the installer) and a
 * version left behind by a release (the skill pinpoints a tarball that is not newest).
 * Both are cheap to assert here and expensive to find in the wild.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { VERSION } from "../src/version.js";
import { VERDICTS } from "../src/types.js";

const root = new URL("../../", import.meta.url);

async function read(relative: string): Promise<string> {
  return readFile(new URL(relative, root), "utf-8");
}

/** The YAML subset a SKILL.md frontmatter uses here: `key: value` and nested `  key: value`. */
function frontmatter(markdown: string): { fields: Map<string, string>; length: number } {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(markdown);
  assert.ok(match, "SKILL.md must open with a `---` frontmatter block");
  const fields = new Map<string, string>();
  for (const line of (match[1] ?? "").split("\n")) {
    const pair = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    const value = pair?.[2];
    if (pair && value !== undefined && value !== "") fields.set(pair[1] as string, value);
  }
  return { fields, length: match[0].length };
}

test("SKILL.md carries the frontmatter the skills CLI requires", async () => {
  const { fields } = frontmatter(await read("skills/botglass/SKILL.md"));

  assert.equal(fields.get("name"), "botglass", "the skill name is what a user installs by");
  const description = fields.get("description") ?? "";
  assert.ok(description.length > 20, "description is required and must say when to use the skill");
  assert.ok(description.length <= 1024, `description is ${description.length} chars; the spec caps it at 1024`);
  assert.ok(!description.includes("#"), "an unquoted # in frontmatter starts a YAML comment and truncates the value");
});

test("the skill measures before it claims, and pins the published version", async () => {
  const skill = await read("skills/botglass/SKILL.md");

  assert.ok(skill.includes("--render"), "the measured form is the one that must be documented");
  assert.ok(skill.includes("User-Agent is a claim"), "the User-Agent limit is not optional small print");
  assert.ok(
    skill.includes("Googlebot renders JavaScript"),
    "a green Googlebot row must not be read as crawlability for the others"
  );

  const pins = [...skill.matchAll(/botglass#v(\d+\.\d+\.\d+)/g)].map((m) => m[1]);
  assert.ok(pins.length > 0, "the skill must name an install form");
  assert.deepEqual(new Set(pins), new Set([VERSION]), `skill pins ${pins.join(", ")}, tool is ${VERSION}`);
});

test("every verdict the tool can print is described where an agent reads it", async () => {
  // A verdict added in src/types.ts and missing here is a silent trap: the skill is what an
  // agent installs, and a table that does not name the verdict it just received sends it to
  // the wrong fix (ua-generic read as cloaking costs a WAF hunt for a rule that never existed).
  const skill = await read("skills/botglass/SKILL.md");
  const undocumented = VERDICTS.filter((verdict) => !skill.includes(`| \`${verdict}\` |`));

  assert.deepEqual(undocumented, [], "add a row for every verdict in skills/botglass/SKILL.md");
  assert.ok(
    skill.includes("serve the text to every client"),
    "the ua-generic fix is to serve text to all clients, not to chase a per-crawler rule"
  );
});

test("plugin.json is valid, minimal, and at the tool's version", async () => {
  const plugin = JSON.parse(await read(".claude-plugin/plugin.json"));
  const allowed = new Set([
    "name",
    "displayName",
    "version",
    "description",
    "author",
    "homepage",
    "repository",
    "license",
    "keywords",
  ]);

  assert.equal(plugin.name, "botglass");
  assert.equal(plugin.version, VERSION, `plugin.json says ${plugin.version}, the tool is ${VERSION}`);
  assert.equal(plugin.license, "MIT");
  assert.ok(plugin.description?.length > 20);
  // Claude Code strips unknown top-level keys without an error, so a typo here would load
  // as a plugin that quietly lost the field.
  assert.deepEqual(
    Object.keys(plugin).filter((key) => !allowed.has(key)),
    [],
    "unknown plugin.json keys are stripped silently by the loader"
  );
});

test("marketplace.json lists this repo as a plugin the install command can resolve", async () => {
  const market = JSON.parse(await read(".claude-plugin/marketplace.json"));
  const plugin = JSON.parse(await read(".claude-plugin/plugin.json"));

  assert.ok(market.name, "a marketplace needs a name");
  assert.ok(market.owner?.name, "a marketplace needs an owner");
  assert.ok(Array.isArray(market.plugins) && market.plugins.length === 1, "one plugin, at the repo root");

  const [entry] = market.plugins;
  assert.equal(entry.name, plugin.name, "entry name and plugin.json name must match or installs by name fail");
  assert.equal(entry.source, "./", "the repo itself is the plugin; a subdirectory would need its own copies");
  assert.ok(entry.description?.length > 20, "the entry description is what /plugin shows");
});

test("every install pin in the repository names the released version", async () => {
  const files = ["README.md", "docs/index.html", "server.json", "skills/botglass/SKILL.md"];
  const stale: string[] = [];

  for (const file of files) {
    let text: string;
    try {
      text = await read(file);
    } catch {
      continue;
    }
    for (const match of text.matchAll(/(?:botglass#|releases\/download\/)v(\d+\.\d+\.\d+)\b/g)) {
      if (match[1] !== VERSION) stale.push(`${file}: v${match[1]}`);
    }
  }

  const server = JSON.parse(await read("server.json"));
  if (server.version !== VERSION) stale.push(`server.json: version ${server.version}`);

  assert.deepEqual(stale, [], `install pins must name v${VERSION}`);
});
