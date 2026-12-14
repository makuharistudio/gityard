/**
 * File history and the red/green line diff. Both sides are text nodes.
 */

import { diffLines } from "./diff.js";
import { emptyState, h, wireCopy } from "./dom.js";
import { formatBytes, relativeTime } from "./format.js";
import { baseName, isImagePath, safeAssetUrl, withVersion } from "./paths.js";
import { renderCrumbs } from "./repo.js";
import { href } from "./router.js";
import { stamp } from "./timezone.js";

/**
 * @typedef {import("./types.js").BranchFile} BranchFile
 * @typedef {import("./types.js").FileDoc} FileDoc
 * @typedef {import("./types.js").FileRevision} FileRevision
 * @typedef {import("./types.js").RepoSummary} RepoSummary
 * @typedef {import("./types.js").TreeEntry} TreeEntry
 */

/** @type {Record<string, string>} */
const REASON = {
  ok: "Indexed.",
  binary: "Binary file. Download the raw tip. It is not shown as text.",
  "too-large": "This revision is over the index size cap.",
  missing: "The blob for this revision was not in the repository.",
  "not-indexed": "Older than the content window. Raise maxContentVersions and rescan to diff it.",
  symlink: "Symlink target.",
  submodule: "Submodule gitlink. The recorded value is the pinned commit.",
  added: "File added in this revision.",
  truncated: "History walk stopped before the parent blob.",
  deleted: "This path was removed in the selected revision.",
};

/**
 * @typedef {Object} PreviewRev
 * @property {string} short
 * @property {string|null} content
 * @property {string} reason
 * @property {string|null} media
 * @property {boolean} image
 * @property {string} [path]
 */

/**
 * @typedef {Object} PreviewOlder
 * @property {string|null} text
 * @property {string} label
 * @property {string} reason
 * @property {string|null} media
 * @property {boolean} image
 */

/** @type {Record<string, string>} */
const DIFF_KIND = { ctx: "ctx", add: "add", del: "del" };

/**
 * @param {RepoSummary} summary
 * @param {BranchFile} branch
 * @param {TreeEntry} entry
 * @param {FileDoc|null} doc
 * @param {string|undefined} commit
 * @param {string} generated
 * @returns {HTMLElement}
 */
export function renderFile(summary, branch, entry, doc, commit, generated) {
  const page = h("div", { class: "page", id: "file-view" });
  const selected = selectRevision(doc, commit);
  const head = h("header", { class: "block-head" });
  head.append(renderCrumbs(summary.id, summary.name, branch.branch, entry.path));
  const bits = [entry.kind.toUpperCase(), formatBytes(entry.size), entry.commit || ""];
  head.append(h("span", { class: "block-meta" }, bits.filter(Boolean).join(" · ")));
  const raw = withVersion(safeAssetUrl(entry.raw), generated);
  if (raw) {
    head.append(h("a", { class: "tb-btn", href: raw, download: baseName(entry.path) }, "RAW"));
  }
  const block = h("section", { class: "block" });
  block.append(head);

  if (entry.kind === "submodule") {
    block.append(emptyState("SUBMODULE", `Gitlink ${entry.blob}. Gityard does not open nested repositories.`));
    page.append(block);
    return page;
  }
  if (!doc) {
    block.append(emptyState(entry.binary ? "BINARY" : "NO HISTORY", entry.binary
      ? "This file is not viewable as text. Download the raw tip."
      : "This path has no history file in the index."));
    page.append(block);
    if (entry.image && entry.media) {
      page.append(renderFull({
        short: entry.commit,
        content: null,
        reason: "ok",
        media: entry.media,
        image: true,
        path: entry.path,
      }, generated));
    }
    return page;
  }

  page.append(block);
  const history = revisionBlock(summary, branch, entry, doc, selected);
  page.append(history);
  page.append(renderDelta(previewOf(doc, selected), olderSide(doc, selected)));
  page.append(renderFull(previewOf(doc, selected), generated));
  wireHistoryRows(history, page, doc, selected, generated);
  return page;
}

/**
 * Row click selects the revision in place. The REV link is the only control that leaves the page.
 * @param {HTMLElement} history
 * @param {HTMLElement} page
 * @param {FileDoc} doc
 * @param {number} initial
 * @param {string} generated
 */
function wireHistoryRows(history, page, doc, initial, generated) {
  let selected = initial;
  const rows = [...history.querySelectorAll("tbody tr")];
  /**
   * @param {number} index
   */
  const choose = (index) => {
    if (index === selected || !doc.history[index]) return;
    selected = index;
    rows.forEach((row, rowIndex) => {
      row.classList.toggle("selected", rowIndex === index);
      row.setAttribute("aria-selected", rowIndex === index ? "true" : "false");
    });
    const rev = previewOf(doc, index);
    page.querySelector("#diff")?.replaceWith(renderDelta(rev, olderSide(doc, index)));
    page.querySelector("#full")?.replaceWith(renderFull(rev, generated));
  };
  rows.forEach((row, index) => {
    row.addEventListener("click", (event) => {
      const target = event.target;
      if (target instanceof Element && target.closest("a")) return;
      choose(index);
    });
    row.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      const target = event.target;
      if (target instanceof Element && target.closest("a")) return;
      event.preventDefault();
      choose(index);
    });
  });
}

/**
 * @param {FileDoc|null} doc
 * @param {string|undefined} commit
 * @returns {number}
 */
function selectRevision(doc, commit) {
  if (!doc || doc.history.length === 0) return 0;
  if (!commit) return 0;
  const found = doc.history.findIndex(
    (rev) => rev.hash === commit || rev.short === commit || rev.hash.startsWith(commit),
  );
  return found === -1 ? 0 : found;
}

/**
 * @param {RepoSummary} summary
 * @param {BranchFile} branch
 * @param {TreeEntry} entry
 * @param {FileDoc} doc
 * @param {number} selected
 * @returns {HTMLElement}
 */
function revisionBlock(summary, branch, entry, doc, selected) {
  const block = h("section", { class: "block", id: "file-history" });
  block.append(
    h(
      "header",
      { class: "block-head" },
      h("span", { class: "section-title" }, "FILE HISTORY"),
      h("span", { class: "block-meta" }, `${doc.history.length} REVISIONS`),
    ),
  );
  const table = h("table", { class: "data history" });
  const headRow = h("tr");
  for (const label of ["REV", "DATE", "AUTHOR", "SUBJECT"]) {
    headRow.append(h("th", { scope: "col" }, label));
  }
  table.append(h("thead", null, headRow));
  const tbody = h("tbody");
  doc.history.forEach((rev, index) => {
    const revHref = href({
      page: "rev",
      repoId: summary.id,
      branch: branch.branch,
      commit: rev.hash,
    });
    const row = h("tr", {
      class: index === selected ? "selected selectable" : "selectable",
      tabindex: "0",
      "aria-selected": index === selected ? "true" : "false",
    });
    row.append(
      h("td", { class: "rev" }, h("a", { class: "rev-link", href: revHref }, rev.short)),
      h("td", { class: "when", "data-tip": stamp(rev.date) }, relativeTime(rev.date)),
      h("td", null, rev.author),
      h("td", { class: "subject" }, rev.subject || "(no subject)"),
    );
    tbody.append(row);
  });
  table.append(tbody);
  block.append(h("div", { class: "table-scroll" }, table));
  return block;
}

/**
 * @param {FileDoc} doc
 * @param {number} index
 * @returns {PreviewOlder}
 */
function olderSide(doc, index) {
  const next = doc.history[index + 1];
  if (next) {
    return {
      text: next.content,
      label: next.short,
      reason: next.reason,
      media: next.media || null,
      image: next.image === true,
    };
  }
  if (doc.baselineReason === "added") {
    return { text: "", label: "EMPTY", reason: "added", media: null, image: false };
  }
  if (doc.baselineReason === "ok") {
    return {
      text: doc.baseline ?? "",
      label: "PARENT",
      reason: "ok",
      media: doc.baselineMedia || null,
      image: doc.baselineImage === true,
    };
  }
  return {
    text: null,
    label: "PARENT",
    reason: doc.baselineReason,
    media: doc.baselineMedia || null,
    image: doc.baselineImage === true,
  };
}

/**
 * @param {FileDoc} doc
 * @param {number} index
 * @returns {PreviewRev}
 */
function previewOf(doc, index) {
  const rev = doc.history[index];
  return {
    short: rev?.short || "",
    content: rev?.content ?? null,
    reason: rev?.reason || "missing",
    media: rev?.media || null,
    image: rev?.image === true,
    path: doc.path,
  };
}

/**
 * @param {PreviewRev} rev
 * @param {PreviewOlder} older
 * @returns {HTMLElement}
 */
export function renderDelta(rev, older) {
  const block = h("section", { class: "block", id: "diff" });
  const head = h(
    "header",
    { class: "block-head" },
    h("span", { class: "section-title" }, "DELTA"),
    h("span", { class: "block-meta" }, `${rev.short} vs ${older.label}`),
  );
  block.append(head);

  if (!rev.short && rev.content == null && !rev.image) {
    block.append(emptyState("NO REVISION", "Nothing to diff."));
    return block;
  }

  if (rev.image && rev.content == null) {
    if (rev.media && older.media && rev.media === older.media) {
      block.append(emptyState("NO DELTA", "This image matches the previous blob."));
      return block;
    }
    const note = !rev.media && older.media
      ? "Image removed in this revision."
      : !older.media && (older.reason === "added" || older.text === "")
        ? "Image added in this revision."
        : "Image file. The line diff is omitted.";
    block.append(h("p", { class: "help-line" }, note));
    return block;
  }

  const content = rev.reason === "deleted" ? "" : rev.content;
  if (content == null) {
    block.append(emptyState("NOT VIEWABLE", REASON[rev.reason] ?? rev.reason));
    return block;
  }
  if (older.text == null) {
    block.append(h("p", { class: "help-line" }, REASON[older.reason] ?? "Previous text is not indexed."));
    block.append(plainPre(content));
    return block;
  }

  const diff = diffLines(older.text, content);
  head.append(h("span", { class: "stat-add" }, `+${diff.added}`));
  head.append(h("span", { class: "stat-del" }, `-${diff.removed}`));

  if (diff.added === 0 && diff.removed === 0) {
    block.append(emptyState("NO DELTA", "This revision matches the previous indexed text."));
    return block;
  }

  const wrap = h("div", { class: "diff", role: "table", "aria-label": "Line diff" });
  for (const row of diff.rows) {
    if (row.kind === "skip") {
      wrap.append(h("div", { class: "diff-row skip" }, h("span", { class: "tx" }, `·· ${row.skip ?? 0} LINES UNCHANGED`)));
      continue;
    }
    const kind = DIFF_KIND[row.kind] || "ctx";
    const mark = kind === "add" ? "+" : kind === "del" ? "−" : " ";
    wrap.append(
      h(
        "div",
        { class: `diff-row ${kind}`, role: "row" },
        h("span", { class: "ln" }, row.oldNo == null ? "" : String(row.oldNo)),
        h("span", { class: "ln" }, row.newNo == null ? "" : String(row.newNo)),
        h("span", { class: "mk" }, mark),
        h("span", { class: "tx" }, row.text),
      ),
    );
  }
  block.append(wrap);
  if (diff.beforeMissingNewline !== diff.afterMissingNewline) {
    block.append(h("p", { class: "help-line" }, "Newline at end of file differs."));
  }
  return block;
}

/**
 * @param {string} text
 * @returns {HTMLElement}
 */
function copyActions(text) {
  const actions = h("span", { class: "head-actions" });
  const button = h("button", { class: "code-copy-btn", type: "button" }, "COPY");
  button.setAttribute("aria-label", "Copy file text");
  const status = h("span", { class: "code-copy-status" });
  actions.append(button, status);
  wireCopy(button, status, text);
  return actions;
}

/**
 * Scrollable full text, or the image, under the same header chrome as DELTA.
 * @param {PreviewRev} rev
 * @param {string} [generated]
 * @returns {HTMLElement}
 */
export function renderFull(rev, generated = "") {
  const block = h("section", { class: "block", id: "full" });
  const head = h(
    "header",
    { class: "block-head" },
    h("span", { class: "section-title" }, "FULL"),
    h("span", { class: "block-meta" }, rev.short || "TIP"),
  );
  if (rev.reason === "deleted") {
    block.append(head);
    block.append(emptyState("DELETED", REASON.deleted));
    return block;
  }
  const src = rev.image ? withVersion(safeAssetUrl(rev.media), generated) : "";
  if (src && isImagePath(src)) {
    const text = typeof rev.content === "string" ? rev.content : null;
    if (text != null) head.append(copyActions(text));
    block.append(head);
    block.append(h("div", { class: "full-frame" }, h("img", {
      class: "full-image",
      src,
      alt: baseName(rev.path || "image"),
      loading: "lazy",
    })));
    if (text != null) {
      const pre = h("pre", { class: "plain-file full-file" });
      const code = document.createElement("code");
      code.textContent = text;
      pre.append(code);
      block.append(pre);
    }
    return block;
  }
  if (rev.content == null) {
    block.append(head);
    block.append(emptyState("NOT VIEWABLE", REASON[rev.reason] ?? rev.reason));
    return block;
  }
  head.append(copyActions(rev.content));
  block.append(head);
  const pre = h("pre", { class: "plain-file full-file" });
  const code = document.createElement("code");
  code.textContent = rev.content;
  pre.append(code);
  block.append(pre);
  return block;
}

/**
 * @param {string} text
 * @returns {HTMLElement}
 */
function plainPre(text) {
  return h("pre", { class: "plain-file" }, text);
}
