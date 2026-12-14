/** Byte sizes, plain-text cleanup, and English timestamps. No locale library. */

const UNITS = ["B", "KB", "MB", "GB", "TB"];

/**
 * Drop C0 controls other than tab, LF, and CR, plus DEL and Unicode line separators.
 * This is display cleanup. HTML escaping is done by assigning the result to textContent.
 * @param {unknown} value
 * @returns {string}
 */
export function plain(value) {
  const text = value == null ? "" : String(value);
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    const code = text.codePointAt(i);
    if (code === undefined) continue;
    if (code > 0xffff) i += 1;
    if (code === 9 || code === 10 || code === 13) {
      out += String.fromCodePoint(code);
      continue;
    }
    if (code < 32 || code === 127 || code === 0x2028 || code === 0x2029) continue;
    out += String.fromCodePoint(code);
  }
  return out;
}

/**
 * Escape the characters that break out of HTML text or a double-quoted attribute.
 * Prefer textContent / setAttribute. Use this only when a string must be escaped
 * before it is placed in a context the parser will read as markup.
 * @param {unknown} value
 * @returns {string}
 */
export function escapeHtml(value) {
  return plain(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Approximate size in B / KB / MB / GB / TB.
 * @param {number} bytes
 * @returns {string}
 */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  if (unit === 0) return `${Math.round(value)} B`;
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  const text = value.toFixed(digits).replace(/\.0+$/, "").replace(/(\.\d)0$/, "$1");
  return `${text} ${UNITS[unit]}`;
}

/**
 * @param {Date} date
 * @returns {string}
 */
export function offsetLabel(date) {
  const minutes = -date.getTimezoneOffset();
  const sign = minutes >= 0 ? "+" : "-";
  const abs = Math.abs(minutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  return `UTC${sign}${hh}:${mm}`;
}

/**
 * Absolute timestamp. "local" uses the browser zone. "utc" is the clock meridian.
 * @param {string} iso
 * @param {"local"|"utc"} [mode]
 * @returns {string}
 */
export function absoluteStamp(iso, mode = "local") {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return iso || "—";
  const date = new Date(then);
  const p = (/** @type {number} */ n) => String(n).padStart(2, "0");
  if (mode === "utc") {
    return `${date.getUTCFullYear()}-${p(date.getUTCMonth() + 1)}-${p(date.getUTCDate())} ${p(date.getUTCHours())}:${p(date.getUTCMinutes())} UTC`;
  }
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ${p(date.getHours())}:${p(date.getMinutes())} ${offsetLabel(date)}`;
}

/**
 * UTC form of {@link absoluteStamp}. Unparseable input is returned unchanged.
 * @param {string} iso
 * @returns {string}
 */
export function utcStamp(iso) {
  return absoluteStamp(iso, "utc");
}

/**
 * @param {Date} now
 * @param {"local"|"utc"} mode
 * @returns {string}
 */
export function clockText(now, mode) {
  const p = (/** @type {number} */ n) => String(n).padStart(2, "0");
  if (mode === "utc") {
    return `${p(now.getUTCHours())}:${p(now.getUTCMinutes())}:${p(now.getUTCSeconds())} UTC`;
  }
  return `${p(now.getHours())}:${p(now.getMinutes())}:${p(now.getSeconds())} ${offsetLabel(now)}`;
}

/**
 * @param {number} n
 * @param {string} unit
 * @param {boolean} future
 * @returns {string}
 */
function ago(n, unit, future) {
  const word = n === 1 ? unit : `${unit}s`;
  return future ? `in ${n} ${word}` : `${n} ${word} ago`;
}

/**
 * Relative English phrase. Falls back to a UTC timestamp when the input
 * cannot be parsed or the clock math throws.
 * @param {string} iso
 * @param {number} [nowMs]
 * @returns {string}
 */
export function relativeTime(iso, nowMs = Date.now()) {
  try {
    if (!iso) return "—";
    const then = Date.parse(iso);
    if (!Number.isFinite(then)) return utcStamp(iso);
    const delta = nowMs - then;
    const future = delta < 0;
    const sec = Math.abs(Math.round(delta / 1000));
    if (sec < 45) return "just now";
    const min = Math.round(sec / 60);
    if (min < 60) return ago(Math.max(1, min), "minute", future);
    const hr = Math.round(sec / 3600);
    if (hr < 24) return ago(Math.max(1, hr), "hour", future);
    const day = Math.round(sec / 86400);
    if (day < 7) return ago(Math.max(1, day), "day", future);
    const week = Math.round(day / 7);
    if (week < 5) return ago(Math.max(1, week), "week", future);
    const month = Math.round(day / 30);
    if (month < 12) return ago(Math.max(1, month), "month", future);
    const year = Math.round(day / 365);
    return ago(Math.max(1, year), "year", future);
  } catch {
    return utcStamp(iso);
  }
}
