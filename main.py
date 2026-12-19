"""Run the Zendesk scraper followed by the Gemini uploader."""
import argparse
import json
import logging
from pathlib import Path

import scraper
import uploader

LOG = logging.getLogger(__name__)


def run(data_dir=Path("data"), minimum=30, limit=None, session=None, client=None,
        articles=None, state_path=None):
    """Scrape, detect changes and upload; stop if scraping fails."""
    data_dir = Path(data_dir)
    articles = Path(articles) if articles is not None else data_dir / "articles"
    state_path = Path(state_path) if state_path is not None else data_dir / "upload_state.json"
    results = {}
    records = scraper.run(articles, session=session, minimum=minimum, limit=limit)
    candidates = [articles / record["filename"] for record in records]
    state = json.loads(state_path.read_text(encoding="utf-8")) if state_path.exists() else {"provider": "gemini", "articles": {}}
    if state.get("provider") != "gemini":
        raise ValueError("State belongs to another provider or schema; use separate Gemini state")
    counts = dict(added=0, updated=0, skipped=0)
    changed = []
    seen = set()
    for path in candidates:
        if path.name in seen:
            continue
        seen.add(path.name)
        record = state["articles"].get(path.name, {})
        fingerprint = scraper.digest(uploader.STRATEGY_VERSION + path.read_text(encoding="utf-8"))
        unchanged = (record.get("sha256") == fingerprint
                     and record.get("document_name") and not record.get("pending"))
        status = "skipped" if unchanged else "updated" if record.get("sha256") else "added"
        counts[status] += 1
        if not unchanged:
            changed.append(path)
    results["articles"] = counts
    results["scraper"] = dict(counts)
    results["uploader"] = uploader.run(articles, state_path=state_path, client=client, files=changed)
    results["uploader"].update(counts)
    scraper.save_json(state_path.with_name("last_upload.json"), results["uploader"])
    LOG.info("pipeline %s", json.dumps(results))
    return results


def cli():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--articles", "--source", "--output", type=Path,
                        help="Markdown directory (default: data/articles)")
    parser.add_argument("--state", type=Path,
                        help="Upload checkpoint (default: data/upload_state.json)")
    parser.add_argument("--minimum", type=int, default=30, help="Required article count >= 30 (default: 30)")
    parser.add_argument("--limit", type=int, help="Optional cap; defaults to all public articles")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    return run(minimum=args.minimum, limit=args.limit,
               articles=args.articles, state_path=args.state)


if __name__ == "__main__":
    cli()
