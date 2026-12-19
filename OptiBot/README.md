# OptiBot

OptiSigns documentation chat with a React frontend and an Express backend that calls Gemini File Search.

## Local setup

Use Node.js 24 LTS. From `.\OptiBot` in PowerShell:

```powershell
npm.cmd install
Copy-Item .env.example .env.local
# Edit .env.local and set GEMINI_API_KEY to your project key.
```

Start the backend in one terminal:

```powershell
npm.cmd start
```

Start the frontend in another terminal, also in `.\OptiBot`:

```powershell
npm.cmd run dev
```

Open the frontend at `http://localhost:3000`. The backend runs separately at `http://localhost:3100`; the frontend proxies `/api` requests to it, including streaming chat. Both modes use these defaults and fail if the requested port is occupied instead of silently choosing another port.

The key stays on the server. It must have access to the configured File Search store. Model availability and access depend on your Google project; they have not been verified with live API calls.

## Configuration

On frontend and backend startup, `config.ts` loads files relative to the OptiBot app directory, regardless of the shell's working directory. Precedence, highest first:

1. Existing process environment, including deployment-injected secrets.
2. `OptiBot/.env.local`.

Loading never overrides an existing value, even an empty string. The file is optional. The ingestion project's parent-directory `.env.local` is not loaded by this app. Restart the relevant process after changing configuration.

| Variable | Purpose / default |
| --- | --- |
| `GEMINI_API_KEY` | Required server-side API key. |
| `GEMINI_MODEL` | Defaults to `gemini-3.5-flash-lite`. |
| `GEMINI_FILE_SEARCH_STORE` | Defaults to `fileSearchStores/optibot-knowledge-base-5nmkajl3r1g1`. |
| `FRONTEND_PORT` | Frontend port; defaults to `3000`. |
| `BACKEND_PORT` | Backend port; defaults to `3100`. |
| `OPTIBOT_ARTICLES_DIR` | Optional article URL lookup directory; defaults to `../data/articles` relative to the app. Use an absolute path for a deployment override. |

Model and store values are trimmed. Blank or whitespace-only values use the defaults above.

Override ports in `OptiBot/.env.local`, then restart:

```dotenv
FRONTEND_PORT=4000
BACKEND_PORT=4100
```

Existing process variables take precedence over `.env.local`; remove duplicate port entries from the process environment to use file values. Blank ports use defaults; invalid ports fail startup. The frontend and backend must use different ports when running together.

`GET /api/health` reports whether a nonblank key is present. A successful response does **not** validate the key, model availability, store access, quota, or successful chat completion.

Citation article URL lookup uses the ingestion Markdown directory [`../data/articles`](../data/articles), resolved relative to the app. Keep those files available with their `Article URL:` metadata when deploying if you need local URL lookup. This directory is separate from the remote File Search store.

The article lookup is cached on first use; restart the backend after changing local article titles or URLs. Unknown files remain citations without invented links.
