"""Upload Markdown to Gemini File Search Stores and checkpoint progress."""
import argparse
import io
import json
import logging
import os
from pathlib import Path
import re
import time

from scraper import digest, save_json

LOG = logging.getLogger(__name__)
CHUNK_SIZE = 512
CHUNK_OVERLAP = 256
STRATEGY_VERSION = "gemini-whitespace-512-256-v1"


def estimate_chunks(token_count, size=CHUNK_SIZE, overlap=CHUNK_OVERLAP):
    """Sliding-window estimate, not an observed backend count."""
    if token_count < 0 or size <= 0 or not 0 <= overlap < size:
        raise ValueError("Require nonnegative tokens and 0 <= overlap < size")
    if token_count == 0:
        return 0
    remaining = max(0, token_count - size)
    stride = size - overlap
    return 1 + (remaining + stride - 1) // stride


def count_tokens(text):
    """Google's whitespace chunker defines tokens as whitespace-separated words."""
    return len(text.split())


def wait_for_indexing(client, operation, timeout=600):
    deadline = time.monotonic() + timeout
    while True:
        if operation.done:
            if operation.error:
                raise RuntimeError(f"Gemini indexing failed: {operation.error}")
            if not operation.response or not operation.response.document_name:
                raise RuntimeError("Gemini indexing completed without a document name")
            return operation.response.document_name
        if time.monotonic() >= deadline:
            raise TimeoutError("Indexing timed out; pending file is checkpointed")
        time.sleep(2)
        operation = client.operations.get(operation)


def detach(client, document_name):
    try:
        client.file_search_stores.documents.delete(name=document_name, config={"force": True})
    except Exception as error:
        if getattr(error, "code", None) != 404:
            raise


def load_settings():
    """Prefer environment credentials; fall back to the optional dotenv file."""
    from dotenv import dotenv_values
    settings = dotenv_values(os.environ.get("ENV_FILE", ".env.local"), interpolate=False)
    key_names = ("GEMINI_API_KEY", "GOOGLE_API_KEY", "API_KEY")
    key = next((os.environ[name] for name in key_names if os.environ.get(name)), None)
    if not key:
        key = next((settings[name] for name in key_names if settings.get(name)), None)
    store = os.environ.get("GEMINI_FILE_SEARCH_STORE") or settings.get("GEMINI_FILE_SEARCH_STORE")
    return key, store


def run(articles=Path("data/articles"), state_path=Path("data/gemini_upload_state.json"), client=None, files=None):
    articles, state_path = Path(articles), Path(state_path)
    files = sorted(articles.glob("*.md")) if files is None else [Path(path) for path in files]
    prepared = []
    for path in files:
        text = path.read_text(encoding="utf-8")
        if not re.search(r"^Article URL: https://\S+$", text, re.MULTILINE):
            raise ValueError(f"{path}: missing Article URL")
        prepared.append((path, text, estimate_chunks(count_tokens(text))))
    state = json.loads(state_path.read_text(encoding="utf-8")) if state_path.exists() else {"provider": "gemini", "articles": {}}
    if state.get("provider") != "gemini":
        raise ValueError("State belongs to another provider or schema; use separate Gemini state")
    if not files:
        counts = dict(files_embedded=0, estimated_chunks_embedded=0, source_files=0,
                      estimated_total_chunks=sum(r.get("estimated_chunks", 0) for r in state["articles"].values()),
                      chunk_count_is_estimate=True)
        save_json(state_path.with_name("last_upload.json"), counts)
        LOG.info("uploader %s", json.dumps(counts))
        return counts
    key, configured_store = load_settings()
    if configured_store and state.get("store") and configured_store != state["store"]:
        raise ValueError("Configured store differs from saved upload state")
    if client is None:
        from google import genai
        if not key:
            raise ValueError("Set GEMINI_API_KEY, GOOGLE_API_KEY or API_KEY in environment or .env.local")
        client = genai.Client(api_key=key)
    if not state.get("store"):
        state["store"] = configured_store or client.file_search_stores.create(config={"display_name": "OptiBot knowledge base"}).name
        save_json(state_path, state)
    store_id = state["store"]
    counts = dict(files_embedded=0, estimated_chunks_embedded=0, source_files=len(files))
    for path, text, estimated in prepared:
        record = state["articles"].setdefault(path.name, {"obsolete": []})
        fingerprint = digest(STRATEGY_VERSION + text)
        for document_name in list(record["obsolete"]):
            detach(client, document_name)
            record["obsolete"].remove(document_name)
            save_json(state_path, state)
        pending = record.get("pending")
        operation = None
        if pending:
            from google.genai import types
            operation = types.UploadToFileSearchStoreOperation.model_validate(pending["operation"])
        if pending and pending["sha256"] != fingerprint:
            # Settle the old operation before deleting its document to avoid orphans.
            document_name = wait_for_indexing(client, operation)
            detach(client, document_name)
            del record["pending"]
            save_json(state_path, state)
            pending = None
        if not pending:
            operation = client.file_search_stores.upload_to_file_search_store(
                file=io.BytesIO(text.encode("utf-8")), file_search_store_name=store_id,
                config={"display_name": path.name, "mime_type": "text/markdown",
                        "chunking_config": {"white_space_config": {
                            "max_tokens_per_chunk": CHUNK_SIZE, "max_overlap_tokens": CHUNK_OVERLAP}}})
            pending = {"operation": operation.model_dump(mode="json", exclude_none=True), "sha256": fingerprint}
            record["pending"] = pending
            save_json(state_path, state)
        document_name = wait_for_indexing(client, operation)
        if record.get("document_name"):
            record["obsolete"].append(record["document_name"])
        record.update(document_name=document_name, sha256=fingerprint, estimated_chunks=estimated)
        del record["pending"]
        save_json(state_path, state)
        for document_name in list(record["obsolete"]):
            detach(client, document_name)
            record["obsolete"].remove(document_name)
            save_json(state_path, state)
        counts["files_embedded"] += 1
        counts["estimated_chunks_embedded"] += estimated
    counts["estimated_total_chunks"] = sum(r.get("estimated_chunks", 0) for r in state["articles"].values())
    counts["chunk_count_is_estimate"] = True
    save_json(state_path.with_name("last_upload.json"), counts)
    LOG.info("uploader store=%s %s", store_id, json.dumps(counts))
    return counts


def cli():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--articles", type=Path, default=Path("data/articles"),
                        help="Directory containing Markdown files to upload")
    parser.add_argument("--state", type=Path, default=Path("data/upload_state.json"),
                        help="Upload checkpoint")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    return run(articles=args.articles, state_path=args.state)


if __name__ == "__main__":
    cli()
