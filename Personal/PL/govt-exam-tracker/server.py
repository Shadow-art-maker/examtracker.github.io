#!/usr/bin/env python3
"""
FormTrack Local Server & Govt Exam Last Date Scanner
Zero external dependencies (Python 3 standard library only).

Serves the web UI at http://localhost:8765 and provides:
  GET  /api/health  -> Server health check
  POST /api/scan    -> Fetches a job portal (e.g. rojgarresult.com, sarkariresult.com,
                       freejobalert.com), discovers Latest Job / Online Form links,
                       inspects detail pages concurrently, and extracts structured
                       Start Date / Last Date / Fee Date / Total Posts.
"""

from __future__ import annotations

import concurrent.futures
import datetime as dt
import gzip
import html
import ipaddress
import json
import os
import re
import signal
import socket
import sys
import urllib.error
import urllib.parse
import urllib.request
import zlib
from html.parser import HTMLParser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Dict, List, Optional, Tuple

BASE_DIR = Path(__file__).resolve().parent


def parse_port(raw_value: Optional[str], fallback: int = 8765) -> int:
    try:
        port = int(str(raw_value or "").strip())
        if 1 <= port <= 65535:
            return port
    except ValueError:
        pass
    return fallback


DEFAULT_PORT = parse_port(os.environ.get("PORT"), 8765)

# Only serve public frontend files (prevents exposing server.py, .gitconfig, etc. on Render)
PUBLIC_STATIC_FILES = {
    "/": "index.html",
    "/index.html": "index.html",
    "/style.css": "style.css",
    "/app.js": "app.js",
    "/effects3d.js": "effects3d.js",
    "/favicon.svg": "favicon.svg",
}

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/131.0.0.0 Safari/537.36"
)

MONTH_MAP = {
    "jan": 1, "january": 1,
    "feb": 2, "february": 2,
    "mar": 3, "march": 3,
    "apr": 4, "april": 4,
    "may": 5,
    "jun": 6, "june": 6,
    "jul": 7, "july": 7,
    "aug": 8, "august": 8,
    "sep": 9, "sept": 9, "september": 9,
    "oct": 10, "october": 10,
    "nov": 11, "november": 11,
    "dec": 12, "december": 12,
}

# Skip obvious non-application-form links
SKIP_TEXT_PATTERNS = re.compile(
    r"\b("
    r"admit\s*card|hall\s*ticket|result|answer\s*key|syllabus|cut\s*off|"
    r"merit\s*list|score\s*card|privacy\s*policy|terms|contact\s*us|about\s*us|"
    r"disclaimer|telegram|whatsapp|youtube|instagram|facebook|twitter|"
    r"download\s*app|play\s*store|login|sign\s*in|home|back|more|view\s*all|"
    r"click\s*here|dmca|sitemap|certificate\s*verification|document\s*verification"
    r")\b",
    re.IGNORECASE,
)

JOB_HINT_PATTERNS = re.compile(
    r"\b("
    r"online\s*form|recruitment|vacancy|vacancies|apply|bharti|notification|"
    r"advt|constable|clerk|officer|po\b|je\b|tgt|pgt|prt|teacher|apprentice|"
    r"ssc|upsc|rrb|rrc|ibps|sbi|rbi|nta|bpssc|bpsc|upsssc|uppsc|mppsc|rpsc|"
    r"hssc|dsssb|army|navy|air\s*force|afcat|agniveer|police|court|engineer|"
    r"assistant|si\b|gd\b|mts|chsl|cgl|cpo|steno|nda|cds|capf|drdo|isro|lic|"
    r"exam\s*202\d|form\s*202\d|posts?"
    r")\b",
    re.IGNORECASE,
)


# ---------------------------------------------------------------------------
# Security: SSRF guard for user-provided URLs
# ---------------------------------------------------------------------------
def validate_public_url(raw_url: str) -> str:
    url = (raw_url or "").strip()
    if not url:
        raise ValueError("URL is empty.")
    if re.match(r"^[a-zA-Z][a-zA-Z0-9+.\-]*://", url):
        if not re.match(r"^https?://", url, re.IGNORECASE):
            raise ValueError("Only http:// and https:// URLs are allowed.")
    else:
        url = "https://" + url

    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("http", "https"):
        raise ValueError("Only http:// and https:// URLs are allowed.")
    host = parsed.hostname
    if not host:
        raise ValueError("URL has no valid hostname.")
    if host.lower() in ("localhost", "localhost.localdomain"):
        raise ValueError("Scanning local addresses is not allowed.")

    try:
        infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80))
    except socket.gaierror as exc:
        raise ValueError(f"Could not resolve hostname '{host}': {exc}") from exc

    for info in infos:
        ip_str = info[4][0]
        try:
            ip = ipaddress.ip_address(ip_str)
        except ValueError:
            continue
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            raise ValueError("Scanning private or internal network addresses is blocked.")

    return url


class _SafeRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Re-validates redirect targets so redirects cannot reach internal/metadata IPs."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        validate_public_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch_html(url: str, timeout: int = 12) -> Tuple[str, str]:
    opener = urllib.request.build_opener(_SafeRedirectHandler())
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "en-IN,en;q=0.9,hi;q=0.7",
            "Accept-Encoding": "gzip, deflate",
            "Connection": "close",
            "Upgrade-Insecure-Requests": "1",
        },
    )
    with opener.open(req, timeout=timeout) as resp:
        final_url = resp.geturl()
        raw = resp.read(2_500_000)  # cap at 2.5 MB
        encoding = (resp.headers.get("Content-Encoding") or "").lower()
        if "gzip" in encoding:
            try:
                raw = gzip.decompress(raw)
            except OSError:
                pass
        elif "deflate" in encoding:
            try:
                raw = zlib.decompress(raw)
            except zlib.error:
                try:
                    raw = zlib.decompress(raw, -zlib.MAX_WBITS)
                except zlib.error:
                    pass

        charset = resp.headers.get_content_charset() or "utf-8"
        try:
            text = raw.decode(charset, errors="replace")
        except LookupError:
            text = raw.decode("utf-8", errors="replace")
        return text, final_url


# ---------------------------------------------------------------------------
# HTML Parsing Helpers
# ---------------------------------------------------------------------------
class PageParser(HTMLParser):
    """Extracts links, visible text lines, and table rows from arbitrary HTML."""

    def __init__(self, base_url: str):
        super().__init__(convert_charrefs=True)
        self.base_url = base_url
        self._skip_depth = 0
        self._in_title = False
        self.page_title_parts: List[str] = []

        self._in_a = False
        self._a_href = ""
        self._a_text: List[str] = []
        self.links: List[Dict[str, str]] = []

        self._text_chunks: List[str] = []

        self._in_tr = False
        self._in_cell = False
        self._cell_parts: List[str] = []
        self._cell_links: List[str] = []
        self._row_cells: List[str] = []
        self._row_links: List[str] = []
        self.rows: List[Tuple[List[str], List[str]]] = []

    def handle_starttag(self, tag: str, attrs: List[Tuple[str, Optional[str]]]):
        tag = tag.lower()
        attr_dict = {k.lower(): (v or "") for k, v in attrs}

        if tag in ("script", "style", "noscript", "svg"):
            self._skip_depth += 1
            return
        if self._skip_depth:
            return

        if tag == "title":
            self._in_title = True

        if tag in ("br", "p", "div", "li", "h1", "h2", "h3", "h4", "tr", "td", "th", "section", "article"):
            self._text_chunks.append("\n")

        if tag == "a":
            href = attr_dict.get("href", "").strip()
            if href and not href.startswith(("#", "javascript:", "mailto:", "tel:")):
                self._in_a = True
                self._a_href = urllib.parse.urljoin(self.base_url, href)
                self._a_text = []
                if self._in_cell:
                    self._cell_links.append(self._a_href)

        if tag == "tr":
            self._in_tr = True
            self._row_cells = []
            self._row_links = []
        elif tag in ("td", "th") and self._in_tr:
            self._in_cell = True
            self._cell_parts = []
            self._cell_links = []

    def handle_endtag(self, tag: str):
        tag = tag.lower()
        if tag in ("script", "style", "noscript", "svg"):
            if self._skip_depth > 0:
                self._skip_depth -= 1
            return
        if self._skip_depth:
            return

        if tag == "title":
            self._in_title = False

        if tag == "a" and self._in_a:
            text = clean_ws(" ".join(self._a_text))
            if text:
                self.links.append({"text": text, "url": self._a_href})
            self._in_a = False
            self._a_href = ""
            self._a_text = []

        if tag in ("td", "th") and self._in_cell:
            cell_text = clean_ws(" ".join(self._cell_parts))
            if cell_text:
                self._row_cells.append(cell_text)
            self._row_links.extend(self._cell_links)
            self._in_cell = False
            self._cell_parts = []
            self._cell_links = []
        elif tag == "tr" and self._in_tr:
            if self._row_cells:
                self.rows.append((self._row_cells, self._row_links))
            self._in_tr = False

        if tag in ("p", "div", "li", "h1", "h2", "h3", "h4", "tr"):
            self._text_chunks.append("\n")

    def handle_data(self, data: str):
        if self._skip_depth:
            return
        if self._in_title:
            self.page_title_parts.append(data)
        self._text_chunks.append(data)
        if self._in_a:
            self._a_text.append(data)
        if self._in_cell:
            self._cell_parts.append(data)

    @property
    def page_title(self) -> str:
        return clean_ws(" ".join(self.page_title_parts))

    @property
    def lines(self) -> List[str]:
        raw = "".join(self._text_chunks)
        out = []
        for line in raw.splitlines():
            c = clean_ws(line)
            if c:
                out.append(c)
        return out


def clean_ws(text: str) -> str:
    return re.sub(r"\s+", " ", html.unescape(text or "")).strip()


# ---------------------------------------------------------------------------
# Date Extraction
# ---------------------------------------------------------------------------
def build_iso(year: int, month: int, day: int) -> Optional[str]:
    if year < 100:
        year += 2000
    if year < 2020 or year > 2035:
        return None
    try:
        return dt.date(year, month, day).isoformat()
    except ValueError:
        return None


def find_dates(text: str) -> List[Tuple[str, int, str]]:
    """Returns list of (iso_date, char_index, raw_match) sorted by position."""
    results: List[Tuple[str, int, str]] = []
    seen = set()

    def push(iso: Optional[str], idx: int, raw: str):
        if not iso:
            return
        key = (iso, idx)
        if key not in seen:
            seen.add(key)
            results.append((iso, idx, raw.strip()))

    # DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY, DD/MM/YY
    for m in re.finditer(r"\b(\d{1,2})\s*[\/\-.]\s*(\d{1,2})\s*[\/\-.]\s*(\d{2,4})\b", text):
        iso = build_iso(int(m.group(3)), int(m.group(2)), int(m.group(1)))
        push(iso, m.start(), m.group(0))

    # YYYY-MM-DD
    for m in re.finditer(r"\b(20[23]\d)-(\d{1,2})-(\d{1,2})\b", text):
        iso = build_iso(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        push(iso, m.start(), m.group(0))

    # DD Month YYYY (15 January 2027, 05th Dec 2026)
    for m in re.finditer(r"\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})[.,]?\s+(20[23]\d)\b", text):
        mo = MONTH_MAP.get(m.group(2).lower())
        if mo:
            push(build_iso(int(m.group(3)), mo, int(m.group(1))), m.start(), m.group(0))

    # Month DD, YYYY
    for m in re.finditer(r"\b([A-Za-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?[.,]?\s+(20[23]\d)\b", text):
        mo = MONTH_MAP.get(m.group(1).lower())
        if mo:
            push(build_iso(int(m.group(3)), mo, int(m.group(2))), m.start(), m.group(0))

    results.sort(key=lambda x: x[1])
    return results


def infer_category(title: str) -> str:
    t = title.lower()
    if re.search(r"\b(ssc|staff selection|cgl|chsl|mts|cpo|gd constable|steno)\b", t):
        return "SSC"
    if re.search(r"\b(upsc|ias|ips|cds|nda|capf|epfo|ese|civil services|cms)\b", t):
        return "UPSC"
    if re.search(r"\b(rrb|railway|ntpc|alp|group d|rpf|rrc|metro|dmrc|technician)\b", t):
        return "Railway"
    if re.search(r"\b(ibps|sbi|rbi|nabard|bank|po\b|clerk|pnb|bob|idbi|lic|niacl)\b", t):
        return "Banking"
    if re.search(r"\b(army|navy|air\s*force|afcat|agniveer|defence|defense|coast guard|drdo|isro|cisf|crpf|bsf|itbp|ssb)\b", t):
        return "Defence"
    if re.search(r"\b(police|constable|sub\s*inspector|\bsi\b|home guard|jail warder|excise|daroga)\b", t):
        return "Police"
    if re.search(r"\b(ctet|tet|uptet|htet|reet|kvs|nvs|dsssb|tgt|pgt|prt|teacher|teaching|emrs|ugc net|csir net)\b", t):
        return "Teaching"
    if re.search(r"\b(nta|jee|neet|cuet|gate|cat\b|clat|aiims|entrance|admission|scholarship)\b", t):
        return "NTA / Entrance"
    if re.search(r"\b(upsssc|uppsc|bpsc|mppsc|rpsc|hpsc|wbpsc|tnpsc|kpsc|mpsc|gpsc|ppsc|jpsc|ukpsc|opsc|appsc|tspsc|hssc|rsmsb|patwari|lekhpal|court|psc|state)\b", t):
        return "State Govt"
    return "Other"


def infer_org(title: str, fallback: str) -> str:
    checks = [
        ("SSC", r"\bssc\b"),
        ("UPSC", r"\bupsc\b"),
        ("Railway (RRB)", r"\b(rrb|rrc|rpf|railway)\b"),
        ("IBPS", r"\bibps\b"),
        ("SBI", r"\bsbi\b"),
        ("RBI", r"\brbi\b"),
        ("NTA", r"\bnta\b"),
        ("UPSSSC", r"\bupsssc\b"),
        ("UPPSC", r"\buppsc\b"),
        ("BPSC", r"\bbpsc\b"),
        ("MPPSC", r"\bmppsc\b"),
        ("RPSC", r"\brpsc\b"),
        ("HSSC", r"\bhssc\b"),
        ("DSSSB", r"\bdsssb\b"),
        ("Indian Army", r"\b(indian army|join indian army)\b"),
        ("Indian Navy", r"\bindian navy\b"),
        ("Indian Air Force", r"\b(air\s*force|afcat)\b"),
        ("DRDO", r"\bdrdo\b"),
        ("ISRO", r"\bisro\b"),
        ("UP Police", r"\bup police\b"),
        ("Delhi Police", r"\bdelhi police\b"),
        ("LIC", r"\blic\b"),
    ]
    for label, pat in checks:
        if re.search(pat, title, re.IGNORECASE):
            return label
    return fallback


# ---------------------------------------------------------------------------
# Detail Page & Listing Extraction
# ---------------------------------------------------------------------------
def extract_detail_metadata(html_text: str, page_url: str, fallback_title: str, source_host: str) -> Optional[Dict]:
    parser = PageParser(page_url)
    parser.feed(html_text)

    title = clean_ws(fallback_title or parser.page_title)
    title = re.sub(r"\s*[-|–]\s*(rojgar\s*result|sarkari\s*result|free\s*job\s*alert|sarkari\s*naukri).*$", "", title, flags=re.IGNORECASE).strip()
    if len(title) < 6:
        title = parser.page_title or fallback_title

    start_date = None
    last_date = None
    last_date_raw = ""
    fee_date = None
    correction_date = None
    exam_date = None
    total_posts = ""

    # Collect candidate lines from both table rows and normal text lines
    lines_to_scan: List[str] = []
    for cells, _ in parser.rows:
        if cells:
            lines_to_scan.append(" : ".join(cells))
    lines_to_scan.extend(parser.lines)

    for line in lines_to_scan:
        low = line.lower()

        # Total posts
        if not total_posts:
            pm = re.search(r"(?:total\s*(?:post|vacanc(?:y|ies))[^0-9]{0,15}|^)(\d[\d,]{0,6})\s*(?:posts?|vacanc(?:y|ies))", line, re.IGNORECASE)
            if pm:
                total_posts = f"{pm.group(1)} Posts"
            elif re.search(r"total\s*(?:post|vacancy)", low):
                num = re.search(r"\b(\d[\d,]{0,6})\b", line)
                if num:
                    total_posts = f"{num.group(1)} Posts"

        dates = find_dates(line)
        if not dates:
            continue

        # Application Begin / Start Date
        if not start_date and re.search(r"(application\s*begin|apply\s*start|start\s*date|starting\s*date|online\s*apply\s*from|registration\s*start)", low):
            start_date = dates[0][0]
            continue

        # Fee payment last date
        if not fee_date and re.search(r"(pay\s*exam\s*fee|fee\s*last\s*date|payment\s*last\s*date|last\s*date.*fee)", low):
            fee_date = dates[-1][0]
            continue

        # Correction date
        if not correction_date and re.search(r"correction\s*date|edit\s*form", low):
            correction_date = dates[-1][0]
            continue

        # Exam date
        if not exam_date and re.search(r"exam\s*date|cbt\s*date|prelims\s*date|tier\s*i\s*exam", low):
            exam_date = dates[0][0]
            continue

        # Primary Last Date to Apply Online (prefer extended/apply last date)
        if re.search(r"(last\s*date|closing\s*date|extended\s*(?:up\s*to|till)|final\s*date|deadline|apply\s*before)", low):
            if re.search(r"(admit\s*card|result|answer\s*key|fee\s*only)", low):
                continue
            iso, _, raw = dates[-1]
            # Prefer explicit "extended" or first clean "last date for apply online"
            if not last_date or re.search(r"(extended|apply\s*online|registration)", low):
                last_date = iso
                last_date_raw = line[:140]

    # Fallback: if line had "Last Date" without date on exact same line, check next line
    if not last_date:
        for i, line in enumerate(parser.lines[:-1]):
            if re.search(r"(last\s*date\s*(?:for\s*apply\s*online|to\s*apply)?|closing\s*date)", line, re.IGNORECASE):
                nxt_dates = find_dates(parser.lines[i + 1])
                if nxt_dates:
                    last_date = nxt_dates[-1][0]
                    last_date_raw = f"{line} {parser.lines[i + 1]}"[:140]
                    break

    if not last_date:
        return None

    return {
        "title": title[:150],
        "organization": infer_org(title, source_host),
        "category": infer_category(title),
        "startDate": start_date or "",
        "lastDate": last_date,
        "feeLastDate": fee_date or "",
        "correctionDate": correction_date or "",
        "examDate": exam_date or "",
        "totalPosts": total_posts,
        "url": page_url,
        "rawLastDateText": last_date_raw,
    }


def scan_portal(url: str, max_pages: int = 18) -> Dict:
    valid_url = validate_public_url(url)
    try:
        parsed_max = int(max_pages)
    except (TypeError, ValueError):
        parsed_max = 18
    max_pages = max(1, min(parsed_max, 35))

    homepage_html, final_url = fetch_html(valid_url, timeout=14)
    parsed_base = urllib.parse.urlparse(final_url)
    source_host = parsed_base.netloc.replace("www.", "")

    parser = PageParser(final_url)
    parser.feed(homepage_html)

    warnings: List[str] = []
    direct_forms: List[Dict] = []
    direct_seen = set()

    # Pass 1: Extract inline table rows (works great on FreeJobAlert & similar tables)
    for cells, cell_links in parser.rows:
        row_text = " | ".join(cells)
        if len(row_text) < 16 or SKIP_TEXT_PATTERNS.search(row_text):
            continue
        dates = find_dates(row_text)
        if not dates:
            continue
        if not JOB_HINT_PATTERNS.search(row_text):
            continue

        last_iso, _, raw_date = dates[-1]
        start_iso = dates[0][0] if len(dates) >= 2 and dates[0][0] != last_iso else ""
        # Pick best descriptive cell as title
        title_cell = max(
            (c for c in cells if len(c) >= 10 and not re.fullmatch(r"[\d/\-.,\s]+", c)),
            key=len,
            default="",
        )
        title_cell = re.sub(r"\s*[-–—|]*\s*last\s*date.*$", "", title_cell, flags=re.IGNORECASE).strip()
        if len(title_cell) < 8:
            continue
        link_url = cell_links[0] if cell_links else final_url
        key = (title_cell.lower(), last_iso)
        if key in direct_seen:
            continue
        direct_seen.add(key)

        pm = re.search(r"(\d[\d,]{1,6})\s*(?:posts?|vacanc(?:y|ies))", row_text, re.IGNORECASE)
        direct_forms.append({
            "title": title_cell[:150],
            "organization": infer_org(title_cell, source_host),
            "category": infer_category(title_cell),
            "startDate": start_iso,
            "lastDate": last_iso,
            "feeLastDate": "",
            "correctionDate": "",
            "examDate": "",
            "totalPosts": f"{pm.group(1)} Posts" if pm else "",
            "url": link_url,
            "rawLastDateText": f"Listing row: {raw_date}",
        })

    # Pass 2: Collect high-signal candidate detail links (Rojgar Result / Sarkari Result style)
    candidates: List[Dict[str, str]] = []
    seen_urls = set()
    base_domain = source_host.lower()

    for link in parser.links:
        text = clean_ws(link["text"])
        href = link["url"]
        if len(text) < 12 or len(text) > 180:
            continue
        if SKIP_TEXT_PATTERNS.search(text):
            continue
        if not JOB_HINT_PATTERNS.search(text):
            continue
        parsed_href = urllib.parse.urlparse(href)
        if parsed_href.scheme not in ("http", "https"):
            continue
        # Prefer same-domain detail pages
        link_host = parsed_href.netloc.lower().replace("www.", "")
        if link_host != base_domain and not link_host.endswith("." + base_domain):
            continue
        if parsed_href.path.rstrip("/") in ("", "/"):
            continue
        if href in seen_urls:
            continue
        seen_urls.add(href)

        # Simple relevance score so "Online Form 2027" & "Recruitment" float to top
        score = 0
        if re.search(r"online\s*form", text, re.IGNORECASE):
            score += 4
        if re.search(r"recruitment|vacancy|bharti", text, re.IGNORECASE):
            score += 3
        if re.search(r"apply", text, re.IGNORECASE):
            score += 2
        if re.search(r"202[67]", text):
            score += 2
        candidates.append({"title": text, "url": href, "score": score})

    candidates.sort(key=lambda c: c["score"], reverse=True)
    selected = candidates[:max_pages]

    detail_forms: List[Dict] = []
    unparsed: List[Dict[str, str]] = []
    fetch_errors = 0

    def process_candidate(cand: Dict[str, str]) -> Tuple[Optional[Dict], Optional[Dict[str, str]], bool]:
        try:
            page_html, resolved = fetch_html(cand["url"], timeout=8)
            meta = extract_detail_metadata(page_html, resolved, cand["title"], source_host)
            if meta:
                return meta, None, False
            return None, {"title": cand["title"], "url": cand["url"]}, False
        except Exception:
            return None, {"title": cand["title"], "url": cand["url"]}, True

    if selected:
        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
            for meta, miss, had_err in pool.map(process_candidate, selected):
                if meta:
                    detail_forms.append(meta)
                elif miss:
                    unparsed.append(miss)
                if had_err:
                    fetch_errors += 1

    if fetch_errors:
        warnings.append(f"{fetch_errors} detail page(s) timed out or blocked the request.")

    # Merge detail_forms (higher accuracy) + direct_forms
    merged: List[Dict] = []
    seen_keys = set()
    for item in detail_forms + direct_forms:
        k = (re.sub(r"[^a-z0-9]+", "", item["title"].lower())[:45], item["lastDate"])
        if k not in seen_keys:
            seen_keys.add(k)
            merged.append(item)

    merged.sort(key=lambda x: x["lastDate"])

    return {
        "sourceUrl": final_url,
        "sourceHost": source_host,
        "scannedAt": dt.datetime.now().isoformat(timespec="seconds"),
        "totalLinksFound": len(candidates),
        "detailPagesScanned": len(selected),
        "forms": merged,
        "unparsed": unparsed[:30],
        "warnings": warnings,
    }


# ---------------------------------------------------------------------------
# HTTP Server
# ---------------------------------------------------------------------------
class FormTrackServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


class FormTrackHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(BASE_DIR), **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def _safe_write(self, data: bytes):
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _send_json(self, payload: Dict, status: int = 200, head_only: bool = False):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if not head_only:
            self._safe_write(body)

    def _serve_public_path(self, path: str, head_only: bool = False):
        if path == "/favicon.ico":
            fav = BASE_DIR / "favicon.ico"
            if not fav.is_file():
                self.send_response(204)
                self.end_headers()
                return
            self.path = "/favicon.ico"
            return super().do_HEAD() if head_only else super().do_GET()

        filename = PUBLIC_STATIC_FILES.get(path)
        if not filename or not (BASE_DIR / filename).is_file():
            self._send_json({"error": "Not found"}, status=404, head_only=head_only)
            return

        self.path = "/" + filename
        try:
            if head_only:
                super().do_HEAD()
            else:
                super().do_GET()
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_HEAD(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/health":
            self._send_json(
                {"ok": True, "service": "FormTrack", "time": dt.datetime.now().isoformat()},
                head_only=True,
            )
            return
        self._serve_public_path(parsed.path, head_only=True)

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/health":
            self._send_json({"ok": True, "service": "FormTrack", "time": dt.datetime.now().isoformat()})
            return
        self._serve_public_path(parsed.path, head_only=False)

    def do_OPTIONS(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path.startswith("/api/"):
            self.send_response(204)
            self.send_header("Allow", "GET, HEAD, POST, OPTIONS")
            self.end_headers()
            return
        self.send_response(404)
        self.end_headers()

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path != "/api/scan":
            self._send_json({"error": "Endpoint not found"}, status=404)
            return

        raw_length = self.headers.get("Content-Length", "0") or "0"
        try:
            length = int(raw_length)
        except ValueError:
            self._send_json({"error": "Invalid Content-Length header."}, status=400)
            return

        if length <= 0 or length > 64_000:
            self._send_json({"error": "Invalid request body."}, status=400)
            return

        try:
            data = json.loads(self.rfile.read(length).decode("utf-8"))
        except Exception:
            self._send_json({"error": "Request body must be valid JSON."}, status=400)
            return

        if not isinstance(data, dict):
            self._send_json({"error": "Request JSON must be an object."}, status=400)
            return

        url = str(data.get("url", "")).strip()
        max_pages = data.get("maxPages", 18)

        try:
            result = scan_portal(url, max_pages=max_pages)
            self._send_json(result, status=200)
        except ValueError as exc:
            self._send_json({"error": str(exc)}, status=400)
        except urllib.error.HTTPError as exc:
            self._send_json(
                {"error": f"Website returned HTTP {exc.code} ({exc.reason}). It may block automated requests."},
                status=502,
            )
        except urllib.error.URLError as exc:
            self._send_json({"error": f"Could not reach website: {exc.reason}"}, status=502)
        except Exception as exc:
            self._send_json({"error": f"Unexpected scan error: {exc}"}, status=500)

    def log_message(self, fmt, *args):
        print(f"[FormTrack] {self.address_string()} - {fmt % args}", flush=True)


def main():
    port = DEFAULT_PORT
    if len(sys.argv) > 1 and sys.argv[1].isdigit():
        port = parse_port(sys.argv[1], DEFAULT_PORT)
    host = os.environ.get("HOST", "0.0.0.0").strip() or "0.0.0.0"

    server = FormTrackServer((host, port), FormTrackHandler)

    def _shutdown(signum, frame):
        print(f"\nReceived signal {signum}, shutting down cleanly...", flush=True)
        sys.exit(0)

    for sig_name in ("SIGINT", "SIGTERM"):
        sig = getattr(signal, sig_name, None)
        if sig is not None:
            try:
                signal.signal(sig, _shutdown)
            except (ValueError, OSError):
                pass

    print(f"FormTrack listening on http://{host}:{port} (local: http://localhost:{port})", flush=True)
    print("Press Ctrl+C to stop.", flush=True)
    try:
        server.serve_forever()
    except (KeyboardInterrupt, SystemExit):
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
