/**
 * Heatmap day drill-down. Repositories that committed on one author-calendar day.
 */

import { emptyState, h } from "./dom.js";
import { relativeTime } from "./format.js";
import { href } from "./router.js";
import { stamp } from "./timezone.js";

/**
 * @typedef {import("./types.js").DayRepo} DayRepo
 * @typedef {import("./types.js").DaysFile} DaysFile
 * @typedef {import("./types.js").IndexFile} IndexFile
 */

/**
 * @param {DayRepo[]} repos
 * @returns {DayRepo[]}
 */
function newestFirst(repos) {
  return [...repos].sort((a, b) => {
    const aDate = a.commits[0]?.date || "";
    const bDate = b.commits[0]?.date || "";
    if (aDate === bDate) return a.name.localeCompare(b.name);
    return aDate < bDate ? 1 : -1;
  });
}

/**
 * @param {number} count
 * @returns {string}
 */
function fileLabel(count) {
  if (count === 1) return "1 file";
  return `${count} files`;
}

/**
 * @param {IndexFile} index
 * @param {DaysFile} days
 * @param {string} day
 * @returns {HTMLElement}
 */
export function renderDay(index, days, day) {
  const page = h("div", { class: "page", id: "day-view" });
  const repos = newestFirst(days.days[day] || []);
  const commits = repos.reduce((sum, repo) => sum + repo.commits.length, 0);
  const noun = repos.length === 1 ? "REPOSITORY" : "REPOSITORIES";

  const head = h("section", { class: "block", id: "day-head" });
  head.append(
    h(
      "header",
      { class: "block-head" },
      h("span", { class: "section-title" }, day),
      h("span", { class: "block-meta" }, "DAY"),
      h("span", { class: "block-meta" }, `${repos.length} ${noun}`),
      h("span", { class: "block-meta" }, `${commits} COMMITS`),
    ),
  );
  head.append(
    h(
      "p",
      { class: "help-line page-note" },
      "Repositories with commits on this author-calendar day, newest first. The heatmap uses the same day.",
    ),
  );
  page.append(head);

  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    page.append(emptyState("UNKNOWN DAY", "That date is not a calendar day."));
    return page;
  }
  if (repos.length === 0) {
    page.append(emptyState("NO COMMITS", `Nothing in the index was committed on ${day}.`));
    return page;
  }

  for (const repo of repos) {
    const known = index.repos.some((item) => item.id === repo.id);
    const block = h("section", { class: "block day-repo" });
    const title = h("span", { class: "section-title" });
    title.append(
      known
        ? h("a", { href: href({ page: "repo", repoId: repo.id }) }, repo.name)
        : repo.name,
    );
    const ordered = [...repo.commits].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    block.append(
      h(
        "header",
        { class: "block-head" },
        title,
        h("span", { class: "block-meta" }, `${ordered.length} COMMITS`),
      ),
    );
    const table = h("table", { class: "data day-commits" });
    const headRow = h("tr");
    for (const label of ["SUBJECT", "CHANGES", "WHEN"]) {
      headRow.append(h("th", { scope: "col" }, label));
    }
    const tbody = h("tbody");
    for (const commit of ordered) {
      const link = href({ page: "rev", repoId: repo.id, commit: commit.hash });
      const when = commit.date ? relativeTime(commit.date) : "—";
      tbody.append(
        h(
          "tr",
          null,
          h("td", { class: "subject" }, h("a", { href: link }, commit.subject || "(no subject)")),
          h("td", null, fileLabel(commit.files)),
          h("td", { class: "when", "data-tip": commit.date ? stamp(commit.date) : undefined }, when),
        ),
      );
    }
    table.append(h("thead", null, headRow), tbody);
    block.append(h("div", { class: "table-scroll" }, table));
    page.append(block);
  }
  return page;
}
