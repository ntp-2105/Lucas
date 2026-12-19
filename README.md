# OptiBot

Scrape OptiSigns support articles, upload them to Gemini File Search, and use OptiBot to answer questions from the documentation.

## Setup

Use Python 3.10+ and a Gemini API key. Run these commands in PowerShell from the repository root:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

OS environment values take priority over the uploader's optional `.env.local` configuration. These instructions supply credentials through the OS environment.

For assistant setup and startup, see [OptiBot instructions](OptiBot/README.md).
## How to run locally

Run the commands below in PowerShell from the repository root. For the Python commands, complete [Setup](#setup) first. Docker only requires Docker installed and running with Linux containers.

### Configure Gemini credentials

The uploader, full pipeline, and Docker container need a Gemini API key. Set these variables in each new PowerShell session:

```powershell
$env:GEMINI_API_KEY = "YOUR_GEMINI_API_KEY"
# Optional: reuse an existing File Search store.
# $env:GEMINI_FILE_SEARCH_STORE = "fileSearchStores/YOUR_STORE"
```

If no store is configured or saved in the upload checkpoint, the uploader creates one and saves its name. When reusing a checkpoint, any configured store must match the saved store.

### Run scraper.py: download articles

```powershell
.\.venv\Scripts\python.exe scraper.py --output data/articles --limit 30
```

This downloads support articles as Markdown into `data/articles` without uploading them. The scraper does not need a Gemini API key. Omit `--limit 30` to scrape all available articles; the default minimum is 30 articles.

### Run uploader.py: upload downloaded articles

After the scraper succeeds, run:

```powershell
.\.venv\Scripts\python.exe uploader.py --articles data/articles --state data/upload_state.json
```

This uploads every Markdown file in the selected directory to Gemini File Search, including files uploaded in a previous run. It saves the store and upload history in `data/upload_state.json`, and results in `data/last_upload.json`.

### Run main.py: scrape and upload in one command

```powershell
.\.venv\Scripts\python.exe main.py --limit 30
```

This scrapes articles into `data/articles`, then uploads new or changed articles using `data/upload_state.json`. It stops if scraping fails and skips unchanged articles already recorded as successfully uploaded. Omit `--limit 30` to process all available articles.

Keep `data/` between runs to preserve articles and upload checkpoints. Run one ingestion process at a time. The commands above share the same checkpoint, so you can switch from the standalone scripts to `main.py` without losing upload history.

### Build and run Dockerfile locally

Build the image from the root `Dockerfile` and create a volume for persistent data:

```powershell
docker build -t optibot-ingestion .
docker volume create optibot-data
```

With the Gemini environment variables set as shown above, run:

```powershell
docker run --rm --name optibot-ingestion `
  --env GEMINI_API_KEY `
  --env GEMINI_FILE_SEARCH_STORE `
  --mount type=volume,source=optibot-data,target=/app/data `
  optibot-ingestion --limit 30
```

The container runs `python main.py`, then exits. Omit `--limit 30` to process all available articles. Credentials come from the current PowerShell environment; local `.env.local` files are not included in the image.

The named volume preserves articles, `upload_state.json`, and `last_upload.json` after `--rm` removes the container. Reuse the same volume for subsequent runs and run only one ingestion container at a time. This volume is separate from the host's `data/` directory, so Docker and the Python commands above keep separate checkpoints.

This container runs the ingestion job. For the assistant, follow the [OptiBot instructions](OptiBot/README.md).

## File Search Store chunking strategy

`uploader.py` uploads each complete Markdown article as a separate document. Gemini File Search handles chunking and indexing using the upload's `chunking_config.white_space_config`:

| Setting | Value | Purpose |
| --- | --- | --- |
| `max_tokens_per_chunk` | `512` | Maximum chunk size for whitespace-based splitting. |
| `max_overlap_tokens` | `256` | Overlap between adjacent chunks, configured at 50% of the maximum chunk size. |

The overlap keeps nearby context available when an instruction or explanation crosses a chunk boundary. It also repeats text across chunks, increasing the amount of content indexed. This configuration uses whitespace-based splitting; the uploader does not explicitly split articles at Markdown headings or code blocks.

For a simple sliding-window illustration, the first chunk covers words 1–512, the next covers 257–768, and the next covers 513–1024. Actual service parsing and chunk boundaries may differ.

The uploader counts whitespace-separated words locally with `text.split()` and estimates chunks for each nonempty article as:

```text
1 + ceil(max(0, word_count - 512) / 256)
```

For example, a 1,000-word article has an estimated 3 chunks. Logs and `data/last_upload.json` report `estimated_chunks_embedded` for successful uploads in the current run and `estimated_total_chunks` across documents tracked in the checkpoint. These are local estimates, not counts returned by File Search, and do not include unrelated documents in the same store.

## Link to daily job logs

The deployed Azure Container Apps job `optibot-ingestion` is scheduled to start **daily at 11:00 UTC (18:00 Bangkok time, UTC+7)**. Its current cron expression is `0 11 * * *`. This is the scheduled start time; completion time depends on scraping and uploading.

The deployment script defaults to `0 23 * * *` (23:00 UTC / 06:00 Bangkok time the next day); the current deployment overrides this with `CRON_EXPRESSION='0 11 * * *'`.

[View logs for the latest execution](https://optibotxpyxffltyuitw.blob.core.windows.net/insights-logs-containerappconsolelogs/resourceId=/SUBSCRIPTIONS/13C0709C-B27D-4AC4-ADEB-1654663CDADF/RESOURCEGROUPS/RG-OPTIBOT/PROVIDERS/MICROSOFT.APP/MANAGEDENVIRONMENTS/OPTIBOT-ENV/y=2026/m=12/d=19/h=12/m=00/PT1H.json)

[Local copy of the latest execution logs](evidences/PT1H.json)

[View daily job console logs](https://optibotxpyxffltyuitw.blob.core.windows.net/insights-logs-containerappconsolelogs?restype=container&comp=list)

Public access allows listing and downloading the log files without signing in. The link returns an XML listing of blobs organized by resource and UTC date/time.

To download a log file:

1. Open the log listing above.
2. Copy the complete file path inside a `<Name>...</Name>` element.
3. Replace `<copied-path>` in the URL below with that path. Or remove the listing query string (`?restype=container&comp=list`) of the current URL.
4. Open the resulting URL in your browser.

```text
https://optibotxpyxffltyuitw.blob.core.windows.net/insights-logs-containerappconsolelogs/<copied-path>
```

## Screenshot of assistant answering a sample question

![OptiBot answering “How do I add a YouTube video?” with instructions and a cited support article](evidences/Screenshot.png)
