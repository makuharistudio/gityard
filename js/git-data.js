/**
 * Loads the static index. The browser never runs git and never writes a repo.
 * scripts/scan-repos.py is the only thing that talks to git, and it only reads.
 * JSON is treated as untrusted: shapes are checked, paths that are not canonical
 * are dropped, and asset URLs are not followed unless they stay under data/.
 */

import { branchUrl, commitUrl, safeAssetUrl, safeBranchName, safeRepoId, trustedPath } from "./paths.js";

/**
 * @typedef {import("./types.js").IndexFile} IndexFile
 * @typedef {import("./types.js").RepoSummary} RepoSummary
 * @typedef {import("./types.js").BranchFile} BranchFile
 * @typedef {import("./types.js").TreeEntry} TreeEntry
 * @typedef {import("./types.js").CommitMeta} CommitMeta
 * @typedef {import("./types.js").FileDoc} FileDoc
 * @typedef {import("./types.js").FileRevision} FileRevision
 * @typedef {import("./types.js").EntryKind} EntryKind
 * @typedef {import("./types.js").ContentReason} ContentReason
 * @typedef {import("./types.js").BaselineReason} BaselineReason
 */

export class DataError extends Error {
  /**
   * @param {string} message
   */
  constructor(message) {
    super(message);
    this.name = "DataError";
  }
}

/** @type {Promise<IndexFile>|null} */
let indexPromise = null;
/** @type {Map<string, Promise<BranchFile>>} */
const branchCache = new Map();
/** @type {Map<string, Promise<FileDoc>>} */
const fileCache = new Map();
/** @type {Promise<import("./types.js").DaysFile>|null} */
let daysPromise = null;
/** @type {Map<string, Promise<import("./types.js").RevisionDoc>>} */
const revisionCache = new Map();

/**
 * @param {unknown} value
 * @param {number} [cap]
 * @returns {string}
 */
function str(value, cap = 8000) {
  if (typeof value !== "string") return "";
  return value.length > cap ? value.slice(0, cap) : value;
}

/**
 * @param {unknown} value
 * @returns {number}
 */
function num(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

/**
 * @param {unknown} value
 * @returns {EntryKind}
 */
function kindOf(value) {
  if (value === "symlink" || value === "submodule" || value === "file") return value;
  return "file";
}

/**
 * @param {unknown} value
 * @returns {ContentReason}
 */
function reasonOf(value) {
  if (
    value === "ok" || value === "binary" || value === "too-large" || value === "missing" ||
    value === "not-indexed" || value === "symlink" || value === "submodule" || value === "deleted"
  ) return value;
  return "missing";
}

/**
 * @param {unknown} value
 * @returns {Record<string, number>}
 */
function countsOf(value) {
  if (!value || typeof value !== "object") return {};
  /** @type {Record<string, number>} */
  const out = {};
  for (const [key, count] of Object.entries(value)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
    const n = Number(count);
    if (!Number.isFinite(n) || n <= 0) continue;
    out[key] = Math.min(Math.floor(n), 1000000);
  }
  return out;
}

/**
 * @param {unknown} raw
 * @returns {RepoSummary|null}
 */
function repoOf(raw) {
  if (!raw || typeof raw !== "object") return null;
  const row = /** @type {Record<string, unknown>} */ (raw);
  const id = safeRepoId(row.id);
  if (!id) return null;
  const branches = Array.isArray(row.branches)
    ? row.branches.map((item) => safeBranchName(item)).filter((item) => item !== null)
    : [];
  const fallback = str(row.defaultBranch, 200);
  const defaultBranch = safeBranchName(fallback) || branches[0] || fallback;
  return {
    id,
    name: str(row.name, 300) || id,
    description: str(row.description, 500),
    language: str(row.language, 80),
    updated: str(row.updated, 40),
    defaultBranch,
    branches,
    commitCount: num(row.commitCount),
    bytes: num(row.bytes),
    empty: row.empty === true || branches.length === 0,
    error: typeof row.error === "string" && row.error ? str(row.error, 500) : undefined,
  };
}

/**
 * @param {unknown} raw
 * @returns {IndexFile}
 */
function indexOf(raw) {
  if (!raw || typeof raw !== "object") throw new DataError("data/index.json is not a gityard index (schema 1).");
  const row = /** @type {Record<string, unknown>} */ (raw);
  if (row.schema !== 1 || !Array.isArray(row.repos)) {
    throw new DataError("data/index.json is not a gityard index (schema 1).");
  }
  const exportZip = safeAssetUrl(row.exportZip);
  return {
    schema: 1,
    generated: str(row.generated, 40),
    reposPath: str(row.reposPath, 500),
    readOnly: true,
    totalBytes: num(row.totalBytes),
    exportZip: exportZip || null,
    contributions: countsOf(row.contributions),
    repos: row.repos.map(repoOf).filter((item) => item !== null),
  };
}

/**
 * @param {unknown} raw
 * @returns {CommitMeta|null}
 */
function commitOf(raw) {
  if (!raw || typeof raw !== "object") return null;
  const row = /** @type {Record<string, unknown>} */ (raw);
  const hash = str(row.hash, 80);
  if (!/^[0-9a-fA-F]+$/.test(hash)) return null;
  return {
    hash,
    short: str(row.short, 20) || hash.slice(0, 7),
    author: str(row.author, 300),
    email: str(row.email, 300),
    date: str(row.date, 40),
    subject: str(row.subject, 500),
    body: str(row.body, 8000),
  };
}

/**
 * @param {unknown} raw
 * @returns {TreeEntry|null}
 */
function entryOf(raw) {
  if (!raw || typeof raw !== "object") return null;
  const row = /** @type {Record<string, unknown>} */ (raw);
  if (!trustedPath(row.path)) return null;
  const path = /** @type {string} */ (row.path);
  const rawUrl = safeAssetUrl(row.raw);
  const history = safeAssetUrl(row.history);
  return {
    path,
    mode: str(row.mode, 10),
    kind: kindOf(row.kind),
    binary: row.binary === true,
    tooLarge: row.tooLarge === true,
    size: num(row.size),
    blob: str(row.blob, 80),
    download: rawUrl !== "",
    raw: rawUrl || null,
    media: safeAssetUrl(row.media) || null,
    image: row.image === true,
    history: history || null,
    commit: str(row.commit, 20),
    commitFull: str(row.commitFull, 80),
    subject: str(row.subject, 500),
    author: str(row.author, 300),
    date: str(row.date, 40),
  };
}

/**
 * @param {unknown} raw
 * @param {string} branch
 * @returns {BranchFile}
 */
function branchOf(raw, branch) {
  if (!raw || typeof raw !== "object") throw new DataError(`Branch index for ${branch} is unreadable.`);
  const row = /** @type {Record<string, unknown>} */ (raw);
  if (row.schema !== 1 || !Array.isArray(row.entries) || !Array.isArray(row.commits)) {
    throw new DataError(`Branch index for ${branch} is unreadable.`);
  }
  const id = safeRepoId(row.id);
  if (!id) throw new DataError(`Branch index for ${branch} is unreadable.`);
  const readmePath = trustedPath(row.readmePath) ? /** @type {string} */ (row.readmePath) : null;
  const zip = safeAssetUrl(row.zip);
  return {
    schema: 1,
    id,
    name: str(row.name, 300) || id,
    branch: safeBranchName(row.branch) || branch,
    tip: str(row.tip, 80),
    short: str(row.short, 20),
    updated: str(row.updated, 40),
    bytes: num(row.bytes),
    zip: zip || null,
    truncatedCommits: row.truncatedCommits === true,
    commits: row.commits.map(commitOf).filter((item) => item !== null),
    readmePath,
    readmeContent: typeof row.readmeContent === "string" ? row.readmeContent.slice(0, 200000) : null,
    media: mediaMapOf(row.media),
    truncatedEntries: row.truncatedEntries === true,
    entries: row.entries.map(entryOf).filter((item) => item !== null),
  };
}

/**
 * @param {unknown} raw
 * @returns {FileRevision|null}
 */
function revisionOf(raw) {
  if (!raw || typeof raw !== "object") return null;
  const row = /** @type {Record<string, unknown>} */ (raw);
  const hash = str(row.hash, 80);
  if (!/^[0-9a-fA-F]+$/.test(hash)) return null;
  return {
    hash,
    short: str(row.short, 20) || hash.slice(0, 7),
    author: str(row.author, 300),
    date: str(row.date, 40),
    subject: str(row.subject, 500),
    content: typeof row.content === "string" ? row.content : null,
    media: safeAssetUrl(row.media) || null,
    image: row.image === true,
    reason: reasonOf(row.reason),
  };
}

/**
 * @param {unknown} value
 * @returns {Record<string, string>}
 */
function mediaMapOf(value) {
  if (!value || typeof value !== "object") return {};
  /** @type {Record<string, string>} */
  const out = {};
  for (const [key, url] of Object.entries(value)) {
    if (!trustedPath(key)) continue;
    const safe = safeAssetUrl(url);
    if (!safe) continue;
    out[key] = safe;
  }
  return out;
}

/**
 * @param {unknown} value
 * @returns {import("./types.js").BaselineReason}
 */
function baselineReason(value) {
  if (
    value === "ok" || value === "added" || value === "binary" || value === "too-large" ||
    value === "missing" || value === "not-indexed" || value === "truncated"
  ) return value;
  return "missing";
}

/**
 * @param {unknown} raw
 * @returns {FileDoc}
 */
function fileOf(raw) {
  if (!raw || typeof raw !== "object") throw new DataError("File history is unreadable.");
  const row = /** @type {Record<string, unknown>} */ (raw);
  if (row.schema !== 1 || !Array.isArray(row.history) || !trustedPath(row.path)) {
    throw new DataError("File history is unreadable.");
  }
  return {
    schema: 1,
    path: /** @type {string} */ (row.path),
    kind: kindOf(row.kind),
    binary: row.binary === true,
    tooLarge: row.tooLarge === true,
    size: num(row.size),
    history: row.history.map(revisionOf).filter((item) => item !== null),
    baseline: typeof row.baseline === "string" ? row.baseline : null,
    baselineReason: baselineReason(row.baselineReason),
    baselineMedia: safeAssetUrl(row.baselineMedia) || null,
    baselineImage: row.baselineImage === true,
  };
}

/**
 * @param {unknown} raw
 * @returns {import("./types.js").RevFile|null}
 */
function revFileOf(raw) {
  if (!raw || typeof raw !== "object") return null;
  const row = /** @type {Record<string, unknown>} */ (raw);
  if (!trustedPath(row.path)) return null;
  return {
    path: /** @type {string} */ (row.path),
    oldPath: trustedPath(row.oldPath) ? /** @type {string} */ (row.oldPath) : /** @type {string} */ (row.path),
    status: str(row.status, 16),
    image: row.image === true,
    binary: row.binary === true,
    size: num(row.size),
    content: typeof row.content === "string" ? row.content : null,
    reason: str(row.reason, 40) || "missing",
    media: safeAssetUrl(row.media) || null,
    baseline: typeof row.baseline === "string" ? row.baseline : null,
    baselineReason: str(row.baselineReason, 40) || "missing",
    baselineMedia: safeAssetUrl(row.baselineMedia) || null,
    baselineImage: row.baselineImage === true,
  };
}

/**
 * @param {unknown} raw
 * @param {string} hash
 * @returns {import("./types.js").RevisionDoc}
 */
function revisionDocOf(raw, hash) {
  if (!raw || typeof raw !== "object") throw new DataError(`Revision ${hash} is unreadable.`);
  const row = /** @type {Record<string, unknown>} */ (raw);
  const got = str(row.hash, 80).toLowerCase();
  if (row.schema !== 1 || !/^[0-9a-f]{7,64}$/.test(got) || !Array.isArray(row.files)) {
    throw new DataError(`Revision ${hash} is unreadable.`);
  }
  return {
    schema: 1,
    hash: got,
    short: str(row.short, 20) || got.slice(0, 7),
    author: str(row.author, 300),
    email: str(row.email, 300),
    date: str(row.date, 40),
    subject: str(row.subject, 500),
    body: str(row.body, 8000),
    files: row.files.map(revFileOf).filter((item) => item !== null),
  };
}

/**
 * @param {unknown} raw
 * @returns {import("./types.js").DaysFile}
 */
function daysOf(raw) {
  if (!raw || typeof raw !== "object") throw new DataError("data/days.json is unreadable.");
  const row = /** @type {Record<string, unknown>} */ (raw);
  if (row.schema !== 1 || !row.days || typeof row.days !== "object") {
    throw new DataError("data/days.json is unreadable.");
  }
  /** @type {Record<string, import("./types.js").DayRepo[]>} */
  const days = {};
  for (const [day, repos] of Object.entries(row.days)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Array.isArray(repos)) continue;
    /** @type {import("./types.js").DayRepo[]} */
    const list = [];
    for (const item of repos) {
      if (!item || typeof item !== "object") continue;
      const repo = /** @type {Record<string, unknown>} */ (item);
      const id = safeRepoId(repo.id);
      if (!id || !Array.isArray(repo.commits)) continue;
      /** @type {import("./types.js").DayCommit[]} */
      const commits = [];
      for (const rawCommit of repo.commits) {
        if (!rawCommit || typeof rawCommit !== "object") continue;
        const commit = /** @type {Record<string, unknown>} */ (rawCommit);
        const hash = str(commit.hash, 80).toLowerCase();
        if (!/^[0-9a-f]{7,64}$/.test(hash)) continue;
        commits.push({
          hash,
          short: str(commit.short, 20) || hash.slice(0, 7),
          date: str(commit.date, 40),
          subject: str(commit.subject, 500),
          files: num(commit.files),
        });
      }
      list.push({ id, name: str(repo.name, 300) || id, commits });
    }
    days[day] = list;
  }
  return { schema: 1, days };
}

/**
 * @template T
 * @param {string} url
 * @returns {Promise<T>}
 */
async function fetchJson(url) {
  if (!safeAssetUrl(url) && url !== "data/index.json") {
    throw new DataError(`Rejected ${url}.`);
  }
  /** @type {Response} */
  let response;
  try {
    response = await fetch(url, { cache: "no-cache", headers: { Accept: "application/json" } });
  } catch {
    throw new DataError(`Cannot reach ${url}. Serve with python3 scripts/serve.py, not file://.`);
  }
  if (response.status === 404) {
    throw new DataError(`Missing ${url}. Run python3 scripts/scan-repos.py, then reload.`);
  }
  if (!response.ok) throw new DataError(`${url} returned ${response.status}`);
  try {
    return /** @type {T} */ (await response.json());
  } catch {
    throw new DataError(`${url} is not valid JSON`);
  }
}

/**
 * @returns {Promise<IndexFile>}
 */
export function loadIndex() {
  if (!indexPromise) {
    indexPromise = fetchJson("data/index.json")
      .then((index) => indexOf(index))
      .catch((/** @type {unknown} */ error) => {
        indexPromise = null;
        throw error;
      });
  }
  return indexPromise;
}

/**
 * @param {string} id
 * @param {string} branch
 * @returns {Promise<BranchFile>}
 */
export function loadBranch(id, branch) {
  const url = branchUrl(id, branch);
  if (!url) return Promise.reject(new DataError("Branch path was rejected."));
  const key = `${id}\0${branch}`;
  let pending = branchCache.get(key);
  if (!pending) {
    pending = fetchJson(url)
      .then((file) => branchOf(file, branch))
      .catch((/** @type {unknown} */ error) => {
        branchCache.delete(key);
        throw error;
      });
    branchCache.set(key, pending);
  }
  return pending;
}

/**
 * @param {string} url
 * @returns {Promise<FileDoc>}
 */
export function loadFileDoc(url) {
  const safe = safeAssetUrl(url);
  if (!safe) return Promise.reject(new DataError("File history URL was rejected."));
  let pending = fileCache.get(safe);
  if (!pending) {
    pending = fetchJson(safe)
      .then((file) => fileOf(file))
      .catch((/** @type {unknown} */ error) => {
        fileCache.delete(safe);
        throw error;
      });
    fileCache.set(safe, pending);
  }
  return pending;
}

/**
 * @returns {Promise<import("./types.js").DaysFile>}
 */
export function loadDays() {
  if (!daysPromise) {
    daysPromise = fetchJson("data/days.json")
      .then((file) => daysOf(file))
      .catch((/** @type {unknown} */ error) => {
        daysPromise = null;
        throw error;
      });
  }
  return daysPromise;
}

/**
 * @param {string} id
 * @param {string} hash
 * @returns {Promise<import("./types.js").RevisionDoc>}
 */
export function loadRevision(id, hash) {
  const url = commitUrl(id, hash);
  if (!url) return Promise.reject(new DataError("Revision path was rejected."));
  let pending = revisionCache.get(url);
  if (!pending) {
    pending = fetchJson(url)
      .then((file) => revisionDocOf(file, hash))
      .catch((/** @type {unknown} */ error) => {
        revisionCache.delete(url);
        throw error;
      });
    revisionCache.set(url, pending);
  }
  return pending;
}

/**
 * @param {unknown} error
 * @returns {string}
 */
export function errorText(error) {
  if (error instanceof Error && error.message) return error.message;
  return "Unknown error";
}
