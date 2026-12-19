import { config } from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const APP_ROOT = path.dirname(fileURLToPath(import.meta.url));

/** Injected values win, then .env.local, then .env. Missing files are optional. */
export function loadEnvironment(appRoot = APP_ROOT, environment: NodeJS.ProcessEnv = process.env): void {
  for (const filename of [".env.local", ".env"]) {
    const result = config({ path: path.join(appRoot, filename), processEnv: environment, override: false, quiet: true });
    if (result.error && (result.error as NodeJS.ErrnoException).code !== "ENOENT") throw result.error;
  }
}

export function getConfiguration(environment: NodeJS.ProcessEnv = process.env) {
  return {
    MODEL_NAME: environment.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite",
    OPTIBOT_FILE_SEARCH_STORE: environment.GEMINI_FILE_SEARCH_STORE?.trim() || "fileSearchStores/optibot-knowledge-base-5nmkajl3r1g1",
  };
}

loadEnvironment();
export const { MODEL_NAME, OPTIBOT_FILE_SEARCH_STORE } = getConfiguration();
