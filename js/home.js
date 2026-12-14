/**
 * Home: contribution heatmap and the repository list, newest first.
 */

import { h } from "./dom.js";
import { formatBytes, relativeTime } from "./format.js";
import { buildHeatmap, contributionYears, mountHeatmap, todayUtc } from "./heatmap.js";
import { href } from "./router.js";
import { stamp } from "./timezone.js";

/**
 * @typedef {import("./types.js").IndexFile} IndexFile
 * @typedef {import("./types.js").RepoSummary} RepoSummary
 */

/**
 * @param {IndexFile} index
 * @returns {RepoSummary[]}
 */
function sortedRepos(index) {
  return [...index.repos].sort((a, b) => {
    if (a.updated === b.updated) return a.name.localeCompare(b.name);
    if (!a.updated) return 1;
    if (!b.updated) return -1;
    return a.updated < b.updated ? 1 : -1;
  });
}

/**
 * @param {IndexFile} index
 * @param {string} year
 * @returns {HTMLElement}
 */
export function renderHome(index, year) {
  const page = h("div", { class: "page" });
  const today = todayUtc();
  const mode = year === "last" || /^\d{4}$/.test(year) ? year : "last";
  const model = buildHeatmap(index.contributions ?? {}, mode, today);
  const noun = model.total === 1 ? "contribution" : "contributions";

  const heat = h("section", { class: "block", id: "heatmap" });
  const head = h("header", { class: "block-head" });
  head.append(
    h("span", { class: "section-title" }, "CONTRIBUTIONS"),
    h("span", { class: "block-meta", id: "heat-total" }, `${model.total} ${noun} in ${model.title}`),
  );
  const years = h("div", { class: "year-row" });
  years.append(h("a", { class: mode === "last" ? "tb-btn active" : "tb-btn", href: href({ page: "home", year: "last" }) }, "LAST"));
  for (const value of contributionYears(index.contributions ?? {}, today)) {
    const id = String(value);
    years.append(h("a", { class: mode === id ? "tb-btn active" : "tb-btn", href: href({ page: "home", year: id }) }, id));
  }
  head.append(years);
  const body = h("div", { class: "block-body" });
  const host = h("div", { id: "heat-host" });
  mountHeatmap(host, model);
  const legend = h("div", { class: "heat-legend" }, "LESS");
  for (const level of ["0", "1", "2", "3", "4"]) {
    legend.append(h("span", { class: "heat-cell legend", "data-level": level }));
  }
  legend.append(" MORE");
  body.append(host, legend);
  heat.append(head, body);

  const list = h("section", { class: "block", id: "repo-list" });
  list.append(
    h(
      "header",
      { class: "block-head" },
      h("span", { class: "section-title" }, "REPOSITORIES"),
      h("span", { class: "block-meta" }, `${index.repos.length} INDEXED · SORTED BY UPDATE`),
    ),
  );

  if (index.repos.length === 0) {
    list.append(
      h(
        "div",
        { class: "empty-state" },
        h("p", null, "No repositories in the index."),
        h("p", null, "Publish into ~/gityard with scripts/publish-repo.sh, then run python3 scripts/scan-repos.py."),
      ),
    );
  } else {
    const table = h("table", { class: "data repos" });
    const headRow = h("tr");
    for (const label of ["NAME", "DESCRIPTION", "LANG", "UPDATED"]) {
      headRow.append(h("th", { scope: "col" }, label));
    }
    const tbody = h("tbody");
    for (const repo of sortedRepos(index)) {
      const row = h("tr");
      const name = repo.error
        ? h("span", { class: "danger" }, repo.name)
        : h("a", { href: href({ page: "repo", repoId: repo.id }) }, repo.name);
      row.append(h("td", { class: "name" }, name));
      row.append(h("td", { class: "desc" }, repo.error || repo.description || "—"));
      row.append(h("td", { class: "lang" }, repo.language || "—"));
      const when = repo.updated ? relativeTime(repo.updated) : "—";
      const updated = h("td", { class: "when" }, when);
      if (repo.updated) updated.setAttribute("data-tip", stamp(repo.updated));
      row.append(updated);
      tbody.append(row);
    }
    table.append(h("thead", null, headRow), tbody);
    list.append(h("div", { class: "table-scroll" }, table));
  }

  const foot = h(
    "p",
    { class: "help-line page-note" },
    `Tree size ${formatBytes(index.totalBytes)} across default branches. Indexed from ${index.reposPath}. The index is read-only.`,
  );
  page.append(heat, list, foot);
  return page;
}
