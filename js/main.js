/**
 * Gityard shell. Hash routing, HUD bars, and read-only views.
 * Git data is precomputed by scripts/scan-repos.py. This file never writes.
 */

import { renderDay } from "./day.js";
import { applyFontSize, FONT_SIZES, isFontSize, storedFontSize } from "./font.js";
import { errorBox, h, loading } from "./dom.js";
import { renderFile } from "./file-view.js";
import { formatBytes, relativeTime } from "./format.js";
import { errorText, loadBranch, loadDays, loadFileDoc, loadIndex, loadRevision } from "./git-data.js";
import { renderHome } from "./home.js";
import { safeAssetUrl, safeBranchName, safeRel, safeRepoId, withVersion } from "./paths.js";
import { renderEmptyRepo, renderRepo } from "./repo.js";
import { renderRevision } from "./revision.js";
import { currentRoute, href } from "./router.js";
import { applyTheme, isTheme, storedTheme, THEMES } from "./themes.js";
import { applyTz, clock, isTz, stamp, storedTz, TZ_MODES } from "./timezone.js";

/**
 * @typedef {import("./router.js").Route} Route
 * @typedef {import("./types.js").BranchFile} BranchFile
 * @typedef {import("./types.js").IndexFile} IndexFile
 * @typedef {import("./types.js").RepoSummary} RepoSummary
 */

const topbar = document.getElementById("topbar");
const statusbar = document.getElementById("statusbar");
const workspace = document.getElementById("workspace");
const tooltip = document.getElementById("tooltip");

/** @type {number} */
let renderToken = 0;

/**
 * @template {HTMLElement} T
 * @param {HTMLElement|null} node
 * @param {string} name
 * @returns {T}
 */
function requireEl(node, name) {
  if (!node) throw new Error(`Missing #${name}`);
  return /** @type {T} */ (node);
}

function closeMenu() {
  document.getElementById("branch-menu")?.remove();
}

/**
 * @param {HTMLElement} anchor
 * @param {RepoSummary} summary
 * @param {string} current
 */
function openBranchMenu(anchor, summary, current) {
  closeMenu();
  const menu = h("div", { class: "menu", id: "branch-menu", role: "menu" });
  const others = summary.branches.filter((name) => name !== current && safeBranchName(name));
  if (others.length === 0) {
    menu.append(h("div", { class: "menu-label" }, "NO OTHER BRANCHES"));
  } else {
    for (const name of others) {
      menu.append(
        h(
          "a",
          {
            class: "menu-item",
            role: "menuitem",
            href: href({ page: "repo", repoId: summary.id, branch: name }),
          },
          name,
        ),
      );
    }
  }
  document.body.append(menu);
  const rect = anchor.getBoundingClientRect();
  const width = menu.offsetWidth || 180;
  let left = rect.left;
  if (left + width > window.innerWidth - 8) left = Math.max(8, window.innerWidth - width - 8);
  menu.style.left = `${left}px`;
  menu.style.top = `${rect.bottom}px`;
  const items = [...menu.querySelectorAll("[role=menuitem]")];
  if (items[0] instanceof HTMLElement) items[0].focus();
  menu.addEventListener("keydown", (event) => {
    const list = [...menu.querySelectorAll("[role=menuitem]")].filter((node) => node instanceof HTMLElement);
    const index = list.indexOf(/** @type {HTMLElement} */ (document.activeElement));
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = event.key === "ArrowDown" ? index + 1 : index - 1;
      const item = list[(next + list.length) % list.length];
      if (item instanceof HTMLElement) item.focus();
    }
  });
}

/**
 * @param {string} repoName
 * @param {string} branch
 * @returns {string}
 */
function zipDownloadName(repoName, branch) {
  const safeBranch = branch.replaceAll("/", "-");
  return `${repoName || "repo"}-${safeBranch}.zip`;
}

/**
 * @param {IndexFile|null} index
 * @param {Route} route
 * @param {RepoSummary|null} summary
 * @param {BranchFile|null} branch
 * @param {string} pathLabel
 */
function paintChrome(index, route, summary, branch, pathLabel) {
  const bar = requireEl(topbar, "topbar");
  const foot = requireEl(statusbar, "statusbar");
  bar.replaceChildren();
  foot.replaceChildren();

  const left = h("div", { class: "cluster-left" });
  left.append(
    h("a", { class: "brand", href: href({ page: "home" }) }, "GITYARD"),
    h("a", { class: route.page === "home" ? "tb-btn active" : "tb-btn", href: href({ page: "home" }) }, "REPOS"),
  );

  if (summary && !summary.error) {
    left.append(
      h(
        "a",
        {
          class: "tb-btn",
          href: href({ page: "repo", repoId: summary.id, branch: branch?.branch }),
        },
        summary.name,
      ),
    );
    if (summary.branches.length > 0 && branch) {
      const branchBtn = h(
        "button",
        { class: "tb-btn", id: "branch-btn", type: "button", "aria-haspopup": "menu", "aria-expanded": "false" },
        `BRANCH ${branch.branch} ▾`,
      );
      branchBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        if (document.getElementById("branch-menu")) {
          closeMenu();
          branchBtn.setAttribute("aria-expanded", "false");
          return;
        }
        branchBtn.setAttribute("aria-expanded", "true");
        openBranchMenu(branchBtn, summary, branch.branch);
      });
      left.append(branchBtn);
    } else if (summary.empty) {
      left.append(h("span", { class: "file-name" }, summary.defaultBranch ? `BRANCH ${summary.defaultBranch}` : "NO BRANCH"));
    }

    if (branch) {
      if (/^[0-9a-fA-F]{7,64}$/.test(branch.tip)) {
        left.append(
          h(
            "a",
            {
              class: route.page === "rev" ? "tb-btn active" : "tb-btn",
              id: "history-btn",
              href: href({ page: "rev", repoId: summary.id, branch: branch.branch, commit: branch.tip }),
            },
            "HISTORY",
          ),
        );
      }
      const updated = branch.updated ? relativeTime(branch.updated) : "—";
      left.append(h("span", { class: "file-name", "data-tip": branch.updated ? stamp(branch.updated) : undefined }, `UPDATED ${updated}`));
    }
  }

  if (pathLabel) left.append(h("span", { class: "file-name" }, pathLabel));

  const right = h("div", { class: "cluster-right" });
  const tzLabel = h("label", { class: "tb-select" }, "TZ");
  const tzSelect = document.createElement("select");
  tzSelect.id = "tz";
  tzSelect.setAttribute("aria-label", "Timezone");
  for (const mode of TZ_MODES) {
    const option = document.createElement("option");
    option.value = mode.id;
    option.textContent = mode.label;
    tzSelect.append(option);
  }
  tzSelect.value = storedTz();
  tzSelect.addEventListener("change", () => {
    if (!isTz(tzSelect.value)) return;
    applyTz(tzSelect.value);
    void render();
  });
  tzLabel.append(tzSelect);

  const themeLabel = h("label", { class: "tb-select" }, "THEME");
  const select = document.createElement("select");
  select.id = "theme";
  select.setAttribute("aria-label", "Theme");
  for (const theme of THEMES) {
    const option = document.createElement("option");
    option.value = theme.id;
    option.textContent = theme.label;
    select.append(option);
  }
  select.value = storedTheme();
  select.addEventListener("change", () => {
    if (isTheme(select.value)) applyTheme(select.value);
  });
  themeLabel.append(select);

  const fontLabel = h("label", { class: "tb-select" }, "FONT");
  const fontSelect = document.createElement("select");
  fontSelect.id = "font-size";
  fontSelect.setAttribute("aria-label", "Font size");
  for (const size of FONT_SIZES) {
    const option = document.createElement("option");
    option.value = String(size);
    option.textContent = String(size);
    fontSelect.append(option);
  }
  fontSelect.value = String(storedFontSize());
  fontSelect.addEventListener("change", () => {
    if (isFontSize(fontSelect.value)) applyFontSize(fontSelect.value);
  });
  fontLabel.append(fontSelect);
  right.append(tzLabel, themeLabel, fontLabel);

  const exportUrl = withVersion(safeAssetUrl(index?.exportZip), index?.generated ?? "");
  if (exportUrl) {
    right.append(
      h(
        "a",
        {
          class: "tb-btn",
          id: "export-all",
          href: exportUrl,
          download: "gityard-export.zip",
          "data-tip": "Zip of every default-branch working tree. Git history is not included.",
        },
        `EXPORT ALL · ${formatBytes(index?.totalBytes ?? 0)}`,
      ),
    );
  } else {
    const disabled = h(
      "button",
      { class: "tb-btn", type: "button", id: "export-all", disabled: "disabled" },
      `EXPORT ALL · ${formatBytes(index?.totalBytes ?? 0)}`,
    );
    disabled.disabled = true;
    right.append(disabled);
  }

  const branchZip = withVersion(safeAssetUrl(branch?.zip), index?.generated ?? "");
  if (branch && branchZip) {
    right.append(
      h(
        "a",
        {
          class: "tb-btn",
          id: "zip-branch",
          href: branchZip,
          download: zipDownloadName(summary?.name ?? branch.branch, branch.branch),
          "data-tip": "Zip of this branch tip. Git history is not included.",
        },
        `ZIP · ${formatBytes(branch.bytes)}`,
      ),
    );
  }

  bar.append(left, right);

  foot.append(h("span", { class: "stat" }, "REPOS ", h("strong", null, String(index?.repos.length ?? 0))));
  if (branch) {
    foot.append(h("span", { class: "stat" }, "BRANCH ", h("strong", null, branch.branch)));
    foot.append(h("span", { class: "stat" }, "FILES ", h("strong", null, String(branch.entries.length))));
    foot.append(h("span", { class: "stat" }, "TIP ", h("strong", null, branch.short || "—")));
  }
  if (pathLabel) foot.append(h("span", { class: "stat" }, "PATH ", h("strong", null, pathLabel)));
  const rightFoot = h("div", { class: "cluster-right" });
  if (index?.generated) {
    rightFoot.append(
      h(
        "span",
        { class: "stat", "data-tip": stamp(index.generated) },
        "INDEX ",
        h("strong", null, relativeTime(index.generated)),
      ),
    );
  }
  rightFoot.append(h("span", { class: "stat readonly" }, "MODE ", h("strong", null, "READ-ONLY")));
  rightFoot.append(h("span", { class: "stat", id: "clock" }, clock()));
  foot.append(rightFoot);
}

/**
 * @param {string} text
 * @param {Element} anchor
 */
function showTip(text, anchor) {
  if (!tooltip) return;
  tooltip.textContent = text;
  tooltip.classList.remove("hidden");
  const rect = anchor.getBoundingClientRect();
  tooltip.style.left = "0px";
  tooltip.style.top = "0px";
  const tipRect = tooltip.getBoundingClientRect();
  let left = rect.left;
  let top = rect.bottom + 4;
  if (left + tipRect.width > window.innerWidth - 4) left = window.innerWidth - tipRect.width - 4;
  if (top + tipRect.height > window.innerHeight - 4) top = Math.max(4, rect.top - tipRect.height - 4);
  tooltip.style.left = `${Math.max(4, left)}px`;
  tooltip.style.top = `${top}px`;
}

function hideTip() {
  tooltip?.classList.add("hidden");
}

function bindGlobal() {
  document.addEventListener("click", (event) => {
    const menu = document.getElementById("branch-menu");
    if (!menu) return;
    const target = event.target;
    if (target instanceof Node && menu.contains(target)) return;
    closeMenu();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (document.getElementById("branch-menu")) {
      closeMenu();
      document.getElementById("branch-btn")?.focus();
      return;
    }
    const route = currentRoute();
  });

  document.addEventListener("pointerover", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const host = target.closest("[data-tip]");
    const text = host?.getAttribute("data-tip");
    if (host && text) showTip(text, host);
  });
  document.addEventListener("pointerout", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const host = target.closest("[data-tip]");
    if (!host) return;
    const related = event.relatedTarget;
    if (related instanceof Node && host.contains(related)) return;
    hideTip();
  });
  document.addEventListener("focusin", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const host = target.closest("[data-tip]");
    const text = host?.getAttribute("data-tip");
    if (host && text) showTip(text, host);
  });
  document.addEventListener("focusout", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest("[data-tip]")) hideTip();
  });

  window.addEventListener("hashchange", () => {
    void render();
  });
  window.setInterval(() => {
    const node = document.getElementById("clock");
    if (node) node.textContent = clock();
  }, 1000);
}

async function render() {
  const token = ++renderToken;
  const route = currentRoute();
  closeMenu();
  hideTip();
  const view = requireEl(workspace, "workspace");
  view.replaceChildren(loading("Reading index…"));

  /** @type {IndexFile} */
  let index;
  try {
    index = await loadIndex();
  } catch (error) {
    if (token !== renderToken) return;
    document.title = "GITYARD";
    paintChrome(null, route, null, null, "");
    view.replaceChildren(errorBox("INDEX MISSING", errorText(error)));
    return;
  }
  if (token !== renderToken) return;

  if (route.page === "home") {
    document.title = "GITYARD";
    paintChrome(index, route, null, null, "");
    view.replaceChildren(renderHome(index, route.year || "last"));
    return;
  }

  if (route.page === "day") {
    const day = route.day || "";
    document.title = `${day} · GITYARD`;
    paintChrome(index, route, null, null, day);
    try {
      const days = await loadDays();
      if (token !== renderToken) return;
      view.replaceChildren(renderDay(index, days, day));
    } catch (error) {
      if (token !== renderToken) return;
      view.replaceChildren(errorBox("DAY INDEX MISSING", errorText(error)));
    }
    return;
  }

  const repoId = safeRepoId(route.repoId);
  const summary = repoId ? index.repos.find((repo) => repo.id === repoId) ?? null : null;
  if (!summary) {
    document.title = "GITYARD";
    paintChrome(index, route, null, null, "");
    view.replaceChildren(errorBox("UNKNOWN REPOSITORY", `${route.repoId ?? ""} is not in the index.`));
    return;
  }
  if (summary.error) {
    document.title = `${summary.name} · GITYARD`;
    paintChrome(index, route, summary, null, "");
    view.replaceChildren(errorBox("SCAN ERROR", summary.error));
    return;
  }
  if (summary.branches.length === 0) {
    document.title = `${summary.name} · GITYARD`;
    paintChrome(index, route, summary, null, "");
    view.replaceChildren(renderEmptyRepo(summary));
    return;
  }

  const requested = route.branch ? safeBranchName(route.branch) : null;
  if (route.branch && !requested) {
    document.title = `${summary.name} · GITYARD`;
    paintChrome(index, route, summary, null, "");
    view.replaceChildren(errorBox("UNKNOWN BRANCH", "That branch name was rejected."));
    return;
  }
  if (requested && !summary.branches.includes(requested)) {
    document.title = `${summary.name} · GITYARD`;
    paintChrome(index, route, summary, null, "");
    view.replaceChildren(
      errorBox(
        "UNKNOWN BRANCH",
        `${requested} is not in ${summary.name}. Known branches: ${summary.branches.join(", ") || "none"}.`,
      ),
    );
    return;
  }
  const branchName = requested && summary.branches.includes(requested)
    ? requested
    : summary.branches.includes(summary.defaultBranch)
      ? summary.defaultBranch
      : summary.branches[0] ?? "";

  /** @type {BranchFile} */
  let branch;
  try {
    branch = await loadBranch(summary.id, branchName);
  } catch (error) {
    if (token !== renderToken) return;
    document.title = `${summary.name} · GITYARD`;
    paintChrome(index, route, summary, null, "");
    view.replaceChildren(errorBox("BRANCH UNREADABLE", errorText(error)));
    return;
  }
  if (token !== renderToken) return;

  if (route.page === "rev") {
    const requested = (route.commit || "").toLowerCase();
    const known = branch.commits.find(
      (commit) => commit.hash === requested || commit.short === requested || commit.hash.startsWith(requested),
    );
    const hash = known?.hash || requested;
    if (!/^[0-9a-f]{7,64}$/.test(hash)) {
      document.title = `${summary.name} · GITYARD`;
      paintChrome(index, route, summary, branch, "");
      view.replaceChildren(errorBox("UNKNOWN REVISION", "That commit id was rejected."));
      return;
    }
    try {
      const revision = await loadRevision(summary.id, hash);
      if (token !== renderToken) return;
      document.title = `${revision.short} · ${summary.name} · GITYARD`;
      paintChrome(index, route, summary, branch, revision.short);
      view.replaceChildren(renderRevision(summary, branch, revision, { ...route, commit: hash }, index.generated));
    } catch (error) {
      if (token !== renderToken) return;
      document.title = `${summary.name} · GITYARD`;
      paintChrome(index, route, summary, branch, "");
      view.replaceChildren(errorBox("REVISION UNREADABLE", errorText(error)));
    }
    return;
  }

  if (route.page === "file") {
    const rel = safeRel(route.path || "");
    const entry = rel == null ? undefined : branch.entries.find((item) => item.path === rel);
    if (!entry) {
      document.title = `${summary.name} · GITYARD`;
      paintChrome(index, route, summary, branch, route.path || "");
      view.replaceChildren(errorBox("UNKNOWN PATH", `${route.path || "(empty)"} is not on ${branch.branch}.`));
      return;
    }
    /** @type {import("./types.js").FileDoc|null} */
    let doc = null;
    if (entry.history && entry.kind !== "submodule") {
      try {
        doc = await loadFileDoc(entry.history);
      } catch (error) {
        if (token !== renderToken) return;
        document.title = `${entry.path} · ${summary.name} · GITYARD`;
        paintChrome(index, route, summary, branch, entry.path);
        view.replaceChildren(errorBox("HISTORY UNREADABLE", errorText(error)));
        return;
      }
    }
    if (token !== renderToken) return;
    document.title = `${entry.path} · ${summary.name} · GITYARD`;
    paintChrome(index, route, summary, branch, entry.path);
    view.replaceChildren(renderFile(summary, branch, entry, doc, route.commit, index.generated));
    return;
  }

  document.title = `${summary.name} · GITYARD`;
  const dir = safeRel(route.path || "") ?? "";
  paintChrome(index, route, summary, branch, dir);
  view.replaceChildren(renderRepo(summary, branch, { ...route, path: dir, branch: branch.branch }, index.generated));
}

function boot() {
  applyTheme(storedTheme());
  applyTz(storedTz());
  bindGlobal();
  if (!location.hash) location.hash = "#/";
  void render();
}

boot();
