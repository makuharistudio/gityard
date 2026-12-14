/** Font size in pixels. The choice is stored like the theme, and boot.js applies it before paint. */

/** @type {string} */
export const FONT_KEY = "gityard-font";

/** @type {number} */
export const DEFAULT_FONT = 13;

/** @type {readonly number[]} */
export const FONT_SIZES = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];

/**
 * @param {unknown} value
 * @returns {value is number}
 */
export function isFontSize(value) {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isInteger(n) && n >= 8 && n <= 20;
}

/**
 * @returns {number}
 */
export function storedFontSize() {
  try {
    const stored = localStorage.getItem(FONT_KEY);
    if (isFontSize(stored)) return Number(stored);
  } catch {
    /* private mode or a blocked storage API */
  }
  return DEFAULT_FONT;
}

/**
 * @param {number|string} size
 * @param {boolean} [persist]
 */
export function applyFontSize(size, persist = true) {
  if (!isFontSize(size)) return;
  const n = Number(size);
  document.documentElement.setAttribute("data-font", String(n));
  if (!persist) return;
  try {
    localStorage.setItem(FONT_KEY, String(n));
  } catch {
    /* ignore quota / privacy errors; the attribute still applies for this load */
  }
}
