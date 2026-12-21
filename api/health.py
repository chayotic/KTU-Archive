import json
import os
import threading
import time
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler

import requests
import urllib3

urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

SUPABASE_URL = os.environ.get(
    "SUPABASE_URL", "https://jotiuetuvhikqvqinfxa.supabase.co"
)
SUPABASE_KEY = (
    os.environ.get("SUPABASE_PUBLISHABLE_KEY")
    or os.environ.get("VITE_SUPABASE_KEY")
    or "sb_publishable_2EFUAz5EIdnRohDdi3NLlQ_2qmAA_x5"
)
ANNOUNCEMENTS_URL = "https://ktu-announcements-api-wxk8.onrender.com"
LOGIN_URL = "https://app.ktu.edu.in/login.htm"
STALE_DAYS = 2

SUPABASE_HEADERS = {
    "apikey": SUPABASE_KEY,
    "Authorization": f"Bearer {SUPABASE_KEY}",
}

CACHE_SECONDS = 60
RATE_LIMIT_MAX = 10
RATE_LIMIT_WINDOW = 60

_cache = {"at": 0.0, "payload": None}
_hits = defaultdict(list)
_lock = threading.Lock()


def _client_ip(handler):
    forwarded = handler.headers.get("X-Forwarded-For", "")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return handler.client_address[0]


def _rate_limited(ip):
    now = time.time()

    with _lock:
        recent = [value for value in _hits[ip] if now - value < RATE_LIMIT_WINDOW]
        if len(recent) >= RATE_LIMIT_MAX:
            _hits[ip] = recent
            return True

        recent.append(now)
        _hits[ip] = recent
        return False


def _cached_payload():
    with _lock:
        if _cache["payload"] is not None and time.monotonic() - _cache["at"] < CACHE_SECONDS:
            return _cache["payload"]

        payload = build_health_payload()
        _cache["at"] = time.monotonic()
        _cache["payload"] = payload
        return payload


def _now_iso():
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _base(service_id, name):
    return {
        "id": service_id,
        "name": name,
        "status": "down",
        "detail": "",
        "facts": [],
        "latency_ms": None,
        "checked_at": _now_iso(),
    }


def _finish(result, started_at, status, detail, facts=None):
    result["status"] = status
    result["detail"] = detail
    result["facts"] = facts or []
    result["latency_ms"] = round((time.monotonic() - started_at) * 1000)
    result["checked_at"] = _now_iso()
    return result


def _fact(label, value):
    return {"label": label, "value": str(value)}


def _error_detail(error):
    message = str(error).strip()
    if len(message) > 160:
        message = message[:157] + "..."
    return f"{type(error).__name__}: {message}" if message else type(error).__name__


def _parse_date(value):
    text = str(value or "").strip()
    if not text:
        return None

    try:
        return datetime.fromisoformat(text.replace("Z", "+00:00")).date()
    except ValueError:
        pass

    for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y"):
        try:
            return datetime.strptime(text, fmt).date()
        except ValueError:
            continue

    return None


def check_announcements():
    result = _base("announcements", "KTU Announcements API")
    started_at = time.monotonic()

    try:
        response = requests.get(f"{ANNOUNCEMENTS_URL}/announcements?", timeout=20)
        if response.status_code != 200:
            return _finish(
                result,
                started_at,
                "down",
                f"Returned HTTP {response.status_code}.",
            )

        payload = response.json()
        items = payload.get("data") if isinstance(payload, dict) else None
        if not payload.get("success") or not isinstance(items, list):
            return _finish(
                result,
                started_at,
                "down",
                "Unexpected response shape (expected success with a data list).",
            )

        if not items:
            return _finish(
                result,
                started_at,
                "warning",
                "API responded but returned no announcements.",
                [_fact("Announcements", 0)],
            )

        dated = []
        for item in items:
            if isinstance(item, dict):
                parsed = _parse_date(item.get("date"))
                if parsed:
                    dated.append((parsed, str(item.get("title") or "").strip()))

        facts = [_fact("Announcements", len(items))]

        if not dated:
            return _finish(
                result,
                started_at,
                "warning",
                "API responded but no announcement dates could be parsed.",
                facts,
            )

        latest_date, latest_title = max(dated, key=lambda entry: entry[0])
        days_since = (datetime.now(timezone.utc).date() - latest_date).days
        facts.append(_fact("Latest announcement", latest_date.isoformat()))
        facts.append(_fact("Days since latest", days_since))
        if latest_title:
            facts.append(_fact("Latest title", latest_title))

        if days_since > STALE_DAYS:
            return _finish(
                result,
                started_at,
                "warning",
                f"Latest announcement is {days_since} days old. The feed may be stale.",
                facts,
            )

        return _finish(
            result,
            started_at,
            "operational",
            f"Latest announcement is {days_since} day{'s' if days_since != 1 else ''} old.",
            facts,
        )
    except Exception as error:
        return _finish(result, started_at, "down", _error_detail(error))


def check_catalog():
    result = _base("supabase_catalog", "Supabase catalog (Storage)")
    started_at = time.monotonic()

    try:
        response = requests.get(
            f"{SUPABASE_URL}/storage/v1/object/public/papers/subject-codes.json",
            timeout=10,
        )
        if response.status_code != 200:
            return _finish(
                result,
                started_at,
                "down",
                f"Returned HTTP {response.status_code}.",
            )

        catalog = response.json()
        if not isinstance(catalog, dict) or not catalog:
            return _finish(
                result,
                started_at,
                "down",
                "Catalog JSON was empty or not an object.",
            )

        subject_entries = 0
        for branches in catalog.values():
            if isinstance(branches, dict):
                for subjects in branches.values():
                    if isinstance(subjects, list):
                        subject_entries += len(subjects)

        return _finish(
            result,
            started_at,
            "operational",
            "Subject catalog is readable.",
            [
                _fact("Semesters", len(catalog)),
                _fact("Subject entries", subject_entries),
            ],
        )
    except Exception as error:
        return _finish(result, started_at, "down", _error_detail(error))


def check_maintenance_flag():
    result = _base("maintenance_flag", "Maintenance flag")
    started_at = time.monotonic()

    try:
        response = requests.get(
            f"{SUPABASE_URL}/storage/v1/object/public/papers/app_status.json",
            timeout=10,
        )
        if response.status_code != 200:
            return _finish(
                result,
                started_at,
                "down",
                f"Returned HTTP {response.status_code}.",
            )

        payload = response.json()
        maintenance = payload.get("maintenance") if isinstance(payload, dict) else None

        if maintenance is True:
            return _finish(
                result,
                started_at,
                "warning",
                "Maintenance mode is ON. The status card shows Under Maintenance.",
                [_fact("Maintenance", "On")],
            )

        if maintenance is False:
            return _finish(
                result,
                started_at,
                "operational",
                "Maintenance mode is off.",
                [_fact("Maintenance", "Off")],
            )

        return _finish(
            result,
            started_at,
            "warning",
            "Status file did not contain a boolean maintenance flag.",
        )
    except Exception as error:
        return _finish(result, started_at, "down", _error_detail(error))


def _check_table(service_id, name, table, rows_label):
    result = _base(service_id, name)
    started_at = time.monotonic()

    try:
        response = requests.get(
            f"{SUPABASE_URL}/rest/v1/{table}",
            params={"select": "subject_code", "limit": 1},
            headers={**SUPABASE_HEADERS, "Prefer": "count=exact"},
            timeout=10,
        )
        if response.status_code not in (200, 206):
            return _finish(
                result,
                started_at,
                "down",
                f"Returned HTTP {response.status_code}.",
            )

        total = None
        content_range = response.headers.get("Content-Range", "")
        if "/" in content_range:
            tail = content_range.rsplit("/", 1)[-1].strip()
            if tail.isdigit():
                total = int(tail)

        facts = [_fact(rows_label, total)] if total is not None else []
        return _finish(result, started_at, "operational", "Table is readable.", facts)
    except Exception as error:
        return _finish(result, started_at, "down", _error_detail(error))


def check_supabase():
    result = _base("supabase", "Supabase")
    started_at = time.monotonic()

    checks = [
        check_catalog,
        check_maintenance_flag,
        lambda: _check_table("supabase_papers", "Supabase papers table", "papers", "Papers rows"),
        lambda: _check_table("supabase_notes", "Supabase notes table", "notes", "Notes rows"),
    ]

    with ThreadPoolExecutor(max_workers=4) as executor:
        services = list(executor.map(lambda check: check(), checks))

    facts = []

    for service in services:
        facts.extend(service["facts"])

    statuses = [service["status"] for service in services]

    if "down" in statuses:
        status = "down"
        detail = "One or more Supabase checks failed."
    elif "warning" in statuses:
        status = "warning"
        detail = "Some Supabase checks need attention."
    else:
        status = "operational"
        detail = "Catalog, papers, and notes are readable."

    return _finish(result, started_at, status, detail, facts)


def check_ktu_portal():
    result = _base("ktu_portal", "app.ktu.edu.in")
    started_at = time.monotonic()

    try:
        response = requests.get(
            LOGIN_URL,
            headers={"User-Agent": "Mozilla/5.0 KTU-Archive-Health/1.0"},
            timeout=10,
            verify=False,
        )
        if response.status_code != 200:
            return _finish(
                result,
                started_at,
                "down",
                f"Login page returned HTTP {response.status_code}.",
            )

        has_csrf = "CSRF_TOKEN" in response.text
        facts = [_fact("CSRF field present", "Yes" if has_csrf else "No")]

        if has_csrf:
            return _finish(
                result,
                started_at,
                "operational",
                "Login page is reachable from this server.",
                facts,
            )

        return _finish(
            result,
            started_at,
            "warning",
            "Login page responded but no CSRF field was found.",
            facts,
        )
    except Exception as error:
        return _finish(result, started_at, "down", _error_detail(error))


def check_results_config():
    result = _base("results_api", "Results API")
    started_at = time.monotonic()
    configured = bool(os.environ.get("TOKEN_SECRET") or os.environ.get("VERCEL_URL"))

    if configured:
        return _finish(
            result,
            started_at,
            "operational",
            "A stable token signing secret is configured.",
            [_fact("TOKEN_SECRET / VERCEL_URL", "Set")],
        )

    return _finish(
        result,
        started_at,
        "warning",
        "No TOKEN_SECRET or VERCEL_URL set. Tokens use a per-process fallback secret.",
        [_fact("TOKEN_SECRET / VERCEL_URL", "Not set")],
    )


def check_upload_config():
    result = _base("uploads_api", "Uploads")
    started_at = time.monotonic()
    configured = bool(os.environ.get("SUPABASE_SERVICE_KEY"))

    if configured:
        return _finish(
            result,
            started_at,
            "operational",
            "The Supabase service key needed by uploads is configured.",
            [_fact("SUPABASE_SERVICE_KEY", "Set")],
        )

    return _finish(
        result,
        started_at,
        "warning",
        "SUPABASE_SERVICE_KEY is not set, so uploads will be rejected by Supabase.",
        [_fact("SUPABASE_SERVICE_KEY", "Not set")],
    )


CHECKS = [
    check_announcements,
    check_supabase,
    check_ktu_portal,
    check_results_config,
    check_upload_config,
]

RANK = {"operational": 0, "warning": 1, "down": 2}


def build_health_payload():
    with ThreadPoolExecutor(max_workers=8) as executor:
        services = list(executor.map(lambda check: check(), CHECKS))

    worst = max((RANK.get(service["status"], 2) for service in services), default=2)
    overall = "operational" if worst == 0 else "warning" if worst == 1 else "down"

    return {
        "status": overall,
        "checked_at": _now_iso(),
        "services": services,
    }


class handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format, *args):
        return

    def _respond(self, status, payload, extra_headers=None):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        for name, value in (extra_headers or {}).items():
            self.send_header(name, value)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if _rate_limited(_client_ip(self)):
            self._respond(
                429,
                {"status": "down", "error": "Too many health checks. Try again in a minute."},
                {"Retry-After": str(RATE_LIMIT_WINDOW)},
            )
            return

        self._respond(200, _cached_payload())

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Allow", "GET, OPTIONS")
        self.end_headers()
