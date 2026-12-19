import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { normalizeCitationFromAnnotation, collectCitationsFromSteps } from "../citations.ts";
import type { CitationItem } from "../citations.ts";

function fixture(run: (directory: string) => void) {
  const directory = mkdtempSync(join(tmpdir(), "optibot-citations-"));
  const previous = process.env.OPTIBOT_ARTICLES_DIR;
  process.env.OPTIBOT_ARTICLES_DIR = directory;
  writeFileSync(join(directory, "123-api-guide.md"), "# API & SSO Guide\n\nArticle URL: https://support.example.com/articles/123-Real-Case\n");
  try { run(directory); } finally {
    if (previous === undefined) delete process.env.OPTIBOT_ARTICLES_DIR;
    else process.env.OPTIBOT_ARTICLES_DIR = previous;
    rmSync(directory, { recursive: true, force: true });
  }
}
function citation(annotation: Record<string, unknown>) {
  const map = new Map<string, CitationItem>();
  normalizeCitationFromAnnotation(annotation, map);
  return [...map.values()][0];
}

test("uses actual Markdown title and URL, with lazy caching", () => fixture(directory => {
  const annotation = { type: "file_citation", file_name: "123-api-guide.md" };
  const result = citation(annotation);
  assert.equal(result.title, "API & SSO Guide");
  assert.equal(result.uri, "https://support.example.com/articles/123-Real-Case");
  writeFileSync(join(directory, "123-api-guide.md"), "# Changed\nArticle URL: https://changed.example.com");
  assert.deepEqual(citation(annotation), result);
}));

test("unknown filenames and annotation paths never resolve to a local source", () => fixture(directory => {
  for (const file_name of ["unknown.md", "123-API-guide.md", "../123-api-guide.md", join(directory, "123-api-guide.md"), "sub/123-api-guide.md"]) {
    assert.equal(citation({ type: "file_citation", file_name }).uri, undefined);
  }
  process.env.OPTIBOT_ARTICLES_DIR = join(directory, "missing");
  assert.equal(citation({ type: "file_citation", file_name: "123-api-guide.md" }).uri, undefined);
}));

test("explicit validated metadata wins; unsafe metadata falls back to scraped URL", () => fixture(() => {
  const base = { type: "file_citation", file_name: "123-api-guide.md" };
  const explicit = citation({ ...base, custom_metadata: { title: "Official title", source_url: "https://official.example.com/source" } });
  assert.equal(explicit.title, "Official title");
  assert.equal(explicit.uri, "https://official.example.com/source");
  for (const url of ["javascript:alert(1)", "data:text/html,evil", "file:///etc/passwd", "https://", "//evil.example.com"]) {
    assert.equal(citation({ ...base, custom_metadata: { url } }).uri, "https://support.example.com/articles/123-Real-Case");
    assert.equal(citation({ type: "url_citation", url }).uri, undefined);
    assert.equal(citation({ type: "file_citation", document_uri: url }).uri, undefined);
  }
  assert.equal(citation({ ...base, custom_metadata: [{ key: "url", value: "https://unverified.example.com" }] }).uri, "https://support.example.com/articles/123-Real-Case");
}));

test("unsafe scraped URLs are also rejected", () => fixture(directory => {
  writeFileSync(join(directory, "bad.md"), "# Bad source\nArticle URL: javascript:alert(1)\n");
  assert.equal(citation({ type: "file_citation", file_name: "bad.md" }).uri, undefined);
}));

test("step extraction preserves deduplication, page separation, IDs and excerpt cleanup", () => fixture(() => {
  const map = new Map<string, CitationItem>();
  const ann = { type: "file_citation", file_name: "123-api-guide.md", page_number: 2, source: "# **Read** [docs](https://example.com) ![image](image.png) " + "x".repeat(200) };
  normalizeCitationFromAnnotation(ann, map);
  collectCitationsFromSteps([null, {}, { type: "model_output", content: [null, { type: "text", annotations: [null, ann, { ...ann, page_number: 3 }, { type: "url_citation", url: "https://example.com", title: "Docs" }, { type: "url_citation", url: "https://example.com", title: "docs" }] }] }], map);
  assert.equal(map.size, 3);
  const items = [...map.values()];
  assert.deepEqual(items.map(item => item.id), ["cit-1", "cit-2", "cit-3"]);
  assert.equal(items[0].excerpt?.length, 180);
  assert.ok(items[0].excerpt?.startsWith("Read docs x"));
  assert.ok(items[0].excerpt?.endsWith("..."));
  collectCitationsFromSteps(undefined, map);
  assert.equal(map.size, 3);
}));
