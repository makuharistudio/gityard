/** Hash routes. The server only ever sees index.html; deep links live after #. */

/**
 * @typedef {Object} Route
 * @property {"home"|"repo"|"file"|"day"|"rev"} page
 * @property {string} [repoId]
 * @property {string} [branch] Unset means the repo's default branch.
 * @property {string} [path] Directory on a repo page, file path on a file page, or selected file on a revision page.
 * @property {string} [dir] Directory inside a revision's changed-file tree.
 * @property {"history"} [view]
 * @property {string} [commit] Selected file revision, or the commit shown on a revision page.
 * @property {string} [year] Home heatmap year: "last" or a calendar year.
 * @property {string} [day] Heatmap day, YYYY-MM-DD.
 * @property {number} [pageNum]
 */

/**
 * @param {string} value
 * @returns {string}
 */
function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * @param {URLSearchParams} params
 * @returns {number}
 */
function pageNum(params) {
  const n = Number(params.get("page") || "1");
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.floor(n);
}

/**
 * @param {string} hash
 * @returns {Route}
 */
export function parseHash(hash) {
  const bare = hash.startsWith("#") ? hash.slice(1) : hash;
  const qAt = bare.indexOf("?");
  const path = (qAt === -1 ? bare : bare.slice(0, qAt)) || "/";
  const params = new URLSearchParams(qAt === -1 ? "" : bare.slice(qAt + 1));
  const clean = path.startsWith("/") ? path : `/${path}`;
  if (clean === "/") {
    return { page: "home", year: params.get("year") || "last" };
  }
  const day = /^\/d\/(\d{4}-\d{2}-\d{2})\/?$/.exec(clean);
  if (day?.[1]) return { page: "day", day: day[1] };
  const match = /^\/r\/([^/]+)\/?$/.exec(clean);
  if (!match?.[1]) return { page: "home", year: "last" };
  const repoId = safeDecode(match[1]);
  const branch = params.get("branch") || undefined;
  const file = params.get("file");
  const commit = params.get("commit") || undefined;
  const rev = params.get("rev");
  const num = pageNum(params);
  if (rev !== null) {
    return {
      page: "rev",
      repoId,
      branch,
      commit: rev,
      path: file || undefined,
      dir: params.get("dir") || undefined,
      pageNum: num,
    };
  }
  if (file !== null) {
    return {
      page: "file",
      repoId,
      branch,
      path: file,
      commit,
      pageNum: num,
    };
  }
  const view = params.get("view") === "history" ? "history" : undefined;
  const dir = params.get("dir") || undefined;
  return {
    page: "repo",
    repoId,
    branch,
    path: dir,
    view,
    pageNum: num,
  };
}

/**
 * @param {Route} route
 * @returns {string}
 */
export function href(route) {
  if (route.page === "home") {
    if (route.year && route.year !== "last" && /^\d{4}$/.test(route.year)) {
      return `#/?year=${encodeURIComponent(route.year)}`;
    }
    return "#/";
  }
  if (route.page === "day") {
    if (route.day && /^\d{4}-\d{2}-\d{2}$/.test(route.day)) return `#/d/${route.day}`;
    return "#/";
  }
  const id = encodeURIComponent(route.repoId ?? "");
  const params = new URLSearchParams();
  if (route.branch) params.set("branch", route.branch);
  if (route.page === "rev") {
    if (route.commit) params.set("rev", route.commit);
    if (route.dir) params.set("dir", route.dir);
    if (route.path) params.set("file", route.path);
    if (route.pageNum && route.pageNum > 1) params.set("page", String(route.pageNum));
  } else if (route.page === "file") {
    params.set("file", route.path ?? "");
    if (route.commit) params.set("commit", route.commit);
  } else {
    if (route.path) params.set("dir", route.path);
    if (route.view === "history") params.set("view", "history");
    if (route.pageNum && route.pageNum > 1) params.set("page", String(route.pageNum));
  }
  const qs = params.toString();
  return qs ? `#/r/${id}?${qs}` : `#/r/${id}`;
}

/**
 * @returns {Route}
 */
export function currentRoute() {
  return parseHash(location.hash);
}

/**
 * @param {Route} route
 */
export function navigate(route) {
  const next = href(route);
  if (`#${location.hash.replace(/^#/, "")}` === next || location.hash === next) return;
  location.hash = next;
}
