/**
 * Paths and URLs.
 *
 * python's http.server decodes %2F into a directory separator. Branch names
 * may contain slashes, so the file on disk is named with a single
 * encodeURIComponent pass (the letters "%2F" are literal) and the URL encodes
 * that filename a second time. The server decodes once and opens the literal name.
 *
 * Repo ids and file path segments cannot contain a slash, so those are encoded once.
 * Every value that came from Git or from the hash is checked before it is used
 * as a URL, a download name, or a DOM id.
 */

/**
 * @param {string} value
 * @returns {boolean}
 */
function hasControls(value) {
  return /[\u0000-\u001F\u007F]/.test(value);
}

/**
 * Normalize a repo-relative path.
 * Reject absolute paths, traversal, null bytes, backslashes, and control characters.
 * @param {string} path
 * @returns {string|null}
 */
export function safeRel(path) {
  if (typeof path !== "string") return null;
  if (hasControls(path) || path.includes("\\")) return null;
  if (path.startsWith("/") || path.startsWith("\\")) return null;
  if (/^[a-zA-Z]:/.test(path)) return null;
  /** @type {string[]} */
  const clean = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") return null;
    clean.push(part);
  }
  return clean.join("/");
}

/**
 * A scanner path may be shown and routed only when it is already canonical.
 * @param {unknown} path
 * @returns {path is string}
 */
export function trustedPath(path) {
  return typeof path === "string" && path !== "" && safeRel(path) === path;
}

/**
 * @param {string} path
 * @returns {string}
 */
export function parentPath(path) {
  const cut = path.lastIndexOf("/");
  return cut === -1 ? "" : path.slice(0, cut);
}

/**
 * @param {string} path
 * @returns {string}
 */
export function baseName(path) {
  const cut = String(path).lastIndexOf("/");
  const slash = String(path).lastIndexOf("\\");
  const at = Math.max(cut, slash);
  return at === -1 ? String(path) : String(path).slice(at + 1);
}

/**
 * One repository directory name. No separators and no traversal segment.
 * @param {unknown} id
 * @returns {string|null}
 */
export function safeRepoId(id) {
  if (typeof id !== "string" || id === "" || id === "." || id === "..") return null;
  if (hasControls(id) || id.includes("/") || id.includes("\\")) return null;
  return id;
}

/**
 * A git branch name. Slashes are allowed. Each segment must be a real name.
 * @param {unknown} name
 * @returns {string|null}
 */
export function safeBranchName(name) {
  if (typeof name !== "string" || name === "") return null;
  if (hasControls(name) || name.includes("\\")) return null;
  if (name.startsWith("/") || name.endsWith("/")) return null;
  for (const part of name.split("/")) {
    if (part === "" || part === "." || part === "..") return null;
  }
  return name;
}

/**
 * A single filename for the download attribute. Directories are discarded.
 * @param {string} name
 * @returns {string}
 */
export function safeDownloadName(name) {
  const base = baseName(String(name || ""));
  let out = "";
  for (const ch of base) {
    const code = ch.codePointAt(0) || 0;
    if (code < 32 || code === 127) continue;
    out += ch;
  }
  out = out.trim();
  if (!out || out === "." || out === "..") return "download";
  return out.slice(0, 180);
}

/**
 * A DOM id made only of ASCII letters, digits, "_" and "-".
 * @param {string} value
 * @returns {string}
 */
export function safeDomId(value) {
  const text = String(value || "").replace(/[^A-Za-z0-9_-]/g, "");
  if (!text || /^[0-9-]/.test(text)) return "";
  return text.slice(0, 80);
}

/**
 * Accept a URL the page itself is allowed to navigate to or fetch.
 * Hash routes, same-folder data files, http(s), and mailto pass.
 * javascript:, data:, protocol-relative, absolute paths, and ".." do not.
 * @param {string} value
 * @returns {boolean}
 */
export function isSafeHref(value) {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed !== value || hasControls(trimmed)) return false;
  if (trimmed.startsWith("#")) return trimmed === "#" || trimmed.startsWith("#/");
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    if (/^(javascript|data|vbscript):/i.test(trimmed)) return false;
    if (/^https?:\/\//i.test(trimmed)) return true;
    return /^mailto:[^\s]+$/i.test(trimmed);
  }
  if (trimmed.startsWith("//") || trimmed.startsWith("/") || trimmed.startsWith("\\")) return false;
  if (trimmed.includes("\\")) return false;
  const path = trimmed.split("?")[0]?.split("#")[0] ?? "";
  if (!path.startsWith("data/")) return false;
  // A single %2F or %2E is a separator or a dot after the server decodes once.
  // Double-encoded branch names contain %252F, which does not match this.
  if (/%(?:00|2e|2f|5c)/i.test(path)) return false;
  const parts = path.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) return false;
  return true;
}

/**
 * Scanner-provided asset URL, or "" when it is not a safe data/ path.
 * @param {unknown} url
 * @returns {string}
 */
export function safeAssetUrl(url) {
  if (typeof url !== "string" || !isSafeHref(url)) return "";
  return url;
}

const IMAGE_EXT = /\.(gif|png|svg|jpe?g|webp)$/i;

/**
 * Supported picture suffix. The query string and fragment are ignored.
 * @param {string} path
 * @returns {boolean}
 */
export function isImagePath(path) {
  if (typeof path !== "string") return false;
  const clean = path.split("?")[0]?.split("#")[0] ?? "";
  return IMAGE_EXT.test(clean);
}

/**
 * Content-addressed commit document. The hash is the git commit id.
 * @param {string} id
 * @param {string} hash
 * @returns {string}
 */
export function commitUrl(id, hash) {
  if (!safeRepoId(id)) return "";
  if (typeof hash !== "string" || !/^[0-9a-fA-F]{7,64}$/.test(hash)) return "";
  const url = `data/commit/${encodeURIComponent(id)}/${hash.toLowerCase()}.json`;
  return isSafeHref(url) ? url : "";
}

/**
 * @param {string} id
 * @param {string} branch
 * @returns {string}
 */
export function branchUrl(id, branch) {
  if (!safeRepoId(id) || !safeBranchName(branch)) return "";
  const filename = `${encodeURIComponent(branch)}.json`;
  const url = `data/branch/${encodeURIComponent(id)}/${encodeURIComponent(filename)}`;
  return isSafeHref(url) ? url : "";
}

/**
 * Cache-bust download links after a rescan without renaming files.
 * @param {string} url
 * @param {string} generated
 * @returns {string}
 */
export function withVersion(url, generated) {
  if (!url || !isSafeHref(url)) return "";
  const join = url.includes("?") ? "&" : "?";
  const next = `${url}${join}v=${encodeURIComponent(generated)}`;
  return isSafeHref(next) ? next : "";
}
