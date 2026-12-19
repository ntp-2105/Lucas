"""Fetch Zendesk articles as Markdown; network access only inside run()."""
import argparse
import hashlib
import json
import logging
from itertools import islice
import os
from pathlib import Path
import re
from urllib.parse import urlparse

from bs4 import BeautifulSoup
from markdownify import markdownify
import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

LOG = logging.getLogger(__name__)
BASE = "https://support.optisigns.com"


def save_json(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(value, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    os.replace(temporary, path)


def digest(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def render_article(article):
    """Keep relative hrefs, headings and fenced code; strip non-content elements."""
    soup = BeautifulSoup(article["body"], "html.parser")
    for element in soup.select("script, style, nav, aside, footer, iframe, .advertisement, .ads"):
        element.decompose()
    body = markdownify(str(soup), heading_style="ATX", strip=["div", "span"]).strip()
    title = " ".join(article["title"].split())
    url = article["html_url"]
    if urlparse(url).scheme != "https" or urlparse(url).hostname != "support.optisigns.com":
        raise ValueError("Unexpected article URL")
    return f"# {title}\n\nArticle URL: {url}\n\n{body}\n"


def article_filename(article):
    slug = re.sub(r"[^a-z0-9]+", "-", article["title"].lower()).strip("-")[:100] or "article"
    return f"{int(article['id'])}-{slug}.md"


def make_session():
    session = requests.Session()
    retry = Retry(total=4, backoff_factor=1, status_forcelist=[429, 500, 502, 503, 504], allowed_methods=["GET"])
    session.mount("https://", HTTPAdapter(max_retries=retry))
    session.headers["User-Agent"] = "OptiBotArticleIngestion/1.0"
    return session


def fetch_articles(session, locale="en-us"):
    if not re.fullmatch(r"[a-z]{2,3}(?:-[a-z0-9]+)*", locale):
        raise ValueError("Invalid locale")
    url = f"{BASE}/api/v2/help_center/{locale}/articles.json?per_page=100"
    seen_pages = set()
    while url:
        parsed = urlparse(url)
        if parsed.scheme != "https" or parsed.hostname != "support.optisigns.com":
            raise ValueError("Unexpected pagination host")
        if url in seen_pages:
            raise ValueError("Pagination loop")
        seen_pages.add(url)
        response = session.get(url, timeout=30)
        response.raise_for_status()
        payload = response.json()
        for article in payload["articles"]:
            if article.get("draft") or not article.get("body"):
                continue
            yield article
        url = payload.get("next_page")


def run(output=Path("data/articles"), session=None, articles=None, minimum=30, limit=None):
    """Fetch and write articles, requiring minimum >= 30 before changing files."""
    if isinstance(minimum, bool) or not isinstance(minimum, int) or minimum < 30:
        raise ValueError("minimum must be an integer >= 30")
    if limit is not None and (isinstance(limit, bool) or not isinstance(limit, int) or limit < minimum):
        raise ValueError("limit must be an integer at least minimum")
    output = Path(output)

    def collect(stream):
        return list(islice(stream, limit)) if limit is not None else list(stream)

    if articles is not None:
        articles = collect(articles)
    elif session is None:
        with make_session() as owned_session:
            articles = collect(fetch_articles(owned_session))
    else:
        articles = collect(fetch_articles(session))
    if len(articles) < minimum:
        raise ValueError(f"Expected at least {minimum} articles, received {len(articles)}")
    prepared = [(article, render_article(article)) for article in articles]
    output.mkdir(parents=True, exist_ok=True)
    manifest_path = output / "manifest.json"
    previous = json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.exists() else {}
    manifest = {}
    records = []
    for article, text in prepared:
        key = str(article["id"])
        # Reuse the local filename across title changes, without comparing content.
        filename = previous.get(key, {}).get("filename", article_filename(article))
        target = output / filename
        temporary = target.with_suffix(".md.tmp")
        temporary.write_text(text, encoding="utf-8")
        os.replace(temporary, target)
        record = dict(filename=filename, sha256=digest(text), url=article["html_url"],
                      updated_at=article.get("updated_at"))
        manifest[key] = record
        records.append(record)
    save_json(manifest_path, manifest)
    return records


def cli():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", "--articles", type=Path, default=Path("data/articles"),
                        help="Directory for scraped Markdown files")
    parser.add_argument("--minimum", type=int, default=30, help="Required article count >= 30")
    parser.add_argument("--limit", type=int, help="Maximum articles to fetch; must be at least minimum")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    return run(output=args.output, minimum=args.minimum, limit=args.limit)


if __name__ == "__main__":
    cli()
