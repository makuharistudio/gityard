/** Theme ids match style/app.css. "dark" is the :root default (no attribute). */

/** @type {string} */
export const THEME_KEY = "gityard-theme";

/** @type {readonly {id: string, label: string}[]} */
export const THEMES = [
  { id: "dark", label: "DARK" },
  { id: "light", label: "LIGHT" },
  { id: "horizon", label: "HORIZON" },
  { id: "hc-green", label: "HC-GREEN" },
  { id: "hc-blue", label: "HC-BLUE" },
  { id: "hc-orange", label: "HC-ORANGE" },
];

/**
 * @typedef {"dark"|"light"|"horizon"|"hc-green"|"hc-blue"|"hc-orange"} ThemeId
 */

/**
 * @param {string|null} value
 * @returns {value is ThemeId}
 */
export function isTheme(value) {
  return THEMES.some((theme) => theme.id === value);
}

/**
 * @returns {ThemeId}
 */
export function storedTheme() {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    if (isTheme(stored)) return stored;
  } catch {
    /* private mode or a blocked storage API */
  }
  return "dark";
}

/**
 * @param {ThemeId} id
 * @param {boolean} [persist]
 */
export function applyTheme(id, persist = true) {
  const root = document.documentElement;
  if (id === "dark") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", id);
  if (!persist) return;
  try {
    localStorage.setItem(THEME_KEY, id);
  } catch {
    /* ignore quota / privacy errors; the attribute still applies for this load */
  }
}
