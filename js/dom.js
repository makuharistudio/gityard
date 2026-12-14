/**
 * DOM construction. Strings become text nodes. Nothing here parses HTML.
 * textContent escapes & < > " ' at insertion time, so callers do not pre-escape
 * (pre-escaping would show the entities as literal text).
 */

import { plain } from "./format.js";
import { isSafeHref, safeDomId, safeDownloadName } from "./paths.js";

/**
 * @typedef {Node|string|number|null|false|undefined} Child
 * @typedef {Record<string, string|null|undefined>} Props
 */

/**
 * @param {HTMLElement} node
 * @param {string} key
 * @param {string} value
 */
function setProp(node, key, value) {
  if (key === "class") {
    node.className = value;
    return;
  }
  const lower = key.toLowerCase();
  if (lower.startsWith("on")) return;
  if (lower === "href" || lower === "src") {
    if (!isSafeHref(value)) return;
    node.setAttribute(lower, value);
    return;
  }
  if (lower === "download") {
    node.setAttribute("download", safeDownloadName(value));
    return;
  }
  if (lower === "id") {
    const id = safeDomId(value);
    if (id) node.id = id;
    return;
  }
  if (lower === "style") return;
  if (lower === "disabled") {
    if ("disabled" in node) node.disabled = true;
    node.setAttribute("disabled", "");
    return;
  }
  node.setAttribute(key, plain(value));
}

/**
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {Props|null} [props]
 * @param {...Child} children
 * @returns {HTMLElementTagNameMap[K]}
 */
export function h(tag, props, ...children) {
  const node = document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value == null) continue;
      setProp(node, key, value);
    }
  }
  for (const child of children) {
    if (child == null || child === false) continue;
    if (typeof child === "string" || typeof child === "number") node.append(plain(child));
    else node.append(child);
  }
  return node;
}

/**
 * Assign text. Control characters other than tab and newline are dropped.
 * @param {Node} node
 * @param {unknown} value
 */
export function setText(node, value) {
  node.textContent = plain(value);
}

/**
 * Copy plain text. The button and status node are the same chrome as fenced code.
 * @param {HTMLButtonElement} button
 * @param {HTMLElement} status
 * @param {string} text
 */
export function wireCopy(button, status, text) {
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const finish = () => {
      status.textContent = "COPIED";
      status.classList.add("visible");
      window.setTimeout(() => {
        status.classList.remove("visible");
        window.setTimeout(() => {
          if (!status.classList.contains("visible")) status.textContent = "";
        }, 200);
      }, 1600);
    };
    const fallback = () => {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.focus();
      area.select();
      try {
        document.execCommand("copy");
      } catch {
        /* ignore */
      }
      area.remove();
      finish();
    };
    const write = navigator.clipboard?.writeText?.(text);
    if (!write) {
      fallback();
      return;
    }
    const timed = new Promise((_resolve, reject) => {
      window.setTimeout(() => reject(new Error("clipboard-timeout")), 400);
    });
    Promise.race([write, timed]).then(finish, fallback);
  });
}

/**
 * @param {string} message
 * @returns {HTMLElement}
 */
export function loading(message) {
  return h("div", { class: "empty-state", role: "status" }, h("div", { class: "section-title" }, "READING"), h("p", null, message));
}

/**
 * @param {string} title
 * @param {string} detail
 * @returns {HTMLElement}
 */
export function errorBox(title, detail) {
  return h(
    "div",
    { class: "empty-state" },
    h("div", { class: "section-title danger" }, title),
    h("p", null, detail),
  );
}

/**
 * @param {string} title
 * @param {string} detail
 * @returns {HTMLElement}
 */
export function emptyState(title, detail) {
  return h(
    "div",
    { class: "empty-state" },
    h("div", { class: "section-title" }, title),
    h("p", null, detail),
  );
}
