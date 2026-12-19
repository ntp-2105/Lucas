import { config } from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const APP_ROOT = path.dirname(fileURLToPath(import.meta.url));

/** Injected values win, then .env.local. The file is optional. */
export function loadEnvironment(appRoot = APP_ROOT, environment: NodeJS.ProcessEnv = process.env): void {
  for (const filename of [".env.local"]) {
    const result = config({ path: path.join(appRoot, filename), processEnv: environment, override: false, quiet: true });
    if (result.error && (result.error as NodeJS.ErrnoException).code !== "ENOENT") throw result.error;
  }
}

export function getConfiguration(environment: NodeJS.ProcessEnv = process.env) {
  return {
    FRONTEND_PORT: parsePort(environment.FRONTEND_PORT, 3000),
    BACKEND_PORT: parsePort(environment.BACKEND_PORT, 3100),
    MODEL_NAME: environment.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite",
    OPTIBOT_FILE_SEARCH_STORE: environment.GEMINI_FILE_SEARCH_STORE?.trim() || "fileSearchStores/optibot-knowledge-base-5nmkajl3r1g1",
  };
}

function parsePort(value: string | undefined, fallback: number): number {
  if (!value?.trim()) return fallback;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid port ${JSON.stringify(value)}: expected an integer from 1 to 65535.`);
  }
  return port;
}

loadEnvironment();
export const { MODEL_NAME, OPTIBOT_FILE_SEARCH_STORE, FRONTEND_PORT, BACKEND_PORT } = getConfiguration();
