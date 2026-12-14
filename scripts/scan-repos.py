#!/usr/bin/env python3
"""Build the static JSON, raw blobs, and zip snapshots that Gityard serves.

This process only reads git repositories (log, ls-tree, cat-file, archive,
for-each-ref, symbolic-ref, rev-list, rev-parse). It never checks out, commits,
or pushes. The browser is read-only and never runs git.

Output lives in the collection, never in the gityard install folder.
The default directory is <reposPath>/.assets (for example ~/gityard/.assets).
.assets is a reserved name: publish-repo.sh refuses a project with that name,
and the scanner does not index that directory. The page still requests these
files as data/... URLs. scripts/serve.py maps that URL prefix onto .assets.

  index.json                         home page: repos, heatmap, export size
  days.json                          per-day repository commits for the heatmap drill-down
  branch/<id>/<encoded-branch>.json  one branch: commits, tree, readme, image map
  history/<id>/<encoded-branch>/...  per-file revision text and image blob URLs
  commit/<id>/<hash>.json            files changed in one commit (delta + full preview)
  raw/<id>/<encoded-branch>/...      tip bytes for download
  blobs/<oid><ext>                   image bytes, one file per git blob id
  zips/<id>/<encoded-branch>.zip     tip snapshot, no .git
  zips/export-all.zip                every primary branch, no .git

Image blobs are stored by git object id. The same id is written once, including
when a picture is unchanged across commits, renames, or branches. The page
loads those files from data/blobs/. It does not use data: URLs, because the
page CSP allows images only from this origin.

Branch names may contain slashes. python's http.server decodes %2F into a
directory separator, so a branch file is stored under the literal name
produced by one encodeURIComponent pass, and the URL encodes that name again.

Every string written into JSON is sanitized. C0 controls other than tab,
newline, and carriage return are removed, as are DEL and the Unicode line
separators. The serialized file is refused if a raw control character remains.
Zip entry prefixes drop ".", "..", and empty segments.
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import zipfile
from collections import Counter
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote, unquote

SCHEMA = 1
READMES = ("readme.md", "readme.markdown", "readme.txt", "readme")
UNNAMED = "unnamed repository"

# Extensions ignored when a repo also has source files. A docs-only repo falls back.
DOC_EXT = {
    ".md", ".markdown", ".txt", ".rst", ".json", ".lock", ".yml", ".yaml",
    ".svg", ".xml", ".csv", ".html", ".css", ".gitignore", ".license", ".toml",
}
LANG_BY_EXT = {
    ".ts": "TypeScript", ".tsx": "TypeScript", ".js": "JavaScript", ".mjs": "JavaScript",
    ".cjs": "JavaScript", ".py": "Python", ".rs": "Rust", ".go": "Go", ".rb": "Ruby",
    ".php": "PHP", ".java": "Java", ".kt": "Kotlin", ".kts": "Kotlin", ".swift": "Swift",
    ".c": "C", ".h": "C", ".cpp": "C++", ".cc": "C++", ".cxx": "C++", ".hpp": "C++",
    ".cs": "C#", ".fs": "F#", ".lua": "Lua", ".sql": "SQL", ".sh": "Shell", ".bash": "Shell",
    ".zsh": "Shell", ".ps1": "PowerShell", ".r": "R", ".dart": "Dart", ".scala": "Scala",
    ".ex": "Elixir", ".exs": "Elixir", ".erl": "Erlang", ".hs": "Haskell", ".ml": "OCaml",
    ".vue": "Vue", ".svelte": "Svelte", ".scss": "SCSS", ".sass": "Sass", ".less": "Less",
    ".clj": "Clojure", ".cljs": "Clojure", ".elm": "Elm", ".zig": "Zig", ".nim": "Nim",
    ".pl": "Perl", ".pm": "Perl", ".html": "HTML", ".css": "CSS", ".md": "Markdown",
    ".json": "JSON", ".yml": "YAML", ".yaml": "YAML", ".toml": "TOML", ".xml": "XML",
}
LANG_BY_NAME = {
    "makefile": "Makefile", "dockerfile": "Dockerfile", "go.mod": "Go", "cargo.toml": "Rust",
    "gemfile": "Ruby", "rakefile": "Ruby",
}

GIT_BASE = [
    "git", "--no-pager",
    "-c", "log.showSignature=false",
    "-c", "core.quotepath=false",
    "-c", "advice.detachedHead=false",
]


def js_encode(value: str) -> str:
    """Match JavaScript encodeURIComponent (UTF-8 percent-encoding)."""
    return quote(value, safe="-_.!~*'()")


def sanitize_text(value: str) -> str:
    """Drop control characters that must not appear in emitted JSON strings.

    Tab, newline, and carriage return are kept so file text and commit bodies
    stay readable. Every other C0 control, DEL, and U+2028/U+2029 is removed.
    """
    chars: list[str] = []
    for ch in value:
        code = ord(ch)
        if code in (9, 10, 13):
            chars.append(ch)
            continue
        if code < 32 or code == 127 or code in (0x2028, 0x2029):
            continue
        chars.append(ch)
    return "".join(chars)


def sanitize_json(value: object) -> object:
    """Walk a JSON value and sanitize every string."""
    if isinstance(value, str):
        return sanitize_text(value)
    if isinstance(value, list):
        return [sanitize_json(item) for item in value]
    if isinstance(value, dict):
        cleaned: dict[str, object] = {}
        for key, item in value.items():
            name = sanitize_text(key) if isinstance(key, str) else str(key)
            cleaned[name] = sanitize_json(item)
        return cleaned
    return value


def assert_json_text_safe(text: str) -> None:
    """Refuse a payload whose serialized form still contains a raw control."""
    for ch in text:
        code = ord(ch)
        if code in (9, 10, 13):
            continue
        if code < 32 or code == 127 or code in (0x2028, 0x2029):
            raise ValueError("refusing to write JSON that contains a raw control character")


# Scan output folder inside the collection. A project of this name cannot be published.
ASSETS_NAME = ".assets"
LEGACY_OUT = {"./data", "data", "data/"}
INSTALL_ROOT = Path(__file__).resolve().parents[1]


def repo_stem(name: str) -> str:
    """Directory name without a trailing .git."""
    if name.endswith(".git"):
        return name[:-4]
    return name


def is_reserved_name(name: str) -> bool:
    """True when this directory is the scan-output folder, not a repository."""
    return repo_stem(name) == ASSETS_NAME


def install_root() -> Path:
    return INSTALL_ROOT


def refuse_app_output(out: Path) -> None:
    """Repository bytes, JSON, and image blobs stay out of the install folder."""
    resolved = out.resolve()
    app = install_root()
    try:
        resolved.relative_to(app)
    except ValueError:
        return
    raise SystemExit(
        "Refusing to write repository data inside the gityard install folder "
        f"({app}). The scan writes {ASSETS_NAME}/ inside the collection, "
        "for example ~/gityard/.assets. .assets is a reserved name."
    )


def resolve_out(
    explicit: str | None,
    env: str | None,
    configured: object,
    repos: Path,
    repos_was_explicit: bool,
) -> Path:
    """Pick the scan directory. An explicit collection gets its own .assets folder."""
    if explicit:
        out = Path(explicit).expanduser().resolve()
    elif env:
        out = Path(env).expanduser().resolve()
    elif (
        not repos_was_explicit
        and isinstance(configured, str)
        and configured.strip()
        and configured.strip() not in LEGACY_OUT
    ):
        out = Path(configured).expanduser().resolve()
    else:
        out = (repos / ASSETS_NAME).resolve()
    refuse_app_output(out)
    repos_resolved = repos.resolve()
    if out == repos_resolved or out in repos_resolved.parents:
        raise SystemExit(
            f"Refusing to use {out} as the scan output. "
            f"That path covers the repositories in {repos_resolved}."
        )
    return out


def safe_repo_id(name: str) -> str:
    """Directory name used in the index and under data/. Never '.' or '..'."""
    cleaned = sanitize_text(name).replace("/", "").replace("\\", "")
    cleaned = "".join(ch for ch in cleaned if ch not in "\r\n\t")
    if cleaned in ("", ".", ".."):
        return hashlib.sha256(name.encode("utf-8", "replace")).hexdigest()[:16]
    return cleaned


def archive_prefix(name: str) -> str:
    """Zip directory prefix. Drops empty, '.', and '..' segments."""
    cleaned = sanitize_text(name).replace("\\", "/")
    parts: list[str] = []
    for part in cleaned.split("/"):
        part = "".join(ch for ch in part.strip() if ch not in "\r\n\t")
        if part in ("", ".", ".."):
            continue
        parts.append(part)
    if not parts:
        return "repo/"
    return "/".join(parts) + "/"


def log(message: str, quiet: bool) -> None:
    if not quiet:
        print(message, file=sys.stderr)


class GitError(RuntimeError):
    pass


def git_env() -> dict[str, str]:
    env = os.environ.copy()
    env["GIT_TERMINAL_PROMPT"] = "0"
    env["GIT_PAGER"] = "cat"
    env["LC_ALL"] = "C.UTF-8"
    # Ignore global aliases. Local repo config still applies.
    env["GIT_CONFIG_GLOBAL"] = os.devnull
    env["GIT_CONFIG_SYSTEM"] = os.devnull
    return env


ENV = git_env()


def git_bytes(repo: Path, *args: str, timeout: int = 300) -> bytes:
    try:
        proc = subprocess.run(
            [*GIT_BASE, "-C", str(repo), *args],
            check=True,
            capture_output=True,
            timeout=timeout,
            env=ENV,
        )
    except subprocess.CalledProcessError as exc:
        err = exc.stderr.decode("utf-8", "replace").strip()
        raise GitError(err or f"git {args[0] if args else ''} failed") from exc
    except subprocess.TimeoutExpired as exc:
        raise GitError(f"git {' '.join(args)} timed out") from exc
    return proc.stdout


def git_text(repo: Path, *args: str, timeout: int = 300) -> str:
    return git_bytes(repo, *args, timeout=timeout).decode("utf-8", "replace")


def to_utc(iso: str) -> str:
    iso = iso.strip()
    if not iso:
        return ""
    try:
        dt = datetime.fromisoformat(iso)
    except ValueError:
        return ""
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def classify(path: Path) -> str | None:
    if (path / "HEAD").is_file() and (path / "objects").is_dir() and (path / "refs").is_dir():
        return "bare"
    git = path / ".git"
    if git.is_dir() and (git / "HEAD").is_file():
        return "work"
    if git.is_file():
        return "work"
    return None


def git_dir_of(path: Path, kind: str) -> Path | None:
    if kind == "bare":
        return path
    git = path / ".git"
    if git.is_dir():
        return git
    if git.is_file():
        text = git.read_text(encoding="utf-8", errors="replace").strip()
        marker = "gitdir:"
        if text.lower().startswith(marker):
            raw = text.split(":", 1)[1].strip()
            found = Path(raw)
            if not found.is_absolute():
                found = (path / found).resolve()
            return found
    return None


def git_description(git_dir: Path | None) -> str:
    if git_dir is None:
        return ""
    file = git_dir / "description"
    if not file.is_file():
        return ""
    lines = file.read_text(encoding="utf-8", errors="replace").splitlines()
    text = lines[0].strip() if lines else ""
    if text.lower().startswith(UNNAMED):
        return ""
    return text[:180]


def split_frontmatter(text: str) -> tuple[dict[str, str], str]:
    lines = text.replace("\r\n", "\n").split("\n")
    if not lines or lines[0].strip() != "---":
        return {}, text
    end = next((i for i, line in enumerate(lines) if i > 0 and line.strip() == "---"), -1)
    if end == -1:
        return {}, text
    meta: dict[str, str] = {}
    for line in lines[1:end]:
        if ":" not in line:
            continue
        key, value = line.split(":", 1)
        meta[key.strip()] = value.strip()
    return meta, "\n".join(lines[end + 1:])


def one_line(text: str) -> str:
    cleaned = " ".join(text.replace("\r", " ").split())
    return cleaned[:180]


def readme_blurb(text: str) -> str:
    meta, body = split_frontmatter(text)
    if meta.get("description"):
        return one_line(meta["description"])
    buf: list[str] = []
    for line in body.split("\n"):
        stripped = line.strip()
        if not stripped:
            if buf:
                break
            continue
        if stripped.startswith("#") or stripped.startswith("```"):
            if buf:
                break
            continue
        buf.append(stripped)
        if len(" ".join(buf)) > 180:
            break
    plain = " ".join(buf)
    for token in ("**", "__", "`", "*"):
        plain = plain.replace(token, "")
    # [label](url) -> label
    out = []
    i = 0
    while i < len(plain):
        if plain[i] == "[":
            close = plain.find("]", i + 1)
            if close != -1 and close + 1 < len(plain) and plain[close + 1] == "(":
                end = plain.find(")", close + 2)
                if end != -1:
                    out.append(plain[i + 1:close])
                    i = end + 1
                    continue
        out.append(plain[i])
        i += 1
    return one_line("".join(out))


def language_of(paths: list[str]) -> str:
    def tally(ignore_docs: bool) -> Counter[str]:
        counts: Counter[str] = Counter()
        for path in paths:
            name = path.rsplit("/", 1)[-1].lower()
            if name in LANG_BY_NAME:
                counts[LANG_BY_NAME[name]] += 1
                continue
            ext = ""
            if "." in name:
                ext = "." + name.rsplit(".", 1)[-1]
            if ignore_docs and (ext in DOC_EXT or ext == ""):
                continue
            lang = LANG_BY_EXT.get(ext)
            if lang:
                counts[lang] += 1
        return counts

    counts = tally(True) or tally(False)
    if not counts:
        return ""
    best = sorted(counts.items(), key=lambda item: (-item[1], item[0]))
    return best[0][0]


def parts_for(path: str) -> list[str]:
    segs = path.split("/")
    bad = any(
        seg in ("", ".", "..") or "\0" in seg or len(seg.encode("utf-8")) > 200
        for seg in segs
    )
    if bad or not segs:
        digest = hashlib.sha256(path.encode("utf-8")).hexdigest()[:24]
        return ["_long", digest]
    return segs


def url_join(prefix: str, parts: list[str]) -> str:
    return prefix + "/".join(js_encode(part) for part in parts)


def branch_token(branch: str) -> str:
    """Single path segment. Slashes become the characters %2F, not separators."""
    return js_encode(branch)


def branch_json_url(repo_id: str, branch: str) -> str:
    filename = branch_token(branch) + ".json"
    return f"data/branch/{js_encode(repo_id)}/{js_encode(filename)}"


def branch_zip_url(repo_id: str, branch: str) -> str:
    filename = branch_token(branch) + ".zip"
    return f"data/zips/{js_encode(repo_id)}/{js_encode(filename)}"


def write_json(path: Path, payload: object) -> None:
    clean = sanitize_json(payload)
    text = json.dumps(clean, indent=2, ensure_ascii=False) + "\n"
    assert_json_text_safe(text)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)


def write_under(root: Path, parts: list[str], data: bytes) -> None:
    dest = root
    for seg in parts:
        if seg in ("", ".", "..") or "/" in seg or "\\" in seg or "\0" in seg:
            raise ValueError(f"unsafe path segment {seg!r}")
        dest = dest / seg
    dest.relative_to(root)
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(data)


@dataclass
class Change:
    status: str
    old: str
    new: str


@dataclass
class RawCommit:
    hash: str
    short: str
    parents: list[str]
    date: str
    author: str
    subject: str
    changes: list[Change]


def parse_raw_log(data: bytes) -> list[RawCommit]:
    """Parse `git log -m -z --raw --pretty=format:%H%x1f...` output."""
    commits: list[RawCommit] = []
    i = 0
    n = len(data)
    while i < n:
        if data[i] == 0:
            i += 1
            continue
        nl = data.find(b"\n", i)
        if nl == -1:
            break
        header = data[i:nl].decode("utf-8", "replace")
        i = nl + 1
        changes: list[Change] = []
        while i < n and data[i] not in (0, ord("\n")):
            if data[i] != ord(":"):
                break
            z = data.find(b"\0", i)
            if z == -1:
                i = n
                break
            meta = data[i:z].decode("utf-8", "replace")
            i = z + 1
            status = meta.split()[-1] if meta.split() else ""
            if status.startswith(("R", "C")):
                z1 = data.find(b"\0", i)
                z2 = data.find(b"\0", z1 + 1) if z1 != -1 else -1
                if z1 == -1 or z2 == -1:
                    i = n
                    break
                old = data[i:z1].decode("utf-8", "replace")
                new = data[z1 + 1:z2].decode("utf-8", "replace")
                i = z2 + 1
                changes.append(Change(status, old, new))
            else:
                z1 = data.find(b"\0", i)
                if z1 == -1:
                    i = n
                    break
                path = data[i:z1].decode("utf-8", "replace")
                i = z1 + 1
                changes.append(Change(status, path, path))
        while i < n and data[i] == 0:
            i += 1
        parts = header.split("\x1f")
        while len(parts) < 6:
            parts.append("")
        subject = "\x1f".join(parts[5:])
        parents = [item for item in parts[2].split(" ") if item]
        commits.append(RawCommit(
            hash=parts[0].strip(),
            short=parts[1].strip(),
            parents=parents,
            date=to_utc(parts[3]),
            author=parts[4],
            subject=subject.strip()[:500],
            changes=changes,
        ))
    return commits


@dataclass
class Blob:
    oid: str
    typ: str
    data: bytes
    size: int
    truncated: bool


class Cat:
    """One `git cat-file --batch` process. Callers must consume every object."""

    def __init__(self, repo: Path) -> None:
        self.proc = subprocess.Popen(
            [*GIT_BASE, "-C", str(repo), "cat-file", "--batch"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            env=ENV,
        )

    def get(self, spec: str, keep: int) -> Blob | None:
        if self.proc.stdin is None or self.proc.stdout is None:
            return None
        if "\n" in spec or "\0" in spec:
            return None
        self.proc.stdin.write(spec.encode("utf-8") + b"\n")
        self.proc.stdin.flush()
        header = self.proc.stdout.readline()
        if not header:
            return None
        if header.endswith(b" missing\n"):
            return None
        try:
            oid, typ, size_s = header.decode("utf-8", "replace").rstrip("\n").rsplit(" ", 2)
            size = int(size_s)
        except ValueError:
            return None
        truncated = size > keep
        take = size if not truncated else min(8192, size)
        data = self.proc.stdout.read(take)
        left = size - len(data)
        while left > 0:
            chunk = self.proc.stdout.read(min(1 << 20, left))
            if not chunk:
                break
            left -= len(chunk)
        extra = self.proc.stdout.read(1)
        if extra not in (b"\n", b""):
            # Protocol drift. Further reads would be wrong.
            self.close()
            return None
        return Blob(oid=oid, typ=typ, data=data, size=size, truncated=truncated)

    def close(self) -> None:
        if self.proc.stdin:
            try:
                self.proc.stdin.close()
            except BrokenPipeError:
                pass
        try:
            self.proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self.proc.kill()


def as_text(data: bytes) -> str | None:
    if b"\0" in data[:8192]:
        return None
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        return None
    if text.startswith("\ufeff"):
        text = text[1:]
    return text


@dataclass
class Entry:
    path: str
    mode: str
    kind: str
    binary: bool
    too_large: bool
    size: int
    blob: str
    text: str | None = None
    raw_url: str | None = None
    history_url: str | None = None
    commit: str = ""
    commit_full: str = ""
    subject: str = ""
    author: str = ""
    date: str = ""
    media_url: str | None = None
    image: bool = False


@dataclass
class Rev:
    hash: str
    short: str
    parents: list[str]
    date: str
    author: str
    subject: str
    status: str
    old: str
    new: str


@dataclass
class Config:
    repos: Path
    out: Path
    max_file_bytes: int = 262144
    max_raw_bytes: int = 8388608
    max_readme_bytes: int = 200000
    max_commits: int = 300
    max_file_history: int = 24
    max_content_versions: int = 8
    max_log: int = 5000
    max_entries: int = 8000
    quiet: bool = False


def list_branches(repo: Path) -> list[str]:
    text = git_text(repo, "for-each-ref", "--format=%(refname:short)", "refs/heads")
    return [line.strip() for line in text.splitlines() if line.strip()]


def default_branch(repo: Path, branches: list[str]) -> str:
    name = ""
    try:
        name = git_text(repo, "symbolic-ref", "--short", "HEAD").strip()
    except GitError:
        name = ""
    if name in branches:
        return name
    for candidate in ("main", "master"):
        if candidate in branches:
            return candidate
    if branches:
        return branches[0]
    return name or "main"


def collect_activity(repo: Path) -> tuple[dict[str, int], list[dict[str, object]]]:
    """Author-day counts plus one record per commit for the heatmap drill-down.

    `%aI` is the author date with its offset. The calendar day is the first ten
    characters, matching the heatmap. `-m` lists each merge parent; the first
    record for a hash is the first parent, and later copies are dropped.
    """
    try:
        data = git_bytes(
            repo, "log", "--all", "-m",
            "--pretty=format:%x1e%H%x1f%h%x1f%aI%x1f%s",
            "--name-only",
        )
    except GitError:
        return {}, []
    return parse_activity(data)


def parse_activity(data: bytes) -> tuple[dict[str, int], list[dict[str, object]]]:
    text = data.decode("utf-8", "replace")
    days: dict[str, int] = {}
    commits: list[dict[str, object]] = []
    seen: set[str] = set()
    for rec in text.split("\x1e"):
        rec = rec.strip("\n")
        if not rec.strip():
            continue
        lines = rec.split("\n")
        parts = lines[0].split("\x1f")
        if len(parts) < 4:
            continue
        sha = parts[0].strip()
        short = parts[1].strip()
        iso = parts[2].strip()
        subject = "\x1f".join(parts[3:]).strip()
        if not sha or sha in seen or len(iso) < 10:
            continue
        day = iso[:10]
        if not (len(day) == 10 and day[4] == "-" and day[7] == "-"):
            continue
        seen.add(sha)
        names = []
        taken: set[str] = set()
        for line in lines[1:]:
            path = line.strip()
            if not path or path in taken:
                continue
            taken.add(path)
            names.append(path)
        days[day] = days.get(day, 0) + 1
        commits.append({
            "hash": sha,
            "short": short or sha[:7],
            "date": to_utc(iso),
            "day": day,
            "subject": subject[:500],
            "files": len(names),
        })
    return days, commits


def load_commits(repo: Path, branch: str, limit: int) -> tuple[list[dict[str, str]], bool]:
    fmt = "%H%x1f%h%x1f%aI%x1f%an%x1f%ae%x1f%s%x1f%b%x00"
    data = git_bytes(repo, "log", "-n", str(limit), f"--pretty=format:{fmt}", branch)
    commits: list[dict[str, str]] = []
    for rec in data.split(b"\0"):
        if not rec.strip():
            continue
        parts = rec.decode("utf-8", "replace").split("\x1f")
        while len(parts) < 7:
            parts.append("")
        body = "\x1f".join(parts[6:]).strip("\n")
        commits.append({
            "hash": parts[0].strip(),
            "short": parts[1].strip() or parts[0].strip()[:7],
            "date": to_utc(parts[2]),
            "author": parts[3][:200],
            "email": parts[4][:200],
            "subject": parts[5].strip()[:500],
            "body": body[:8000],
        })
    try:
        count = int(git_text(repo, "rev-list", "--count", branch).strip() or "0")
    except (GitError, ValueError):
        count = len(commits)
    return commits, count > len(commits)


def load_raw(repo: Path, branch: str, limit: int) -> list[RawCommit]:
    fmt = "%H%x1f%h%x1f%P%x1f%aI%x1f%an%x1f%s"
    data = git_bytes(
        repo, "log", "-m", "-n", str(limit), "-z", "--raw",
        f"--pretty=format:{fmt}", branch,
    )
    parsed = parse_raw_log(data)
    # `-m` prints a merge once per parent. Keep the first parent diff only.
    kept: list[RawCommit] = []
    last = ""
    for commit in parsed:
        if commit.hash == last:
            continue
        last = commit.hash
        kept.append(commit)
    return kept


def ls_entries(repo: Path, branch: str) -> list[tuple[str, str, str, str]]:
    data = git_bytes(repo, "ls-tree", "-r", "-l", "-z", branch)
    rows: list[tuple[str, str, str, str]] = []
    for rec in data.split(b"\0"):
        if not rec:
            continue
        try:
            meta, pathb = rec.split(b"\t", 1)
        except ValueError:
            continue
        parts = meta.decode("utf-8", "replace").split()
        if len(parts) < 4:
            continue
        mode, _typ, sha, size_s = parts[0], parts[1], parts[2], parts[3]
        path = pathb.decode("utf-8", "replace")
        rows.append((mode, sha, size_s, path))
    return rows


def kind_of(mode: str) -> str:
    if mode == "120000":
        return "symlink"
    if mode == "160000":
        return "submodule"
    return "file"


IMAGE_EXTS = {".gif", ".png", ".svg", ".jpg", ".jpeg", ".webp"}


def image_extension(path: str) -> str | None:
    """Lowercase image suffix, or None when the path is not a supported picture."""
    slash = path.rfind("/")
    name = path[slash + 1:]
    dot = name.rfind(".")
    if dot <= 0:
        return None
    ext = name[dot:].lower()
    if ext in IMAGE_EXTS:
        return ext
    return None


def is_blob_oid(value: str) -> bool:
    if len(value) < 7 or len(value) > 64:
        return False
    return all(ch in "0123456789abcdef" for ch in value)


def looks_like_image(data: bytes, ext: str) -> bool:
    """Magic-byte check so a renamed text file is not served as an image."""
    if ext == ".gif":
        return data.startswith((b"GIF87a", b"GIF89a"))
    if ext == ".png":
        return data.startswith(b"\x89PNG\r\n\x1a\n")
    if ext in (".jpg", ".jpeg"):
        return data.startswith(b"\xff\xd8\xff")
    if ext == ".webp":
        return len(data) >= 12 and data.startswith(b"RIFF") and data[8:12] == b"WEBP"
    if ext == ".svg":
        head = data[:800].lstrip()
        if head.startswith(b"\xef\xbb\xbf"):
            head = head[3:].lstrip()
        sample = head[:400].lower()
        return sample.startswith((b"<svg", b"<?xml")) or b"<svg" in sample
    return False


def publish_image(out: Path, oid: str, ext: str, data: bytes) -> str | None:
    """Write data/blobs/<oid><ext> once. The git blob id is the content address."""
    oid = oid.strip().lower()
    if ext not in IMAGE_EXTS or not is_blob_oid(oid) or not data:
        return None
    name = oid + ext
    if "/" in name or "\\" in name or ".." in name:
        return None
    dest = out / "blobs" / name
    try:
        dest.relative_to(out / "blobs")
    except ValueError:
        return None
    if dest.is_file():
        try:
            if dest.stat().st_size == len(data):
                return f"data/blobs/{name}"
        except OSError:
            return None
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = Path(str(dest) + ".tmp")
    tmp.write_bytes(data)
    os.replace(tmp, dest)
    return f"data/blobs/{name}"


def safe_git_path(path: str) -> str | None:
    """Repo-relative path that is safe to store and to put in a cat-file spec."""
    if not path or "\0" in path or "\\" in path or "\n" in path or "\r" in path:
        return None
    parts: list[str] = []
    for part in path.split("/"):
        if part in ("", ".", ".."):
            return None
        parts.append(part)
    return "/".join(parts)


def normalize_md_path(base_dir: str, raw: str) -> str | None:
    """Resolve a markdown image URL against the file's directory. Reject traversal."""
    text = raw.strip()
    if not text:
        return None
    text = text.split("#", 1)[0].split("?", 1)[0]
    if not text or "\\" in text or "\0" in text:
        return None
    if "://" in text or text.startswith("//"):
        return None
    lowered = text.lower()
    if lowered.startswith(("javascript:", "data:", "vbscript:", "mailto:")):
        return None
    if text.startswith("/") or (len(text) > 1 and text[1] == ":"):
        return None
    stack = [part for part in base_dir.split("/") if part] if base_dir else []
    for part in text.split("/"):
        if part in ("", "."):
            continue
        if part == "..":
            if not stack:
                return None
            stack.pop()
            continue
        decoded = unquote(part)
        if decoded in ("", ".", "..") or "/" in decoded or "\\" in decoded or "\0" in decoded:
            return None
        stack.append(decoded)
    if not stack:
        return None
    return safe_git_path("/".join(stack))


def markdown_image_targets(text: str, base_dir: str) -> list[str]:
    """Inline image destinations that point at a supported picture path."""
    targets: list[str] = []
    seen: set[str] = set()
    i = 0
    while True:
        start = text.find("![", i)
        if start == -1:
            break
        end_alt = text.find("]", start + 2)
        if end_alt == -1 or end_alt + 1 >= len(text) or text[end_alt + 1] != "(":
            i = start + 2
            continue
        j = end_alt + 2
        while j < len(text) and text[j] in " \t":
            j += 1
        if j < len(text) and text[j] == "<":
            close = text.find(">", j + 1)
            raw = text[j + 1:close] if close != -1 else ""
            j = close + 1 if close != -1 else len(text)
        else:
            begin = j
            while j < len(text) and text[j] not in " \t\n)":
                j += 1
            raw = text[begin:j]
        path = normalize_md_path(base_dir, raw)
        if path and image_extension(path) and path not in seen:
            seen.add(path)
            targets.append(path)
        i = max(j, start + 2)
    return targets


def load_side(cat: Cat, spec: str, path: str, cfg: Config) -> dict[str, object]:
    """Text or image blob for one side of a diff. Images are published by blob id."""
    empty: dict[str, object] = {
        "content": None,
        "reason": "missing",
        "media": None,
        "image": False,
        "size": 0,
        "binary": False,
    }
    ext = image_extension(path)
    keep = cfg.max_raw_bytes if ext else cfg.max_file_bytes
    blob = cat.get(spec, keep)
    if blob is None:
        return empty
    if blob.typ == "commit":
        return {**empty, "reason": "submodule", "size": blob.size}
    if blob.typ != "blob":
        return empty
    image = False
    media: str | None = None
    if ext and not blob.truncated and blob.size <= cfg.max_raw_bytes and looks_like_image(blob.data, ext):
        media = publish_image(cfg.out, blob.oid, ext, blob.data)
        image = media is not None
    if blob.truncated or (not image and blob.size > cfg.max_file_bytes) or (image and blob.size > cfg.max_raw_bytes):
        return {
            "content": None,
            "reason": "too-large",
            "media": media,
            "image": image,
            "size": blob.size,
            "binary": True,
        }
    if image and ext != ".svg":
        return {
            "content": None,
            "reason": "ok",
            "media": media,
            "image": True,
            "size": blob.size,
            "binary": True,
        }
    if image and blob.size > cfg.max_file_bytes:
        return {
            "content": None,
            "reason": "ok",
            "media": media,
            "image": True,
            "size": blob.size,
            "binary": False,
        }
    text = as_text(blob.data)
    if text is None:
        return {
            "content": None,
            "reason": "binary" if not image else "ok",
            "media": media,
            "image": image,
            "size": blob.size,
            "binary": not image,
        }
    return {
        "content": text,
        "reason": "ok",
        "media": media,
        "image": image,
        "size": blob.size,
        "binary": False,
    }


def commit_json_url(repo_id: str, sha: str) -> str:
    return f"data/commit/{js_encode(repo_id)}/{sha}.json"


def pick_readme(entries: list[Entry]) -> Entry | None:
    pool = [
        entry for entry in entries
        if entry.path.rsplit("/", 1)[-1].lower() in READMES
    ]
    if not pool:
        return None

    def rank(entry: Entry) -> tuple[int, int]:
        name = entry.path.rsplit("/", 1)[-1].lower()
        try:
            order = READMES.index(name)
        except ValueError:
            order = 99
        return (entry.path.count("/"), order)

    pool.sort(key=rank)
    return pool[0]


def display_name(repo_id: str) -> str:
    return repo_id[:-4] if repo_id.endswith(".git") else repo_id


def history_for(entries: list[Entry], raw_commits: list[RawCommit], cfg: Config) -> dict[str, list[Rev]]:
    tracked = {entry.path: entry.path for entry in entries if entry.kind != "submodule"}
    history: dict[str, list[Rev]] = {path: [] for path in tracked}
    for commit in raw_commits:
        aliases: list[tuple[str, str]] = []
        for change in commit.changes:
            if change.status.startswith("D"):
                continue
            tip = tracked.get(change.new)
            if tip and len(history[tip]) < cfg.max_file_history:
                # One row per commit, even if the commit touches the path twice.
                if not history[tip] or history[tip][-1].hash != commit.hash:
                    history[tip].append(Rev(
                        hash=commit.hash,
                        short=commit.short or commit.hash[:7],
                        parents=commit.parents,
                        date=commit.date,
                        author=commit.author,
                        subject=commit.subject,
                        status=change.status,
                        old=change.old,
                        new=change.new,
                    ))
            if change.status.startswith("R"):
                aliases.append((change.old, change.new))
        for old, new in aliases:
            tip = tracked.get(new)
            if not tip or old in tracked:
                continue
            tracked.pop(new, None)
            tracked[old] = tip
    return history


def fill_tip(entry: Entry, blob: Blob | None, cfg: Config, repo_id: str, branch: str, out: Path) -> None:
    if entry.kind == "submodule" or blob is None:
        entry.binary = entry.kind != "symlink"
        entry.size = 0 if entry.kind == "submodule" else entry.size
        return
    entry.size = blob.size
    entry.too_large = blob.truncated or blob.size > cfg.max_raw_bytes
    if entry.kind == "symlink" or (not blob.truncated and blob.size <= cfg.max_raw_bytes):
        text = as_text(blob.data if not blob.truncated else blob.data)
        # A truncated sniff that decodes is not proof of a text file; treat oversized as too-large.
        if blob.truncated or blob.size > cfg.max_file_bytes:
            entry.text = None
            entry.binary = bool(blob.truncated and text is None) or (b"\0" in blob.data[:8192])
            if not blob.truncated and blob.size <= cfg.max_raw_bytes and text is None:
                entry.binary = True
            elif not blob.truncated and text is not None and blob.size > cfg.max_file_bytes:
                entry.binary = False
        else:
            entry.text = text
            entry.binary = text is None
    else:
        entry.binary = b"\0" in blob.data[:8192] or as_text(blob.data) is None
        entry.too_large = True
    if entry.kind == "symlink":
        entry.binary = False
        if not blob.truncated:
            entry.text = as_text(blob.data) or blob.data.decode("utf-8", "replace")
    ext = image_extension(entry.path)
    if ext and not blob.truncated and blob.size <= cfg.max_raw_bytes and looks_like_image(blob.data, ext):
        entry.media_url = publish_image(out, blob.oid, ext, blob.data)
        entry.image = entry.media_url is not None
    if blob.truncated or blob.size > cfg.max_raw_bytes or entry.kind == "submodule":
        return
    file_parts = parts_for(entry.path)
    parts = [repo_id, branch_token(branch), *file_parts]
    try:
        write_under(out / "raw", parts, blob.data)
    except ValueError:
        return
    entry.raw_url = url_join("data/raw/", parts)


def attach_history(
    entry: Entry,
    revs: list[Rev],
    cat: Cat,
    cfg: Config,
    repo_id: str,
    branch: str,
    out: Path,
    tip_commit: dict[str, str] | None,
) -> None:
    if entry.kind == "submodule":
        return
    file_parts = parts_for(entry.path)
    file_parts = file_parts[:-1] + [file_parts[-1] + ".json"]
    parts = [repo_id, branch_token(branch), *file_parts]
    entry.history_url = url_join("data/history/", parts)

    if not revs and tip_commit is not None:
        revs = [Rev(
            hash=tip_commit["hash"],
            short=tip_commit["short"],
            parents=[],
            date=tip_commit["date"],
            author=tip_commit["author"],
            subject=tip_commit["subject"] or "(not in scan window)",
            status="M",
            old=entry.path,
            new=entry.path,
        )]
        synthetic = True
    else:
        synthetic = False

    if revs:
        latest = revs[0]
        entry.commit = latest.short
        entry.commit_full = latest.hash
        entry.subject = latest.subject
        entry.author = latest.author
        entry.date = latest.date

    revisions: list[dict[str, object]] = []
    content_slots = cfg.max_content_versions + 1
    ext = image_extension(entry.path)
    is_image = ext is not None and entry.kind != "submodule"
    skip_content = (entry.binary or entry.too_large or entry.kind == "submodule") and not is_image

    for index, rev in enumerate(revs):
        content: str | None = None
        media: str | None = None
        image = False
        reason = "ok"
        if index >= content_slots:
            reason = "not-indexed"
        elif is_image:
            if index == 0 and rev.new == entry.path and entry.media_url and not synthetic:
                media = entry.media_url
                image = True
                reason = "ok"
                if ext == ".svg" and entry.text is not None:
                    content = entry.text
            else:
                side = load_side(cat, f"{rev.hash}:{rev.new}", rev.new, cfg)
                media = side["media"] if isinstance(side["media"], str) else None
                image = side["image"] is True
                reason = "ok" if media else str(side["reason"])
                if ext == ".svg" and isinstance(side["content"], str):
                    content = side["content"]
                    if media:
                        reason = "ok"
        elif skip_content:
            reason = "too-large" if entry.too_large and not entry.binary else "binary"
            if entry.kind == "symlink":
                reason = "binary"
        elif index == 0 and rev.new == entry.path and entry.text is not None and not synthetic:
            content = entry.text
            reason = "ok"
        else:
            blob = cat.get(f"{rev.hash}:{rev.new}", cfg.max_file_bytes)
            if blob is None:
                reason = "missing"
            elif blob.truncated or blob.size > cfg.max_file_bytes:
                reason = "too-large"
            else:
                text = as_text(blob.data)
                if text is None and entry.kind != "symlink":
                    reason = "binary"
                else:
                    content = text if text is not None else blob.data.decode("utf-8", "replace")
                    reason = "ok"
        if synthetic and index == 0 and not is_image and entry.text is not None and not entry.binary and not entry.too_large:
            content = entry.text
            reason = "ok"
        if synthetic and index == 0 and is_image and entry.media_url:
            media = entry.media_url
            image = True
            reason = "ok"
            if ext == ".svg" and entry.text is not None:
                content = entry.text
        revisions.append({
            "hash": rev.hash,
            "short": rev.short,
            "author": rev.author,
            "date": rev.date,
            "subject": rev.subject,
            "content": content,
            "media": media,
            "image": image,
            "reason": reason,
        })

    baseline: str | None = None
    baseline_media: str | None = None
    baseline_image = False
    baseline_reason = "missing"
    if synthetic:
        baseline_reason = "truncated"
    elif not revs:
        baseline_reason = "missing"
    elif is_image and revs[-1].status.startswith("A"):
        baseline = ""
        baseline_reason = "added"
    elif is_image and not revs[-1].parents:
        baseline = ""
        baseline_reason = "added"
    elif is_image:
        oldest = revs[-1]
        look = oldest.old if oldest.status.startswith(("R", "C")) else oldest.new
        parent = oldest.parents[0] if oldest.parents else ""
        if not parent:
            baseline = ""
            baseline_reason = "added"
        else:
            side = load_side(cat, f"{parent}:{look}", look, cfg)
            baseline_media = side["media"] if isinstance(side["media"], str) else None
            baseline_image = side["image"] is True
            if isinstance(side["content"], str):
                baseline = side["content"]
            if baseline_media or baseline is not None:
                baseline_reason = "ok"
            else:
                baseline_reason = str(side["reason"])
                if baseline_reason == "missing":
                    baseline = ""
                    baseline_reason = "added"
    elif skip_content:
        baseline_reason = "too-large" if entry.too_large and not entry.binary else "binary"
    elif revs[-1].status.startswith("A"):
        baseline = ""
        baseline_reason = "added"
    elif not revs[-1].parents:
        baseline = ""
        baseline_reason = "added"
    else:
        oldest = revs[-1]
        look = oldest.old if oldest.status.startswith(("R", "C")) else oldest.new
        blob = cat.get(f"{oldest.parents[0]}:{look}", cfg.max_file_bytes)
        if blob is None:
            # The path was created here even if the status was not 'A'.
            baseline = ""
            baseline_reason = "added"
        elif blob.truncated or blob.size > cfg.max_file_bytes:
            baseline_reason = "too-large"
        else:
            text = as_text(blob.data)
            if text is None and entry.kind != "symlink":
                baseline_reason = "binary"
            else:
                baseline = text if text is not None else blob.data.decode("utf-8", "replace")
                baseline_reason = "ok"

    payload = {
        "schema": SCHEMA,
        "path": entry.path,
        "kind": entry.kind,
        "binary": entry.binary,
        "tooLarge": entry.too_large,
        "size": entry.size,
        "history": revisions,
        "baseline": baseline,
        "baselineReason": baseline_reason,
        "baselineMedia": baseline_media,
        "baselineImage": baseline_image,
    }
    try:
        write_json_at(out / "history", parts, payload)
    except (ValueError, OSError):
        entry.history_url = None


def write_json_at(root: Path, parts: list[str], payload: object) -> None:
    dest = root
    for seg in parts:
        if seg in ("", ".", "..") or "/" in seg or "\\" in seg or "\0" in seg:
            raise ValueError(seg)
        dest = dest / seg
    dest.relative_to(root)
    write_json(dest, payload)


def entry_json(entry: Entry) -> dict[str, object]:
    return {
        "path": entry.path,
        "mode": entry.mode,
        "kind": entry.kind,
        "binary": entry.binary,
        "tooLarge": entry.too_large,
        "size": entry.size,
        "blob": entry.blob,
        "download": entry.raw_url is not None,
        "raw": entry.raw_url,
        "history": entry.history_url,
        "commit": entry.commit,
        "commitFull": entry.commit_full,
        "subject": entry.subject,
        "author": entry.author,
        "date": entry.date,
        "media": entry.media_url,
        "image": entry.image,
    }


def zip_branch(repo: Path, branch: str, dest: Path, prefix: str) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    git_bytes(
        repo, "archive", "--format=zip", f"--prefix={prefix}", "-o", str(dest), branch,
        timeout=300,
    )


def safe_tar_name(name: str) -> bool:
    if name.startswith("/") or name.startswith("\\"):
        return False
    return ".." not in name.split("/")


def add_archive(zf: zipfile.ZipFile, repo: Path, branch: str, prefix: str) -> None:
    raw = git_bytes(repo, "archive", "--format=tar", branch, timeout=300)
    with tarfile.open(fileobj=io.BytesIO(raw), mode="r:") as tar:
        for member in tar.getmembers():
            if not member.isfile() or not safe_tar_name(member.name):
                continue
            src = tar.extractfile(member)
            if src is None:
                continue
            info = zipfile.ZipInfo(prefix + member.name)
            stamp = member.mtime if member.mtime and member.mtime >= 315532800 else 315532800
            info.date_time = time.gmtime(stamp)[:6]
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = (member.mode & 0xFFFF) << 16
            zf.writestr(info, src.read())


def file_change(cat: Cat, cfg: Config, commit_hash: str, parents: list[str], change: Change) -> dict[str, object] | None:
    """One path touched by a commit, with the parent text or image and the new side."""
    status = change.status or "M"
    deleted = status.startswith("D")
    added = status.startswith("A")
    new_path = safe_git_path(change.new)
    old_path = safe_git_path(change.old)
    if deleted:
        if old_path is None:
            return None
        path = old_path
    else:
        if new_path is None:
            return None
        path = new_path
    parent = parents[0] if parents else ""
    if deleted:
        new_side: dict[str, object] = {
            "content": "",
            "reason": "deleted",
            "media": None,
            "image": False,
            "size": 0,
            "binary": False,
        }
    else:
        new_side = load_side(cat, f"{commit_hash}:{new_path}", new_path or path, cfg)
    if added or not parent:
        old_side: dict[str, object] = {
            "content": "",
            "reason": "added",
            "media": None,
            "image": False,
            "size": 0,
            "binary": False,
        }
    else:
        look = old_path if status.startswith(("R", "C", "D")) else new_path
        if look is None:
            old_side = {
                "content": None,
                "reason": "missing",
                "media": None,
                "image": False,
                "size": 0,
                "binary": False,
            }
        else:
            old_side = load_side(cat, f"{parent}:{look}", look, cfg)
    image = new_side.get("image") is True or old_side.get("image") is True
    if deleted:
        reason = "deleted"
        if image and not isinstance(old_side.get("content"), str):
            content: str | None = None
        else:
            content = ""
    else:
        reason = str(new_side.get("reason") or "missing")
        content = new_side.get("content") if isinstance(new_side.get("content"), str) else None
    size = new_side.get("size")
    return {
        "path": path,
        "oldPath": old_path or path,
        "status": status,
        "image": image,
        "binary": bool(new_side.get("binary")) and not image,
        "size": size if isinstance(size, int) else 0,
        "content": content,
        "reason": reason,
        "media": new_side.get("media") if isinstance(new_side.get("media"), str) else None,
        "baseline": old_side.get("content") if isinstance(old_side.get("content"), str) else None,
        "baselineReason": str(old_side.get("reason") or "missing"),
        "baselineMedia": old_side.get("media") if isinstance(old_side.get("media"), str) else None,
        "baselineImage": old_side.get("image") is True,
    }


def write_revisions(
    repo_id: str,
    commits: list[dict[str, str]],
    raw_commits: list[RawCommit],
    extra: set[str],
    cat: Cat,
    cfg: Config,
) -> None:
    """One JSON file per commit hash. A hash already written by another branch is kept."""
    if repo_id in ("", ".", "..") or "/" in repo_id or "\\" in repo_id or "\0" in repo_id:
        return
    pretty = {item["hash"]: item for item in commits if item.get("hash")}
    raw_by: dict[str, RawCommit] = {}
    for raw in raw_commits:
        raw_by.setdefault(raw.hash, raw)
    root = cfg.out / "commit" / repo_id
    for sha in set(pretty) | set(extra):
        sha_l = sha.strip().lower()
        if not is_blob_oid(sha_l):
            continue
        dest = root / f"{sha_l}.json"
        try:
            dest.relative_to(root)
        except ValueError:
            continue
        if dest.is_file():
            continue
        raw = raw_by.get(sha) or raw_by.get(sha_l)
        meta = pretty.get(sha) or pretty.get(sha_l)
        if raw is None and meta is None:
            continue
        files: list[dict[str, object]] = []
        seen: set[str] = set()
        if raw is not None:
            for change in raw.changes:
                row = file_change(cat, cfg, raw.hash, raw.parents, change)
                if row is None:
                    continue
                path = str(row["path"])
                if path in seen:
                    continue
                seen.add(path)
                files.append(row)
        files.sort(key=lambda item: str(item["path"]))
        if meta is not None:
            payload: dict[str, object] = {
                "schema": SCHEMA,
                "hash": meta.get("hash") or sha_l,
                "short": meta.get("short") or sha_l[:7],
                "author": meta.get("author") or "",
                "email": meta.get("email") or "",
                "date": meta.get("date") or "",
                "subject": meta.get("subject") or "",
                "body": meta.get("body") or "",
                "files": files,
            }
        elif raw is not None:
            payload = {
                "schema": SCHEMA,
                "hash": raw.hash,
                "short": raw.short or raw.hash[:7],
                "author": raw.author,
                "email": "",
                "date": raw.date,
                "subject": raw.subject,
                "body": "",
                "files": files,
            }
        else:
            continue
        try:
            write_json(dest, payload)
        except (ValueError, OSError) as exc:
            log(f"  revision skipped {repo_id} {sha_l[:7]}: {exc}", cfg.quiet)


def group_days(rows: list[tuple[str, str, list[dict[str, object]]]]) -> dict[str, list[dict[str, object]]]:
    """Repositories for each author-day, newest commit first, newest repository first."""
    bucket: dict[str, dict[str, dict[str, object]]] = {}
    for repo_id, name, activity in rows:
        for commit in activity:
            day = str(commit.get("day") or "")
            if len(day) != 10:
                continue
            repos = bucket.setdefault(day, {})
            rec = repos.get(repo_id)
            if rec is None:
                rec = {"id": repo_id, "name": name, "commits": []}
                repos[repo_id] = rec
            commits = rec["commits"]
            if isinstance(commits, list):
                commits.append({
                    "hash": commit.get("hash") or "",
                    "short": commit.get("short") or "",
                    "date": commit.get("date") or "",
                    "subject": commit.get("subject") or "",
                    "files": commit.get("files") or 0,
                })
    out: dict[str, list[dict[str, object]]] = {}
    for day in sorted(bucket):
        repos = list(bucket[day].values())
        for repo in repos:
            commits = repo["commits"]
            if isinstance(commits, list):
                commits.sort(key=lambda item: str(item.get("date") or ""), reverse=True)
        repos.sort(
            key=lambda item: str(item["commits"][0].get("date") or "") if isinstance(item.get("commits"), list) and item["commits"] else "",
            reverse=True,
        )
        out[day] = repos
    return out


def scan_branch(repo: Path, repo_id: str, branch: str, cfg: Config, cat: Cat) -> tuple[dict[str, object], int]:
    tip = git_text(repo, "rev-parse", branch).strip()
    short = tip[:7]
    commits, truncated_commits = load_commits(repo, branch, cfg.max_commits)
    updated = commits[0]["date"] if commits else ""
    raw_commits = load_raw(repo, branch, cfg.max_log)
    rows = ls_entries(repo, branch)
    entries: list[Entry] = []
    total = 0
    for mode, sha, size_s, path in rows:
        kind = kind_of(mode)
        try:
            size = int(size_s) if size_s.isdigit() else 0
        except ValueError:
            size = 0
        if kind == "file" and mode in ("100644", "100755"):
            total += size
        entry = Entry(path=path, mode=mode, kind=kind, binary=False, too_large=False, size=size, blob=sha)
        if kind == "submodule":
            entry.binary = True
            entries.append(entry)
            continue
        keep = cfg.max_raw_bytes if size <= cfg.max_raw_bytes else 8192
        blob = cat.get(sha, keep)
        fill_tip(entry, blob, cfg, repo_id, branch, cfg.out)
        entries.append(entry)

    entries.sort(key=lambda item: item.path)
    media_map: dict[str, str] = {}
    for entry in entries:
        if entry.media_url and safe_git_path(entry.path) == entry.path:
            media_map[entry.path] = entry.media_url
    truncated_entries = False
    if len(entries) > cfg.max_entries:
        truncated_entries = True
        readme = pick_readme(entries)
        kept = entries[:cfg.max_entries]
        if readme and all(item.path != readme.path for item in kept):
            kept.append(readme)
        entries = kept

    history = history_for(entries, raw_commits, cfg)
    tip_commit = commits[0] if commits else None
    for entry in entries:
        attach_history(entry, history.get(entry.path, []), cat, cfg, repo_id, branch, cfg.out, tip_commit)
    extra_hashes: set[str] = set()
    for revs in history.values():
        for rev in revs:
            extra_hashes.add(rev.hash)
    write_revisions(repo_id, commits, raw_commits, extra_hashes, cat, cfg)

    readme = pick_readme(entries)
    readme_text = None
    readme_path = None
    if readme and readme.text is not None and readme.size <= cfg.max_readme_bytes and not readme.binary:
        readme_text = readme.text
        readme_path = readme.path
    elif readme and not readme.binary and readme.size <= cfg.max_readme_bytes:
        blob = cat.get(f"{tip}:{readme.path}", cfg.max_readme_bytes)
        if blob and not blob.truncated:
            text = as_text(blob.data)
            if text is not None:
                readme_text = text
                readme_path = readme.path
    for entry in entries:
        if not entry.text:
            continue
        name = entry.path.rsplit("/", 1)[-1].lower()
        if name not in READMES and not name.endswith(".md") and not name.endswith(".markdown"):
            continue
        base = entry.path.rsplit("/", 1)[0] if "/" in entry.path else ""
        for target in markdown_image_targets(entry.text, base):
            if target in media_map:
                continue
            side = load_side(cat, f"{tip}:{target}", target, cfg)
            media = side.get("media")
            if isinstance(media, str):
                media_map[target] = media
    for entry in entries:
        entry.text = None

    zip_url = None
    prefix = archive_prefix(display_name(repo_id))
    dest = cfg.out / "zips" / repo_id / (branch_token(branch) + ".zip")
    try:
        zip_branch(repo, branch, dest, prefix)
        zip_url = branch_zip_url(repo_id, branch)
    except (GitError, OSError) as exc:
        log(f"  zip skipped {repo_id} {branch}: {exc}", cfg.quiet)
        zip_url = None

    payload = {
        "schema": SCHEMA,
        "id": repo_id,
        "name": display_name(repo_id),
        "branch": branch,
        "tip": tip,
        "short": short,
        "updated": updated,
        "bytes": total,
        "zip": zip_url,
        "truncatedCommits": truncated_commits,
        "commits": commits,
        "readmePath": readme_path,
        "readmeContent": readme_text,
        "media": media_map,
        "truncatedEntries": truncated_entries,
        "entries": [entry_json(entry) for entry in entries],
    }
    filename = branch_token(branch) + ".json"
    write_json(cfg.out / "branch" / repo_id / filename, payload)
    return payload, total


def scan_repo(
    path: Path, kind: str, cfg: Config,
) -> tuple[dict[str, object], dict[str, int], list[dict[str, object]], tuple[Path, str, str] | None]:
    repo_id = safe_repo_id(path.name)
    branches = list_branches(path)
    default = default_branch(path, branches)
    ordered = [default] + sorted(branch for branch in branches if branch != default) if default in branches else sorted(branches)
    if default not in branches and ordered:
        default = ordered[0]
    days, activity = collect_activity(path) if branches else ({}, [])
    description = git_description(git_dir_of(path, kind))
    log(f"scan {repo_id}  branches={len(branches)}  default={default or '-'}", cfg.quiet)

    if not ordered:
        summary = {
            "id": repo_id,
            "name": display_name(repo_id),
            "description": description,
            "language": "",
            "updated": "",
            "defaultBranch": default,
            "branches": [],
            "commitCount": 0,
            "bytes": 0,
            "empty": True,
        }
        return summary, days, activity, None

    cat = Cat(path)
    branch_payloads: list[dict[str, object]] = []
    try:
        for branch in ordered:
            payload, _total = scan_branch(path, repo_id, branch, cfg, cat)
            branch_payloads.append(payload)
    finally:
        cat.close()

    primary = next((item for item in branch_payloads if item["branch"] == default), branch_payloads[0])
    paths = [entry["path"] for entry in primary["entries"] if isinstance(entry, dict)]
    language = language_of([str(item) for item in paths])
    if not description:
        readme = primary.get("readmeContent")
        if isinstance(readme, str) and readme.strip():
            description = readme_blurb(readme)
    try:
        commit_count = int(git_text(path, "rev-list", "--count", "--all").strip() or "0")
    except (GitError, ValueError):
        commit_count = 0
    updated = ""
    for item in branch_payloads:
        stamp = str(item.get("updated") or "")
        if stamp > updated:
            updated = stamp
    summary = {
        "id": repo_id,
        "name": display_name(repo_id),
        "description": description,
        "language": language,
        "updated": updated,
        "defaultBranch": str(primary["branch"]),
        "branches": [str(item["branch"]) for item in branch_payloads],
        "commitCount": commit_count,
        "bytes": int(primary["bytes"]),
        "empty": False,
    }
    export = (path, str(primary["branch"]), display_name(repo_id))
    return summary, days, activity, export


def prepare_out(out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    for name in ("branch", "history", "raw", "zips", "blobs", "commit"):
        target = out / name
        if target.exists():
            shutil.rmtree(target)
    days_file = out / "days.json"
    if days_file.is_file():
        days_file.unlink()


def load_config(path: Path) -> dict[str, object]:
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        raise SystemExit(f"Cannot parse {path}: {exc}") from exc
    if not isinstance(data, dict):
        raise SystemExit(f"{path} must be a JSON object")
    return data


def collection_has_repo(directory: Path) -> bool:
    if not directory.is_dir():
        return False
    try:
        children = list(directory.iterdir())
    except OSError:
        return False
    return any(child.is_dir() and classify(child) for child in children)


def pick_collection(
    explicit: str | None,
    env: str | None,
    configured: object,
    local: Path,
    home: Path,
) -> Path:
    """Choose the directory of repositories to index.

    --repos and GITYARD_REPOS win. publish-repo.sh writes ~/gityard, and the
    README scan command does not pass --repos. A reposPath of ./repos is the
    previous default. It must not hide ~/gityard once that directory contains
    a repository, or a published project such as schematic.git never appears.
    """
    if explicit:
        return Path(explicit).expanduser().resolve()
    if env:
        return Path(env).expanduser().resolve()
    local_resolved = local.expanduser().resolve()
    home_resolved = home.expanduser().resolve()
    chosen: Path | None = None
    if isinstance(configured, str) and configured.strip():
        chosen = Path(configured).expanduser().resolve()
    if chosen == local_resolved and collection_has_repo(home_resolved):
        return home_resolved
    if chosen is not None:
        return chosen
    if home_resolved.is_dir():
        return home_resolved
    if local_resolved.is_dir():
        return local_resolved
    return home_resolved


def resolve_repos(explicit: str | None, config: dict[str, object]) -> Path:
    return pick_collection(
        explicit,
        os.environ.get("GITYARD_REPOS"),
        config.get("reposPath"),
        Path.cwd() / "repos",
        Path.home() / "gityard",
    )


def cfg_int(config: dict[str, object], key: str, default: int) -> int:
    value = config.get(key, default)
    try:
        number = int(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return default
    return number if number > 0 else default


def build_index(cfg: Config) -> int:
    if not cfg.repos.is_dir():
        print(f"Repository directory does not exist: {cfg.repos}", file=sys.stderr)
        print("Publish a working copy with scripts/publish-repo.sh, or pass --repos. See README.md.", file=sys.stderr)
        return 2
    log(f"scanning {cfg.repos}", cfg.quiet)
    log(f"writing {cfg.out}", cfg.quiet)
    prepare_out(cfg.out)
    summaries: list[dict[str, object]] = []
    days: Counter[str] = Counter()
    day_rows: list[tuple[str, str, list[dict[str, object]]]] = []
    exports: list[tuple[Path, str, str]] = []
    found = 0
    for child in sorted(cfg.repos.iterdir(), key=lambda item: item.name.lower()):
        if not child.is_dir():
            continue
        if is_reserved_name(child.name) or child.resolve() == cfg.out.resolve():
            if classify(child):
                log(
                    f"warning: {child.name} is a reserved name. "
                    f"{ASSETS_NAME} holds the scan index and was not indexed.",
                    False,
                )
            continue
        kind = classify(child)
        if not kind:
            continue
        found += 1
        try:
            summary, repo_days, activity, export = scan_repo(child, kind, cfg)
        except (GitError, OSError, subprocess.SubprocessError) as exc:
            log(f"error {child.name}: {exc}", cfg.quiet)
            failed_id = safe_repo_id(child.name)
            summary = {
                "id": failed_id,
                "name": display_name(failed_id),
                "description": "",
                "language": "",
                "updated": "",
                "defaultBranch": "",
                "branches": [],
                "commitCount": 0,
                "bytes": 0,
                "empty": True,
                "error": str(exc)[:400],
            }
            repo_days = {}
            activity = []
            export = None
        summaries.append(summary)
        days.update(repo_days)
        day_rows.append((str(summary["id"]), str(summary["name"]), activity))
        if export:
            exports.append(export)

    summaries.sort(key=lambda item: str(item["name"]).lower())
    summaries.sort(key=lambda item: str(item["updated"]), reverse=True)

    names = Counter(item[2] for item in exports)
    export_zip = None
    if exports:
        export_path = cfg.out / "zips" / "export-all.zip"
        export_path.parent.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(export_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for repo, branch, name in exports:
                prefix = archive_prefix(name) if names[name] == 1 else archive_prefix(repo.name)
                try:
                    add_archive(zf, repo, branch, prefix)
                except (GitError, OSError) as exc:
                    log(f"export skipped {repo.name}: {exc}", cfg.quiet)
        export_zip = "data/zips/export-all.zip"

    total_bytes = sum(int(item["bytes"]) for item in summaries)
    write_json(cfg.out / "days.json", {"schema": SCHEMA, "days": group_days(day_rows)})
    index = {
        "schema": SCHEMA,
        "generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "reposPath": str(cfg.repos),
        "readOnly": True,
        "totalBytes": total_bytes,
        "exportZip": export_zip,
        "contributions": {day: days[day] for day in sorted(days)},
        "repos": summaries,
    }
    write_json(cfg.out / "index.json", index)
    log(f"wrote {cfg.out / 'index.json'}  repos={found}  bytes={total_bytes}", cfg.quiet)
    return 0


def self_test() -> int:
    vectors = {
        "main": "main",
        "feature/hud": "feature%2Fhud",
        "a b": "a%20b",
        "signal.git": "signal.git",
        "ü": "%C3%BC",
        "100%": "100%25",
        "!": "!",
        "~": "~",
        "'": "'",
        "(": "(",
        ")": ")",
        "*": "*",
    }
    for raw, expected in vectors.items():
        got = js_encode(raw)
        if got != expected:
            print(f"js_encode({raw!r}) = {got!r}, want {expected!r}", file=sys.stderr)
            return 1
    if branch_json_url("field-notes", "main") != "data/branch/field-notes/main.json":
        print("branch url for main mismatched", file=sys.stderr)
        return 1
    feature = branch_json_url("field-notes", "feature/hud")
    if feature != "data/branch/field-notes/feature%252Fhud.json":
        print(f"branch url for feature/hud = {feature}", file=sys.stderr)
        return 1
    if branch_json_url("a b", "main") != "data/branch/a%20b/main.json":
        print("branch url for spaced id mismatched", file=sys.stderr)
        return 1

    sample = (
        b"aaa\x1fabc\x1fparent\x1f2026-01-01T00:00:00Z\x1fAda\x1frename\n"
        b":100644 100644 111 222 R100\x00old.txt\x00new.txt\x00\x00"
        b"aaa\x1fabc\x1fparent\x1f2026-01-01T00:00:00Z\x1fAda\x1fother\n"
        b":100644 100644 111 333 M\x00skip.txt\x00\x00"
        b"bbb\x1fbb\x1f\x1f2026-01-02T00:00:00Z\x1fAda\x1fadd\n"
        b":000000 100644 000 444 A\x00new.txt\x00"
    )
    parsed = parse_raw_log(sample)
    if len(parsed) != 3:
        print(f"parser count {len(parsed)}", file=sys.stderr)
        return 1
    if parsed[0].changes[0].status != "R100" or parsed[0].changes[0].old != "old.txt" or parsed[0].changes[0].new != "new.txt":
        print("rename parse failed", file=sys.stderr)
        return 1
    if parsed[2].changes[0].status != "A" or parsed[2].changes[0].new != "new.txt":
        print("add parse failed", file=sys.stderr)
        return 1
    if parsed[2].parents != []:
        print("root parents should be empty", file=sys.stderr)
        return 1
    if to_utc("2026-01-02T00:00:00Z") != "2026-01-02T00:00:00Z":
        print("utc conversion failed", file=sys.stderr)
        return 1
    blurb = readme_blurb("---\ndescription: Tactical notes\n---\n# Title\n\nHello **yard**.\n")
    if blurb != "Tactical notes":
        print(f"frontmatter blurb = {blurb!r}", file=sys.stderr)
        return 1
    blurb = readme_blurb("# Title\n\nLocal **observations** and *indexes*.\n")
    if "observations" not in blurb or "*" in blurb:
        print(f"paragraph blurb = {blurb!r}", file=sys.stderr)
        return 1
    if sanitize_text("hi\x00\x1b there\nline\t") != "hi there\nline\t":
        print("sanitize_text failed", file=sys.stderr)
        return 1
    if archive_prefix("schematic") != "schematic/":
        print("archive prefix schematic failed", file=sys.stderr)
        return 1
    if archive_prefix("../../etc") != "etc/":
        print("archive prefix traversal failed", file=sys.stderr)
        return 1
    if archive_prefix("../..") != "repo/":
        print("archive prefix empty failed", file=sys.stderr)
        return 1
    if safe_repo_id("schematic.git") != "schematic.git" or safe_repo_id("..") == "..":
        print("safe_repo_id failed", file=sys.stderr)
        return 1
    dumped = json.dumps(sanitize_json({"subject": "a\x00b<script>", "body": "x\ny\x1b"}), ensure_ascii=False)
    try:
        assert_json_text_safe(dumped)
    except ValueError as exc:
        print(exc, file=sys.stderr)
        return 1
    if "\x00" in dumped or "\x1b" in dumped or "<script>" not in dumped:
        print("sanitized json lost text or kept a control", file=sys.stderr)
        return 1
    if not self_test_collection():
        return 1
    if image_extension("preview/img-2026-11-schematic.gif") != ".gif":
        print("image extension gif failed", file=sys.stderr)
        return 1
    if image_extension("a/b.JPEG") != ".jpeg" or image_extension("notes.md") is not None:
        print("image extension filter failed", file=sys.stderr)
        return 1
    if not looks_like_image(b"GIF89a\x00\x00", ".gif"):
        print("gif magic failed", file=sys.stderr)
        return 1
    if looks_like_image(b"not a gif", ".gif"):
        print("gif magic false positive", file=sys.stderr)
        return 1
    schematic = markdown_image_targets(
        "Intro\n\n![Schematic](./preview/img-2026-11-schematic.gif)\n",
        "",
    )
    if schematic != ["preview/img-2026-11-schematic.gif"]:
        print(f"markdown image path = {schematic!r}", file=sys.stderr)
        return 1
    nested = markdown_image_targets("![x](../ok.png)", "docs")
    if nested != ["ok.png"]:
        print(f"markdown parent path = {nested!r}", file=sys.stderr)
        return 1
    if markdown_image_targets("![x](../../etc/passwd.png)", "docs"):
        print("markdown traversal was accepted", file=sys.stderr)
        return 1
    if markdown_image_targets("![x](javascript:alert.png)", ""):
        print("markdown javascript image was accepted", file=sys.stderr)
        return 1
    activity = (
        b"\x1eaaa\x1fabc\x1f2026-07-19T01:02:03-04:00\x1fFirst\n"
        b"src/a.txt\n"
        b"src/b.txt\n"
        b"\n"
        b"\x1eaaa\x1fabc\x1f2026-07-19T01:02:03-04:00\x1fFirst duplicate\n"
        b"other.txt\n"
        b"\n"
        b"\x1ebbb\x1fbb\x1f2026-07-20T00:00:00Z\x1fSecond\n"
        b"\n"
    )
    counted, parsed_commits = parse_activity(activity)
    if counted.get("2026-07-19") != 1 or counted.get("2026-07-20") != 1:
        print(f"activity days = {counted}", file=sys.stderr)
        return 1
    if len(parsed_commits) != 2 or parsed_commits[0].get("files") != 2 or parsed_commits[1].get("files") != 0:
        print(f"activity commits = {parsed_commits}", file=sys.stderr)
        return 1
    grouped = group_days([("signal", "signal", parsed_commits)])
    if list(grouped) != ["2026-07-19", "2026-07-20"]:
        print(f"grouped days = {list(grouped)}", file=sys.stderr)
        return 1
    if grouped["2026-07-19"][0]["commits"][0]["files"] != 2:
        print("grouped file count failed", file=sys.stderr)
        return 1
    with tempfile.TemporaryDirectory() as blob_tmp:
        blob_root = Path(blob_tmp)
        gif = b"GIF89a" + b"\x00" * 8
        first = publish_image(blob_root, "ab" * 20, ".gif", gif)
        second = publish_image(blob_root, "AB" * 20, ".gif", gif)
        if first != second or first != "data/blobs/" + ("ab" * 20) + ".gif":
            print(f"publish_image urls {first} {second}", file=sys.stderr)
            return 1
        stored = blob_root / "blobs" / (("ab" * 20) + ".gif")
        if not stored.is_file() or stored.read_bytes() != gif:
            print("publish_image did not store one blob", file=sys.stderr)
            return 1
        if publish_image(blob_root, "../etc", ".gif", gif) is not None:
            print("publish_image accepted a bad oid", file=sys.stderr)
            return 1
    print("scan-repos self-test ok")
    return 0


def self_test_collection() -> bool:
    """~/gityard wins over a legacy ./repos config when it already has a repo."""
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        local = root / "repos"
        home = root / "yard"
        local.mkdir()
        home.mkdir()
        subprocess.run(["git", "init", "--bare", "-b", "main", str(local / "empty.git")], check=True, capture_output=True)
        subprocess.run(["git", "init", "--bare", "-b", "main", str(home / "schematic.git")], check=True, capture_output=True)
        if pick_collection(None, None, str(local), local, home) != home.resolve():
            print("legacy ./repos config hid ~/gityard", file=sys.stderr)
            return False
        if pick_collection(str(local), None, str(home), local, home) != local.resolve():
            print("--repos did not override ~/gityard", file=sys.stderr)
            return False
        if pick_collection(None, str(local), str(home), local, home) != local.resolve():
            print("GITYARD_REPOS did not override ~/gityard", file=sys.stderr)
            return False
        custom = root / "elsewhere"
        custom.mkdir()
        if pick_collection(None, None, str(custom), local, home) != custom.resolve():
            print("custom reposPath was ignored", file=sys.stderr)
            return False
        if pick_collection(None, None, str(home), local, home) != home.resolve():
            print("reposPath ~/gityard was ignored", file=sys.stderr)
            return False
        shutil.rmtree(home / "schematic.git")
        if pick_collection(None, None, str(local), local, home) != local.resolve():
            print("empty ~/gityard replaced ./repos", file=sys.stderr)
            return False
        previous = Path.cwd()
        os.chdir(root)
        try:
            if pick_collection(None, None, "./repos", Path("repos"), home) != local.resolve():
                print("relative ./repos did not resolve to the local collection", file=sys.stderr)
                return False
            subprocess.run(["git", "init", "--bare", "-b", "main", str(home / "schematic.git")], check=True, capture_output=True)
            if pick_collection(None, None, "./repos", Path("repos"), home) != home.resolve():
                print("relative ./repos config hid ~/gityard/schematic.git", file=sys.stderr)
                return False
        finally:
            os.chdir(previous)
        shutil.rmtree(home)
        if pick_collection(None, None, None, local, home) != local.resolve():
            print("missing ~/gityard did not fall back to ./repos", file=sys.stderr)
            return False
    yard = Path("/tmp/gityard-self-test-yard")
    if resolve_out(None, None, "./data", yard, True) != (yard / ASSETS_NAME).resolve():
        print("explicit collection did not use its own .assets directory", file=sys.stderr)
        return False
    if resolve_out(None, None, "./data", yard, False) != (yard / ASSETS_NAME).resolve():
        print("legacy ./data outPath was not redirected", file=sys.stderr)
        return False
    custom_out = Path("/tmp/gityard-self-test-out")
    if resolve_out(str(custom_out), None, "~/gityard/.assets", yard, False) != custom_out.resolve():
        print("--out did not override outPath", file=sys.stderr)
        return False
    try:
        refuse_app_output(install_root() / "data")
    except SystemExit:
        pass
    else:
        print("install-folder output was accepted", file=sys.stderr)
        return False
    if not is_reserved_name(".assets") or not is_reserved_name(".assets.git"):
        print("reserved name check failed", file=sys.stderr)
        return False
    if is_reserved_name("schematic.git"):
        print("ordinary repo was treated as reserved", file=sys.stderr)
        return False
    return True


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Index local git repositories for Gityard.")
    parser.add_argument("--repos", help="Directory of bare or working repositories. Overrides config and GITYARD_REPOS.")
    parser.add_argument(
        "--out",
        help="Output directory for JSON, raw files, and image blobs. "
        "Default is <collection>/.assets, or outPath when the collection is not overridden. "
        "A path inside the gityard install folder is refused.",
    )
    parser.add_argument("--config", default="gityard.config.json", help="JSON config path. Missing file is fine.")
    parser.add_argument("--self-test", action="store_true", help="Check the path codec and log parser, then exit.")
    parser.add_argument("--quiet", action="store_true")
    args = parser.parse_args(argv)
    if args.self_test:
        return self_test()

    config = load_config(Path(args.config).expanduser())
    repos = resolve_repos(args.repos, config)
    repos_was_explicit = bool(args.repos or os.environ.get("GITYARD_REPOS"))
    try:
        out = resolve_out(args.out, os.environ.get("GITYARD_OUT"), config.get("outPath"), repos, repos_was_explicit)
    except SystemExit as exc:
        print(exc, file=sys.stderr)
        return 2

    cfg = Config(
        repos=repos,
        out=out,
        max_file_bytes=cfg_int(config, "maxFileBytes", 262144),
        max_raw_bytes=cfg_int(config, "maxRawBytes", 8388608),
        max_readme_bytes=cfg_int(config, "maxReadmeBytes", 200000),
        max_commits=cfg_int(config, "maxCommits", 300),
        max_file_history=cfg_int(config, "maxFileHistory", 24),
        max_content_versions=cfg_int(config, "maxContentVersions", 8),
        max_log=cfg_int(config, "maxLog", 5000),
        max_entries=cfg_int(config, "maxEntries", 8000),
        quiet=args.quiet,
    )
    return build_index(cfg)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
