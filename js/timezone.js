/**
 * Display clock. The browser zone is the default. "utc" is the other choice.
 * The value is stored in localStorage under gityard-tz. Heatmap days are not
 * shifted: they stay the author-date calendar days the scanner recorded.
 */

import { absoluteStamp, clockText } from "./format.js";

/** @type {string} */
export const TZ_KEY = "gityard-tz";

/** @type {readonly {id: "local"|"utc", label: string}[]} */
export const TZ_MODES = [
  { id: "local", label: "LOCAL" },
  { id: "utc", label: "UTC" },
];

/**
 * @param {string|null} value
 * @returns {value is "local"|"utc"}
 */
export function isTz(value) {
  return value === "local" || value === "utc";
}

/**
 * @returns {"local"|"utc"}
 */
export function storedTz() {
  try {
    const stored = localStorage.getItem(TZ_KEY);
    if (isTz(stored)) return stored;
  } catch {
    /* private mode or a blocked storage API */
  }
  return "local";
}

/**
 * @param {"local"|"utc"} id
 * @param {boolean} [persist]
 */
export function applyTz(id, persist = true) {
  if (!isTz(id)) return;
  document.documentElement.setAttribute("data-tz", id);
  if (!persist) return;
  try {
    localStorage.setItem(TZ_KEY, id);
  } catch {
    /* ignore quota / privacy errors; the attribute still applies for this load */
  }
}

/**
 * Absolute stamp in the saved zone.
 * @param {string} iso
 * @returns {string}
 */
export function stamp(iso) {
  return absoluteStamp(iso, storedTz());
}

/**
 * Status-bar clock in the saved zone.
 * @param {Date} [now]
 * @returns {string}
 */
export function clock(now = new Date()) {
  return clockText(now, storedTz());
}
