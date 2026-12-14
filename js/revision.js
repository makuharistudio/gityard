/**
 * One commit: the files it changed, then DELTA and FULL for the selected file.
 * The tree stays on the page when a directory or file is opened.
 */

import { emptyState, h } from "./dom.js";
import { renderDelta, renderFull } from "./file-view.js";
import { formatBytes } from "./format.js";
import { baseName, parentPath } from "./paths.js";
import { href, navigate } from "./router.js";
import { stamp } from "./timezone.js";
import { listDirectory, paginate } from "./tree.js";

/**
 * @typedef {import("./router.js").Route} Route
 * @typedef {import("./types.js").BranchFile} BranchFile
 * @typedef {import("./types.js").RepoSummary} RepoSummary
 * @typedef {import("./types.js").RevFile} RevFile
 * @typedef {import("./types.js").RevisionDoc} RevisionDoc
 * @typedef {import("./types.js").TreeEntry} TreeEntry
 * @typedef {import("./tree.js").DirRow} DirRow
 */

/**
 * @param {RevisionDoc} doc
 * @param {RevFile} file
 * @returns {TreeEntry}
 */
function asEntry(doc, file) {
  return {
    path: file.path,
    mode: "100644",
    kind: "file",
    binary: file.binary,
    tooLarge: file.reason === "too-large",
    size: file.size,
    blob: "",
    download: false,
    raw: file.media,
    media: file.media,
    image: file.image,
    history: null,
    commit: doc.short,
    commitFull: doc.hash,
    subject: file.status,
    author: doc.author,
    date: doc.date,
  };
}

/**
 * @param {string} status
 * @returns {string}
 */
function statusTag(status) {
  if (status.startsWith("A")) return "A";
  if (status.startsWith("D")) return "D";
  if (status.startsWith("R")) return "R";
  if (status.startsWith("C")) return "C";
  return "M";
}

/**
 * @param {RepoSummary} summary
 * @param {BranchFile} branch
 * @param {RevisionDoc} doc
 * @param {Route} route
 * @param {string} generated
 * @returns {HTMLElement}
 */
export function renderRevision(summary, branch, doc, route, generated) {
  const page = h("div", { class: "page", id: "revision-view" });
  const when = doc.date ? stamp(doc.date) : "";
  const meta = h("section", { class: "block", id: "revision-meta" });
  meta.append(
    h(
      "header",
      { class: "block-head" },
      h("span", { class: "section-title" }, "REVISION HISTORY"),
      h("span", { class: "block-meta" }, doc.short),
      h("span", { class: "block-meta", "data-tip": doc.date || undefined }, when || doc.date || "—"),
    ),
  );
  const body = h("div", { class: "rev-meta" });
  body.append(h("h1", { class: "rev-subject" }, doc.subject || "(no subject)"));
  const by = [doc.author, when || doc.date].filter(Boolean).join(" · ");
  body.append(h("p", { class: "rev-by" }, by || "—"));
  if (doc.body.trim()) body.append(h("pre", { class: "rev-body" }, doc.body.trim()));
  meta.append(body);
  page.append(meta);

  /** @type {Map<string, RevFile>} */
  const byPath = new Map(doc.files.map((file) => [file.path, file]));
  const entries = doc.files.map((file) => asEntry(doc, file));
  const dir = route.dir || "";
  const listing = listDirectory(entries, dir);
  /** @type {({kind: "up", path: string}|{kind: "dir", row: DirRow}|{kind: "file", entry: TreeEntry})[]} */
  const rows = [];
  if (dir) rows.push({ kind: "up", path: parentPath(dir) });
  for (const row of listing.dirs) rows.push({ kind: "dir", row });
  for (const entry of listing.files) rows.push({ kind: "file", entry });
  const slice = paginate(rows, route.pageNum ?? 1);

  const selectedPath = byPath.has(route.path || "") ? route.path || "" : doc.files[0]?.path || "";
  const selected = byPath.get(selectedPath) || null;

  const tree = h("section", { class: "block", id: "revision-tree" });
  const head = h("header", { class: "block-head" });
  head.append(revisionCrumbs(summary.id, branch.branch, doc.hash, doc.short, dir));
  head.append(
    h(
      "span",
      { class: "block-meta" },
      `${doc.files.length} CHANGED · ${listing.dirs.length} DIRS · ${listing.files.length} FILES`,
    ),
  );
  tree.append(head);

  const table = h("table", { class: "data files" });
  const headRow = h("tr");
  for (const label of ["NAME", "STATUS", "SIZE"]) {
    headRow.append(h("th", { scope: "col" }, label));
  }
  const tbody = h("tbody");
  if (slice.items.length === 0) {
    tbody.append(h("tr", null, h("td", { colspan: "3" }, dir ? "Empty directory." : "This revision changes no files.")));
  }
  for (const item of slice.items) {
    if (item.kind === "up") {
      const row = h("tr", { class: "selectable", tabindex: "0" });
      row.append(h("td", { class: "name", colspan: "3" }, ".."));
      bindRow(row, () => {
        navigate({
          page: "rev",
          repoId: summary.id,
          branch: branch.branch,
          commit: doc.hash,
          dir: item.path || undefined,
          path: selectedPath || undefined,
        });
      });
      tbody.append(row);
      continue;
    }
    if (item.kind === "dir") {
      const row = h("tr", { class: "selectable", tabindex: "0" });
      row.append(
        h("td", { class: "name" }, `${item.row.name}/`),
        h("td", null, "DIR"),
        h("td", { class: "size" }, "—"),
      );
      bindRow(row, () => {
        navigate({
          page: "rev",
          repoId: summary.id,
          branch: branch.branch,
          commit: doc.hash,
          dir: item.row.path,
          path: selectedPath || undefined,
        });
      });
      tbody.append(row);
      continue;
    }
    const file = byPath.get(item.entry.path);
    const active = item.entry.path === selectedPath;
    const row = h("tr", {
      class: active ? "selected selectable" : "selectable",
      tabindex: "0",
      "aria-selected": active ? "true" : "false",
    });
    const name = h("span", { class: "file-label" }, baseName(item.entry.path));
    if (file?.image) name.append(h("span", { class: "tag" }, "IMG"));
    else if (file?.binary) name.append(h("span", { class: "tag" }, "BIN"));
    row.append(
      h("td", { class: "name" }, name),
      h("td", null, h("span", { class: "tag" }, statusTag(file?.status || "M"))),
      h("td", { class: "size" }, formatBytes(item.entry.size)),
    );
    const path = item.entry.path;
    bindRow(row, () => {
      navigate({
        page: "rev",
        repoId: summary.id,
        branch: branch.branch,
        commit: doc.hash,
        dir: parentPath(path) || undefined,
        path,
      });
    });
    tbody.append(row);
  }
  table.append(h("thead", null, headRow), tbody);
  tree.append(h("div", { class: "table-scroll" }, table));

  if (slice.pages > 1) {
    const pager = h("div", { class: "pager" });
    pager.append(h("span", { class: "block-meta" }, `PAGE ${slice.page} / ${slice.pages}`));
    if (slice.page > 1) {
      pager.append(h("a", {
        class: "tb-btn",
        href: href({
          page: "rev",
          repoId: summary.id,
          branch: branch.branch,
          commit: doc.hash,
          dir: dir || undefined,
          path: selectedPath || undefined,
          pageNum: slice.page - 1,
        }),
      }, "PREV"));
    }
    if (slice.page < slice.pages) {
      pager.append(h("a", {
        class: "tb-btn",
        href: href({
          page: "rev",
          repoId: summary.id,
          branch: branch.branch,
          commit: doc.hash,
          dir: dir || undefined,
          path: selectedPath || undefined,
          pageNum: slice.page + 1,
        }),
      }, "NEXT"));
    }
    tree.append(pager);
  }
  page.append(tree);

  if (!selected) {
    page.append(emptyState("NO FILE", "This revision has no changed files to preview."));
    return page;
  }
  page.append(h("p", { class: "help-line page-note" }, selected.path));
  page.append(renderDelta(previewFrom(doc, selected), olderFrom(selected)));
  page.append(renderFull(previewFrom(doc, selected), generated));
  return page;
}

/**
 * Crumbs stay on this revision. They do not jump back to the branch tree.
 * @param {string} repoId
 * @param {string} branchName
 * @param {string} hash
 * @param {string} short
 * @param {string} dir
 * @returns {HTMLElement}
 */
function revisionCrumbs(repoId, branchName, hash, short, dir) {
  const nav = h("nav", { class: "crumbs", "aria-label": "Changed files" });
  const root = href({ page: "rev", repoId, branch: branchName, commit: hash });
  nav.append(dir ? h("a", { href: root }, short) : h("span", { class: "crumb-leaf" }, short));
  const parts = dir ? dir.split("/") : [];
  parts.forEach((part, index) => {
    nav.append(h("span", { class: "crumb-sep" }, "/"));
    const sub = parts.slice(0, index + 1).join("/");
    const last = index === parts.length - 1;
    if (last) nav.append(h("span", { class: "crumb-leaf" }, part));
    else {
      nav.append(h("a", {
        href: href({ page: "rev", repoId, branch: branchName, commit: hash, dir: sub }),
      }, part));
    }
  });
  return nav;
}

/**
 * @param {HTMLElement} row
 * @param {() => void} go
 */
function bindRow(row, go) {
  row.addEventListener("click", (event) => {
    const target = event.target;
    if (target instanceof Element && target.closest("a")) return;
    go();
  });
  row.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const target = event.target;
    if (target instanceof Element && target.closest("a")) return;
    event.preventDefault();
    go();
  });
}

/**
 * @param {RevisionDoc} doc
 * @param {RevFile} file
 * @returns {import("./file-view.js").PreviewRev}
 */
function previewFrom(doc, file) {
  return {
    short: doc.short,
    content: file.content,
    reason: file.reason,
    media: file.media,
    image: file.image,
    path: file.path,
  };
}

/**
 * @param {RevFile} file
 * @returns {import("./file-view.js").PreviewOlder}
 */
function olderFrom(file) {
  if (file.baselineReason === "added") {
    return { text: "", label: "EMPTY", reason: "added", media: null, image: false };
  }
  return {
    text: file.baseline,
    label: "PARENT",
    reason: file.baselineReason,
    media: file.baselineMedia,
    image: file.baselineImage,
  };
}
