import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

// Copy only source into a disposable app root. Importing the real module here
// would load developer credential files, which these tests must never touch.
const source = readFileSync(new URL("../config.ts", import.meta.url), "utf8")
  .replace('from "dotenv"', `from ${JSON.stringify(import.meta.resolve("dotenv"))}`);

function fixture(local?: string, base?: string, injected: Record<string, string> = {}, expression = "({ MODEL_NAME: c.MODEL_NAME, OPTIBOT_FILE_SEARCH_STORE: c.OPTIBOT_FILE_SEARCH_STORE, local: process.env.TEST_LOCAL, base: process.env.TEST_BASE })") {
  const root = mkdtempSync(path.join(os.tmpdir(), "optibot-config-"));
  try {
    const appRoot = path.join(root, "app");
    const cwd = path.join(root, "elsewhere");
    mkdirSync(appRoot);
    mkdirSync(cwd);
    writeFileSync(path.join(appRoot, "package.json"), '{"type":"module"}');
    writeFileSync(path.join(appRoot, "config.ts"), source);
    if (local !== undefined) writeFileSync(path.join(appRoot, ".env.local"), local);
    if (base !== undefined) writeFileSync(path.join(appRoot, ".env"), base);
    writeFileSync(path.join(cwd, ".env.local"), "GEMINI_MODEL=wrong-cwd-model");
    writeFileSync(path.join(appRoot, "run.mjs"), `import * as c from './config.ts'; console.log(JSON.stringify(${expression}));`);
    const child = spawnSync(process.execPath, ["--import", import.meta.resolve("tsx"), path.join(appRoot, "run.mjs")], {
      cwd,
      // No inherited credentials or dotenv options; only synthetic test values.
      env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, TEMP: process.env.TEMP, TMP: process.env.TMP, ...injected },
      encoding: "utf8",
    });
    assert.equal(child.status, 0, child.stderr);
    return JSON.parse(child.stdout.trim());
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("injected environment wins; local loads and legacy base values are ignored", () => {
  assert.deepEqual(fixture(
    "GEMINI_MODEL=local-model\nGEMINI_FILE_SEARCH_STORE=local-store\nTEST_LOCAL=local",
    "GEMINI_MODEL=base-model\nGEMINI_FILE_SEARCH_STORE=base-store\nTEST_LOCAL=base\nTEST_BASE=base",
    { GEMINI_MODEL: " injected-model " },
  ), { MODEL_NAME: "injected-model", OPTIBOT_FILE_SEARCH_STORE: "local-store", local: "local" });
});

test("local file loads relative to app root rather than cwd", () => {
  assert.deepEqual(fixture('GEMINI_MODEL=" local-model "\nGEMINI_FILE_SEARCH_STORE=" local-store "'), {
    MODEL_NAME: "local-model", OPTIBOT_FILE_SEARCH_STORE: "local-store",
  });
});

test("missing files and blank values use exact legacy defaults without overriding injected blanks", () => {
  const defaults = { MODEL_NAME: "gemini-3.5-flash-lite", OPTIBOT_FILE_SEARCH_STORE: "fileSearchStores/optibot-knowledge-base-5nmkajl3r1g1" };
  assert.deepEqual(fixture(), defaults);
  assert.deepEqual(fixture(undefined, "GEMINI_MODEL=base\nGEMINI_FILE_SEARCH_STORE=base"), defaults);
  assert.deepEqual(fixture("GEMINI_MODEL=local\nGEMINI_FILE_SEARCH_STORE=local", undefined, {
    GEMINI_MODEL: "  ", GEMINI_FILE_SEARCH_STORE: "",
  }), defaults);
  assert.deepEqual(fixture('GEMINI_MODEL=" "\nGEMINI_FILE_SEARCH_STORE=" "', "GEMINI_MODEL=base\nGEMINI_FILE_SEARCH_STORE=base"), defaults);
});

test("loader accepts an isolated target and never overrides its existing values, including repeat loads", () => {
  assert.deepEqual(fixture("GEMINI_MODEL=local\nTEST_LOCAL=local", "TEST_BASE=base", {},
    "(() => { const env = { GEMINI_MODEL: 'injected' }; c.loadEnvironment(c.APP_ROOT, env); c.loadEnvironment(c.APP_ROOT, env); return env; })()"),
  { GEMINI_MODEL: "injected", TEST_LOCAL: "local" });
});

test("ports default independently and support file overrides while ignoring PORT", () => {
  const expression = "({ frontend: c.FRONTEND_PORT, backend: c.BACKEND_PORT })";
  assert.deepEqual(fixture(undefined, undefined, {}, expression), { frontend: 3000, backend: 3100 });
  assert.deepEqual(fixture("FRONTEND_PORT=4000\nBACKEND_PORT=4100", undefined, {}, expression), { frontend: 4000, backend: 4100 });
  assert.deepEqual(fixture("FRONTEND_PORT=4200", "FRONTEND_PORT=4000\nBACKEND_PORT=4100", { BACKEND_PORT: "4300" }, expression), { frontend: 4200, backend: 4300 });
  assert.deepEqual(fixture("PORT=4400", undefined, {}, expression), { frontend: 3000, backend: 3100 });
  assert.deepEqual(fixture("PORT=4400\nBACKEND_PORT=4500", undefined, {}, expression), { frontend: 3000, backend: 4500 });
});

test("port validation rejects invalid values and defaults blank values", () => {
  assert.equal(fixture(undefined, undefined, {}, "c.getConfiguration({ FRONTEND_PORT: ' ', BACKEND_PORT: '' }).BACKEND_PORT"), 3100);
  for (const value of ["0", "65536", "3.5", "abc"]) {
    assert.equal(fixture(undefined, undefined, {}, `(() => { try { c.getConfiguration({ FRONTEND_PORT: ${JSON.stringify(value)} }); return false; } catch { return true; } })()`), true);
  }
});
