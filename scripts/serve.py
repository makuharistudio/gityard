#!/usr/bin/env python3
"""Serve the gityard page and the collection's .assets directory.

The install folder has the HTML, CSS, and JavaScript. Repository JSON, raw
blobs, and image blobs stay in the collection (default ~/gityard/.assets).
The page requests those files as /data/... URLs. This server maps that prefix
onto the assets directory and does not read a data/ folder inside the install.

python -m http.server cannot see those files. Use this script instead.
"""

from __future__ import annotations

import argparse
import importlib.util
import mimetypes
import os
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

APP_ROOT = Path(__file__).resolve().parents[1]
SCAN_PATH = Path(__file__).resolve().with_name("scan-repos.py")

mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/json", ".json")
mimetypes.add_type("image/svg+xml", ".svg")
mimetypes.add_type("image/webp", ".webp")


def load_scanner():
    spec = importlib.util.spec_from_file_location("gityard_scan", SCAN_PATH)
    if spec is None or spec.loader is None:
        raise SystemExit(f"Cannot load {SCAN_PATH}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def safe_parts(url_path: str) -> list[str] | None:
    """One URL-decode, then reject traversal. A second decode is not applied."""
    raw = unquote(url_path)
    if "\\" in raw or "\0" in raw:
        return None
    parts: list[str] = []
    for part in raw.split("/"):
        if part in ("", "."):
            continue
        if part == ".." or part.startswith(".") or "/" in part or "\\" in part or "\0" in part:
            return None
        parts.append(part)
    return parts


def resolve_under(root: Path, parts: list[str]) -> Path | None:
    candidate = root.joinpath(*parts).resolve() if parts else root.resolve()
    try:
        candidate.relative_to(root.resolve())
    except ValueError:
        return None
    return candidate


class YardHandler(BaseHTTPRequestHandler):
    app_root = APP_ROOT
    assets = APP_ROOT
    server_version = "gityard"

    def do_HEAD(self) -> None:
        self._respond(head=True)

    def do_GET(self) -> None:
        self._respond(head=False)

    def log_message(self, fmt: str, *args: object) -> None:
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

    def _respond(self, head: bool) -> None:
        split = urlsplit(self.path)
        path = split.path or "/"
        if path == "/":
            target = self.app_root / "index.html"
            root = self.app_root
        elif path == "/data" or path.startswith("/data/"):
            rest = path[len("/data"):]
            parts = safe_parts(rest)
            if parts is None:
                self.send_error(400, "Bad path")
                return
            root = self.assets
            target = resolve_under(root, parts)
        else:
            parts = safe_parts(path)
            if parts is None or (parts and parts[0] == "data"):
                self.send_error(400, "Bad path")
                return
            root = self.app_root
            target = resolve_under(root, parts or [])
        if target is None:
            self.send_error(400, "Bad path")
            return
        if not target.is_file():
            self.send_error(404, "Not found")
            return
        try:
            data = target.read_bytes()
        except OSError:
            self.send_error(404, "Not found")
            return
        ctype = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        if not head:
            self.wfile.write(data)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Serve Gityard and the collection .assets directory.")
    parser.add_argument("--repos", help="Collection directory. Same rules as scripts/scan-repos.py.")
    parser.add_argument("--out", help="Assets directory. Same rules as scripts/scan-repos.py.")
    parser.add_argument("--config", default="gityard.config.json")
    parser.add_argument("--bind", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8080)
    args = parser.parse_args(argv)

    scanner = load_scanner()
    config_path = Path(args.config).expanduser()
    if not config_path.is_absolute():
        config_path = Path.cwd() / config_path
    config = scanner.load_config(config_path)
    repos = scanner.resolve_repos(args.repos, config)
    explicit = bool(args.repos or os.environ.get("GITYARD_REPOS"))
    try:
        assets = scanner.resolve_out(
            args.out,
            os.environ.get("GITYARD_OUT"),
            config.get("outPath"),
            repos,
            explicit,
        )
    except SystemExit as exc:
        print(exc, file=sys.stderr)
        return 2

    handler = type(
        "BoundYardHandler",
        (YardHandler,),
        {"app_root": APP_ROOT, "assets": assets},
    )
    try:
        server = ThreadingHTTPServer((args.bind, args.port), handler)
    except OSError as exc:
        print(f"Cannot listen on {args.bind}:{args.port}: {exc}", file=sys.stderr)
        return 1
    server.daemon_threads = True
    print(f"Gityard UI {APP_ROOT}", file=sys.stderr)
    print(f"/data/ from {assets}", file=sys.stderr)
    print(f"http://{args.bind}:{args.port}/", file=sys.stderr)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("", file=sys.stderr)
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
