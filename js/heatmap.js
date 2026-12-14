/** Contribution grid. Columns are weeks (Sunday first), rows are weekdays. */

/**
 * @typedef {Object} HeatCell
 * @property {string} date
 * @property {number} count
 * @property {0|1|2|3|4} level
 */

/**
 * @typedef {Object} HeatMonth
 * @property {string} label
 * @property {number} col
 */

/**
 * @typedef {Object} HeatModel
 * @property {string} title
 * @property {number} total
 * @property {(HeatCell|null)[][]} weeks
 * @property {HeatMonth[]} months
 * @property {string} start
 * @property {string} end
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * @param {number} count
 * @returns {0|1|2|3|4}
 */
export function heatLevel(count) {
  if (count <= 0) return 0;
  if (count <= 2) return 1;
  if (count <= 5) return 2;
  if (count <= 9) return 3;
  return 4;
}

/**
 * @param {number} ms
 * @returns {string}
 */
export function formatDay(ms) {
  const date = new Date(ms);
  const p = (/** @type {number} */ n) => String(n).padStart(2, "0");
  return `${date.getUTCFullYear()}-${p(date.getUTCMonth() + 1)}-${p(date.getUTCDate())}`;
}

/**
 * @param {string} day
 * @returns {number}
 */
export function parseDay(day) {
  const [year, month, date] = day.split("-").map(Number);
  return Date.UTC(year || 1970, (month || 1) - 1, date || 1);
}

/**
 * @param {Date} [now]
 * @returns {string}
 */
export function todayUtc(now = new Date()) {
  return formatDay(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/**
 * @param {number} ms
 * @param {number} days
 * @returns {number}
 */
function addDays(ms, days) {
  return ms + days * 86400000;
}

/**
 * @param {unknown} value
 * @returns {number}
 */
function asCount(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(Math.floor(n), 1000000);
}

/**
 * @param {Record<string, number>} counts
 * @param {string} today
 * @returns {number[]}
 */
export function contributionYears(counts, today) {
  /** @type {Set<number>} */
  const years = new Set();
  const current = Number(today.slice(0, 4));
  if (Number.isFinite(current)) years.add(current);
  for (const day of Object.keys(counts || {})) {
    if (!asCount(counts[day])) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    const year = Number(day.slice(0, 4));
    if (Number.isFinite(year)) years.add(year);
  }
  return [...years].sort((a, b) => b - a);
}

/**
 * @param {string} mode
 * @param {string} today
 * @returns {{start: string, end: string, title: string}}
 */
function rangeFor(mode, today) {
  if (mode !== "last" && /^\d{4}$/.test(mode)) {
    const year = mode;
    const start = `${year}-01-01`;
    let end = `${year}-12-31`;
    if (start > today) return { start: today, end: today, title: year };
    if (end > today) end = today;
    return { start, end, title: year };
  }
  const endMs = parseDay(today);
  return { start: formatDay(addDays(endMs, -364)), end: today, title: "the last year" };
}

/**
 * @param {Record<string, number>} counts
 * @param {string} mode
 * @param {string} today
 * @returns {HeatModel}
 */
export function buildHeatmap(counts, mode, today) {
  const { start, end, title } = rangeFor(mode, today);
  let cursor = parseDay(start);
  cursor = addDays(cursor, -new Date(cursor).getUTCDay());
  const endMs = parseDay(end);
  const gridEnd = addDays(endMs, 6 - new Date(endMs).getUTCDay());
  const source = counts || {};

  /** @type {(HeatCell|null)[][]} */
  const weeks = [];
  for (let week = cursor; week <= gridEnd; week = addDays(week, 7)) {
    /** @type {(HeatCell|null)[]} */
    const column = [];
    for (let day = 0; day < 7; day += 1) {
      const date = formatDay(addDays(week, day));
      if (date < start || date > end) {
        column.push(null);
      } else {
        const count = asCount(source[date]);
        column.push({ date, count, level: heatLevel(count) });
      }
    }
    weeks.push(column);
  }

  /** @type {HeatMonth[]} */
  const months = [];
  /** @type {Set<string>} */
  const seen = new Set();
  weeks.forEach((week, col) => {
    for (const cell of week) {
      if (!cell) continue;
      const key = cell.date.slice(0, 7);
      if (seen.has(key)) continue;
      seen.add(key);
      const prev = months[months.length - 1];
      if (!prev || col - prev.col >= 2) {
        months.push({ label: MONTHS[Number(cell.date.slice(5, 7)) - 1] ?? "", col });
      }
      break;
    }
  });

  let total = 0;
  for (const week of weeks) {
    for (const cell of week) if (cell) total += cell.count;
  }

  return { title, total, weeks, months, start, end };
}

/**
 * @param {HTMLElement} host
 * @param {HeatModel} model
 */
export function mountHeatmap(host, model) {
  host.replaceChildren();
  /* Week count and month columns are unitless custom properties. Cell size,
     gap, and label type live in CSS so a font change reflows without a remount. */
  host.style.setProperty("--heat-weeks", String(Math.max(model.weeks.length, 1)));

  const scroll = document.createElement("div");
  scroll.className = "heat-scroll";

  const months = document.createElement("div");
  months.className = "heat-months";
  for (const month of model.months) {
    const label = document.createElement("span");
    label.className = "heat-month";
    label.textContent = month.label;
    label.style.setProperty("--heat-col", String(month.col));
    months.appendChild(label);
  }

  const body = document.createElement("div");
  body.className = "heat-body";

  const days = document.createElement("div");
  days.className = "heat-days";
  days.setAttribute("aria-hidden", "true");
  for (const label of ["", "Mon", "", "Wed", "", "Fri", ""]) {
    const span = document.createElement("span");
    span.textContent = label;
    days.appendChild(span);
  }

  const grid = document.createElement("div");
  grid.className = "heat-grid";
  grid.setAttribute("role", "grid");
  grid.setAttribute("aria-label", "Contribution heatmap");

  for (const week of model.weeks) {
    for (const cell of week) {
      if (!cell) {
        const pad = document.createElement("button");
        pad.type = "button";
        pad.className = "heat-cell";
        pad.disabled = true;
        pad.tabIndex = -1;
        pad.dataset.level = "pad";
        pad.setAttribute("aria-hidden", "true");
        grid.appendChild(pad);
        continue;
      }
      const link = document.createElement("a");
      link.className = "heat-cell";
      link.href = `#/d/${cell.date}`;
      link.dataset.level = String(cell.level);
      const noun = cell.count === 1 ? "commit" : "commits";
      const tip = cell.count === 0 ? `${cell.date} — no commits` : `${cell.date} — ${cell.count} ${noun}`;
      link.dataset.tip = tip;
      link.setAttribute("aria-label", tip);
      grid.appendChild(link);
    }
  }

  body.append(days, grid);
  scroll.append(months, body);
  host.appendChild(scroll);
}
