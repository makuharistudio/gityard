/**
 * Repository file list and README.
 */

import { emptyState, h } from "./dom.js";
import { formatBytes, relativeTime } from "./format.js";
import { renderMarkdown } from "./markdown.js";
import { baseName, isImagePath, parentPath, safeAssetUrl, safeRel, trustedPath, withVersion } from "./paths.js";
import { href } from "./router.js";
import { stamp } from "./timezone.js";
import { listDirectory, paginate } from "./tree.js";

/**
 * @typedef {import("./router.js").Route} Route
 * @typedef {import("./types.js").BranchFile} BranchFile
 * @typedef {import("./types.js").CommitMeta} CommitMeta
 * @typedef {import("./types.js").RepoSummary} RepoSummary
 * @typedef {import("./types.js").TreeEntry} TreeEntry
 * @typedef {import("./tree.js").DirRow} DirRow
 */

/**
 * @typedef {{kind: "up", path: string}|{kind: "dir", row: DirRow}|{kind: "file", entry: TreeEntry}} Row
 */

/**
 * @param {string} repoId
 * @param {string} repoName
 * @param {string} branch
 * @param {string} path
 * @returns {HTMLElement}
 */
export function renderCrumbs(repoId, repoName, branch, path) {
  const nav = h("nav", { class: "crumbs", "aria-label": "Path" });
  const atRoot = path === "";
  nav.append(
    atRoot
      ? h("span", { class: "crumb-leaf" }, repoName)
      : h("a", { href: href({ page: "repo", repoId, branch }) }, repoName),
  );
  const parts = path ? path.split("/") : [];
  parts.forEach((part, index) => {
    nav.append(h("span", { class: "crumb-sep" }, "/"));
    const sub = parts.slice(0, index + 1).join("/");
    const last = index === parts.length - 1;
    if (last) nav.append(h("span", { class: "crumb-leaf" }, part));
    else nav.append(h("a", { href: href({ page: "repo", repoId, branch, path: sub }) }, part));
  });
  return nav;
}

/**
 * @param {string} value
 * @returns {string}
 */
function decodeURIComponentSafe(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Resolve a README-relative link. Absolute paths and traversal return null.
 * @param {string} baseDir
 * @param {string} rel
 * @returns {string|null}
 */
function normalizeRepoPath(baseDir, rel) {
  const noHash = rel.split("#")[0]?.split("?")[0] ?? "";
  if (!noHash || /[\u0000-\u001F\u007F]/.test(noHash)) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(noHash)) return null;
  if (noHash.startsWith("/") || noHash.startsWith("\\") || /^[a-zA-Z]:/.test(noHash)) return null;
  /** @type {string[]} */
  const stack = baseDir ? baseDir.split("/") : [];
  for (const part of noHash.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (stack.length === 0) return null;
      stack.pop();
      continue;
    }
    const decoded = decodeURIComponentSafe(part);
    if (decoded === "" || decoded === "." || decoded === ".." || decoded.includes("/") || decoded.includes("\\")) return null;
    if (/[\u0000-\u001F\u007F]/.test(decoded)) return null;
    stack.push(decoded);
  }
  const joined = stack.join("/");
  return trustedPath(joined) || joined === "" ? joined : null;
}

/**
 * @param {string|null} readmePath
 * @returns {string}
 */
function readmeDir(readmePath) {
  if (!readmePath) return "";
  return parentPath(readmePath);
}

/**
 * @param {RepoSummary} summary
 * @param {BranchFile} branch
 * @param {Route} route
 * @param {string} generated
 * @returns {HTMLElement}
 */
export function renderRepo(summary, branch, route, generated) {
  const page = h("div", { class: "page" });
  const dir = safeRel(route.path || "") ?? "";
  const listing = listDirectory(branch.entries, dir);
  /** @type {Row[]} */
  const rows = [];
  if (dir) rows.push({ kind: "up", path: parentPath(dir) });
  for (const row of listing.dirs) rows.push({ kind: "dir", row });
  for (const entry of listing.files) rows.push({ kind: "file", entry });
  const slice = paginate(rows, route.pageNum ?? 1);

  const block = h("section", { class: "block", id: "file-list" });
  const head = h("header", { class: "block-head" });
  head.append(renderCrumbs(summary.id, summary.name, branch.branch, dir));
  head.append(
    h(
      "span",
      { class: "block-meta" },
      `${listing.dirs.length} DIRS · ${listing.files.length} FILES · ${formatBytes(branch.bytes)}`,
    ),
  );
  if (branch.truncatedEntries) head.append(h("span", { class: "block-meta danger" }, "TREE TRUNCATED"));
  block.append(head);

  const table = h("table", { class: "data files" });
  const headRow = h("tr");
  for (const label of ["NAME", "LATEST COMMIT", "UPDATED", "SIZE"]) {
    headRow.append(h("th", { scope: "col" }, label));
  }
  table.append(h("thead", null, headRow));
  const tbody = h("tbody");

  if (slice.items.length === 0) {
    tbody.append(h("tr", null, h("td", { colspan: "4" }, dir ? "Empty directory." : "This branch has no files.")));
  }

  for (const item of slice.items) {
    if (item.kind === "up") {
      tbody.append(
        h(
          "tr",
          null,
          h(
            "td",
            { class: "name", colspan: "4" },
            h("a", { href: href({ page: "repo", repoId: summary.id, branch: branch.branch, path: item.path || undefined }) }, ".."),
          ),
        ),
      );
      continue;
    }
    if (item.kind === "dir") {
      const link = href({ page: "repo", repoId: summary.id, branch: branch.branch, path: item.row.path });
      const when = item.row.date ? relativeTime(item.row.date) : "—";
      const updated = h("td", { class: "when" }, when);
      if (item.row.date) updated.setAttribute("data-tip", stamp(item.row.date));
      tbody.append(
        h(
          "tr",
          null,
          h("td", { class: "name" }, h("a", { href: link }, `${item.row.name}/`)),
          h("td", { class: "subject" }, item.row.subject || "—"),
          updated,
          h("td", { class: "size" }, "—"),
        ),
      );
      continue;
    }
    tbody.append(fileRow(summary.id, branch.branch, item.entry, generated));
  }
  table.append(tbody);
  block.append(h("div", { class: "table-scroll" }, table));

  if (slice.pages > 1) {
    const pager = h("div", { class: "pager" });
    pager.append(h("span", { class: "block-meta" }, `PAGE ${slice.page} / ${slice.pages}`));
    if (slice.page > 1) {
      pager.append(
        h(
          "a",
          {
            class: "tb-btn",
            href: href({ page: "repo", repoId: summary.id, branch: branch.branch, path: dir || undefined, pageNum: slice.page - 1 }),
          },
          "PREV",
        ),
      );
    }
    if (slice.page < slice.pages) {
      pager.append(
        h(
          "a",
          {
            class: "tb-btn",
            href: href({ page: "repo", repoId: summary.id, branch: branch.branch, path: dir || undefined, pageNum: slice.page + 1 }),
          },
          "NEXT",
        ),
      );
    }
    block.append(pager);
  }
  page.append(block);

  if (!dir) page.append(readmeBlock(summary, branch, generated));
  return page;
}

/**
 * @param {string} repoId
 * @param {string} branch
 * @param {TreeEntry} entry
 * @param {string} generated
 * @returns {HTMLTableRowElement}
 */
function fileRow(repoId, branch, entry, generated) {
  const fileHref = href({ page: "file", repoId, branch, path: entry.path, commit: entry.commitFull || undefined });
  const name = h("span", { class: "file-label" }, h("a", { href: fileHref }, baseName(entry.path)));
  if (entry.kind === "symlink") name.append(h("span", { class: "tag" }, "LNK"));
  else if (entry.kind === "submodule") name.append(h("span", { class: "tag" }, "SUB"));
  else if (entry.binary) name.append(h("span", { class: "tag" }, "BIN"));
  else if (entry.tooLarge) name.append(h("span", { class: "tag" }, "BIG"));

  const subject = entry.history
    ? h("a", { href: fileHref }, entry.subject || entry.commit || "—")
    : h("span", null, entry.subject || "—");
  const when = entry.date ? relativeTime(entry.date) : "—";
  const updated = entry.history
    ? h("a", { href: fileHref, "data-tip": entry.date ? stamp(entry.date) : undefined }, when)
    : h("span", { "data-tip": entry.date ? stamp(entry.date) : undefined }, when);

  const sizeCell = h("td", { class: "size" });
  sizeCell.append(entry.kind === "submodule" ? "—" : formatBytes(entry.size));
  const raw = withVersion(safeAssetUrl(entry.raw), generated);
  if (raw) {
    sizeCell.append(" ");
    sizeCell.append(
      h(
        "a",
        {
          class: "raw-link",
          href: raw,
          download: baseName(entry.path),
        },
        "RAW",
      ),
    );
  }

  return h(
    "tr",
    null,
    h("td", { class: "name" }, name),
    h("td", { class: "subject" }, subject),
    h("td", { class: "when" }, updated),
    sizeCell,
  );
}

/**
 * @param {RepoSummary} summary
 * @param {BranchFile} branch
 * @param {string} generated
 * @returns {HTMLElement}
 */
function readmeBlock(summary, branch, generated) {
  const block = h("section", { class: "block", id: "readme" });
  block.append(
    h(
      "header",
      { class: "block-head" },
      h("span", { class: "section-title" }, "README"),
      h("span", { class: "block-meta" }, branch.readmePath || "ABSENT"),
    ),
  );
  if (!branch.readmeContent) {
    block.append(emptyState("NO README", "This branch has no README.md to render."));
    return block;
  }
  const base = readmeDir(branch.readmePath);
  const entries = branch.entries;
  const markdown = renderMarkdown(branch.readmeContent, {
    linkHref: (url) => {
      const path = normalizeRepoPath(base, url);
      if (path == null) return "";
      const file = entries.find((entry) => entry.path === path);
      if (file && !file.binary && file.kind === "file") {
        return href({ page: "file", repoId: summary.id, branch: branch.branch, path });
      }
      const isDir = url.endsWith("/") || entries.some((entry) => entry.path.startsWith(`${path}/`));
      if (isDir) return href({ page: "repo", repoId: summary.id, branch: branch.branch, path });
      const raw = file ? safeAssetUrl(file.raw) : "";
      if (raw) return withVersion(raw, generated);
      return href({ page: "file", repoId: summary.id, branch: branch.branch, path });
    },
    imageSrc: (url) => {
      const path = normalizeRepoPath(base, url);
      if (path == null || !isImagePath(path)) return "";
      const mapped = safeAssetUrl(branch.media?.[path]);
      if (mapped) return withVersion(mapped, generated);
      const file = entries.find((entry) => entry.path === path);
      const media = file ? safeAssetUrl(file.media) : "";
      if (media) return withVersion(media, generated);
      const raw = file ? safeAssetUrl(file.raw) : "";
      return raw ? withVersion(raw, generated) : "";
    },
  });
  block.append(h("div", { class: "readme-wrap" }, markdown));
  return block;
}

/**
 * @param {RepoSummary} summary
 * @returns {HTMLElement}
 */
export function renderEmptyRepo(summary) {
  const page = h("div", { class: "page", id: "file-list" });
  page.append(
    h(
      "section",
      { class: "block" },
      h("header", { class: "block-head" }, h("span", { class: "section-title" }, summary.name)),
      emptyState(
        "EMPTY REPOSITORY",
        summary.defaultBranch
          ? `Default branch ${summary.defaultBranch} has no commits yet. Push a branch, then rescan.`
          : "This repository has no commits yet. Push a branch, then rescan.",
      ),
    ),
  );
  return page;
}
