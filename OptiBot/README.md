# OptiBot

OptiSigns documentation chat with a React frontend and an Express backend that calls Gemini File Search.

## Local setup

Use Node.js 24 LTS. From `D:\Application\OptiBot` in PowerShell:

```powershell
npm.cmd install
Copy-Item .env.example .env.local
# Edit .env.local and set GEMINI_API_KEY to your project key.
npm.cmd run dev
```

Open `http://localhost:3000` (or the configured `PORT`). `npm.cmd` avoids PowerShell execution-policy issues with `npm.ps1`; other shells can use `npm`.

The key stays on the server. It must have access to the configured File Search store. Model availability and access depend on your Google project; they have not been verified with live API calls.

## Configuration

On backend startup, `config.ts` loads files relative to the OptiBot app directory, regardless of the shell's working directory. Precedence, highest first:

1. Existing process environment, including deployment-injected secrets.
2. `OptiBot/.env.local`.
3. `OptiBot/.env`.

Loading never overrides an existing value, even an empty string. Missing files are optional. The ingestion project's parent-directory `.env` is not loaded by this app. Restart the backend after changing configuration.

| Variable | Purpose / default |
| --- | --- |
| `GEMINI_API_KEY` | Required server-side API key. |
| `GEMINI_MODEL` | Defaults to `gemini-3.5-flash-lite`. |
| `GEMINI_FILE_SEARCH_STORE` | Defaults to `fileSearchStores/optibot-knowledge-base-5nmkajl3r1g1`. |
| `PORT` | Backend port; defaults to `3000`. |
| `OPTIBOT_ARTICLES_DIR` | Optional article URL lookup directory; defaults to `../data/articles` relative to the app. Use an absolute path for a deployment override. |

Model and store values are trimmed. Blank or whitespace-only values use the defaults above, without falling through to a lower-priority file.

`GET /api/health` reports whether a nonblank key is present. A successful response does **not** validate the key, model availability, store access, quota, or successful chat completion.

Citation article URL lookup uses the ingestion Markdown directory [`../data/articles`](../data/articles), resolved relative to the app. Keep those files available with their `Article URL:` metadata when deploying if you need local URL lookup. This directory is separate from the remote File Search store.

The article lookup is cached on first use; restart the backend after changing local article titles or URLs. Unknown files remain citations without invented links.

## Build and run

```powershell
npm.cmd run build
$env:NODE_ENV = "production"
npm.cmd start
```

Chat requires the Express backend and its `/api` routes. `npm.cmd run preview` serves only the Vite frontend build; Vite preview alone is insufficient for chat.

## Offline validation

```powershell
npm.cmd test
npm.cmd run lint
```

The tests use Node's built-in test runner with `tsx`; no live Gemini calls are made. Configuration regression tests copy only configuration source into temporary app fixtures with synthetic environment files and a separate working directory. They do not load or modify developer credential files. To run only these tests:

```powershell
node --import tsx --test tests/config.test.ts
```
