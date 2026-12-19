import { readdirSync, readFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";

export interface CitationItem {
  id: string;
  title: string;
  source?: string;
  uri?: string;
  pageNumber?: number;
  excerpt?: string;
}

interface Article { title?: string; url?: string }
let cachedDirectory: string | undefined;
let cachedArticles = new Map<string, Article>();

function httpUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || !/^https?:\/\//i.test(value.trim())) return undefined;
  const trimmed = value.trim();
  try {
    const parsed = new URL(trimmed);
    return (parsed.protocol === "https:" || parsed.protocol === "http:") && parsed.hostname ? trimmed : undefined;
  } catch { return undefined; }
}

// Only directory entries supply filesystem paths; annotation filenames are map keys.
function articles(): Map<string, Article> {
  const directory = resolve(process.env.OPTIBOT_ARTICLES_DIR || fileURLToPath(new URL("../data/articles/", import.meta.url)));
  if (directory === cachedDirectory) return cachedArticles;
  const result = new Map<string, Article>();
  try {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
      try {
        const markdown = readFileSync(join(directory, entry.name), "utf8");
        const title = /^#\s+(.+?)\s*#*\s*$/m.exec(markdown)?.[1]?.trim();
        const url = httpUrl(/^Article URL:[ \t]*(.+)$/m.exec(markdown)?.[1]);
        result.set(entry.name, { title, url });
      } catch { /* Unreadable articles do not prevent citation extraction. */ }
    }
  } catch { /* Deployments may omit the scraped articles directory. */ }
  cachedDirectory = directory;
  cachedArticles = result;
  return result;
}

export function normalizeCitationFromAnnotation(ann: Record<string, unknown>, existingMap: Map<string, CitationItem>): void {
  const annType = typeof ann.type === "string" ? ann.type : "";
  const isFileCitation = annType === "file_citation" || Boolean(ann.file_name ||
    (typeof ann.document_uri === "string" && ann.document_uri.startsWith("fileSearchStores/")));
  if (isFileCitation) {
    // Preserve the existing object metadata contract; do not guess array schemas.
    const meta = ann.custom_metadata && typeof ann.custom_metadata === "object" && !Array.isArray(ann.custom_metadata)
      ? ann.custom_metadata as Record<string, unknown> : undefined;
    const metaTitle = [meta?.title, meta?.article_title, meta?.document_title]
      .find((value): value is string => typeof value === "string" && Boolean(value.trim()))?.trim();
    const fileName = typeof ann.file_name === "string" && ann.file_name ? ann.file_name : undefined;
    const article = fileName ? articles().get(fileName) : undefined;
    const title = metaTitle || article?.title || (fileName ? formatTitleFromFilename(fileName) : "OptiSigns Documentation");
    const uri = httpUrl(meta?.url) || httpUrl(meta?.source_url) || httpUrl(ann.document_uri) || article?.url;
    const pageNumber = typeof ann.page_number === "number" ? ann.page_number : undefined;
    const excerpt = cleanExcerpt(typeof ann.source === "string" ? ann.source : undefined);
    const dedupKey = `${title.toLowerCase()}::${fileName || uri || ""}::${pageNumber ?? ""}`;
    if (!existingMap.has(dedupKey)) {
      existingMap.set(dedupKey, { id: `cit-${existingMap.size + 1}`, title, source: fileName, uri, pageNumber, excerpt });
    }
  } else if (annType === "url_citation") {
    const url = httpUrl(ann.url);
    const title = (typeof ann.title === "string" && ann.title.trim()) || url || "OptiSigns Documentation";
    const dedupKey = `${title.toLowerCase()}::${url || ""}`;
    if (!existingMap.has(dedupKey)) {
      existingMap.set(dedupKey, { id: `cit-${existingMap.size + 1}`, title, uri: url });
    }
  }
}

const SMALL_WORDS = new Set(["a", "an", "and", "as", "at", "by", "for", "in", "of", "on", "or", "the", "to", "with"]);

function formatTitleFromFilename(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "OptiSigns Documentation";
  const lastSegment = trimmed.includes("/") ? trimmed.split("/").pop() || trimmed : trimmed;
  // Convert Zendesk-style "<id>-some-article-slug.md" into readable Title Case
  const withoutExt = lastSegment.replace(/\.(md|txt|pdf|html?)$/i, "");
  const withoutNumericPrefix = withoutExt.replace(/^\d+-/, "");
  if (!withoutNumericPrefix.includes("-") && !withoutNumericPrefix.includes("_")) {
    return withoutNumericPrefix || lastSegment;
  }
  const words = withoutNumericPrefix.split(/[-_]+/).filter(Boolean);
  if (words.length === 0) return lastSegment;
  return words
    .map((w, idx) => {
      const lower = w.toLowerCase();
      if (idx > 0 && SMALL_WORDS.has(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ");
}

function cleanExcerpt(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const plain = raw
    .replace(/!\[[^\]]*\]\([^)]+\)/g, "") // strip markdown images
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1") // unwrap markdown links
    .replace(/[#*_`>~-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!plain) return undefined;
  return plain.length > 180 ? `${plain.slice(0, 177)}...` : plain;
}

export function collectCitationsFromSteps(steps: unknown[] | undefined, existingMap: Map<string, CitationItem>): void {
  if (!Array.isArray(steps)) return;
  for (const step of steps) {
    if (!step || typeof step !== "object") continue;
    const typedStep = step as Record<string, unknown>;
    if (typedStep.type === "model_output" && Array.isArray(typedStep.content)) {
      for (const block of typedStep.content) {
        if (!block || typeof block !== "object") continue;
        const typedBlock = block as Record<string, unknown>;
        if (typedBlock.type === "text" && Array.isArray(typedBlock.annotations)) {
          for (const ann of typedBlock.annotations) {
            if (ann && typeof ann === "object") {
              normalizeCitationFromAnnotation(ann as Record<string, unknown>, existingMap);
            }
          }
        }
      }
    }
  }
}



