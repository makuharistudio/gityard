/**
 * Markdown to DOM. Block and inline parsing follows the approach in
 * makuharistudio/makuharistudio.github.io source/library/markdown.ts:
 * optional frontmatter, headings, paragraphs, lists, fenced code, emphasis,
 * links, and horizontal rules.
 *
 * Text is inserted with textContent. The only tags produced from the source
 * are h1–h6, p, ul, ol, li, pre, code, a, hr, strong, em, img, table, thead,
 * tbody, tr, th, and td. Raw HTML in the source is shown as text. Links always
 * get rel="noreferrer". An image is an img only when the resolved URL is a
 * same-origin data/ path with a gif, png, svg, jpg, jpeg, or webp suffix.
 * The copy button and the code-block chrome are fixed UI, not source HTML.
 */

import { wireCopy } from "./dom.js";
import { plain } from "./format.js";
import { isImagePath, isSafeHref } from "./paths.js";

/**
 * @typedef {Object} MarkdownOptions
 * @property {(href: string) => string} [linkHref] Return a safe href, or "" to render the label as text.
 * @property {(href: string) => string} [imageSrc] Return a safe URL, or "" to drop the image link.
 */

/**
 * @typedef {Object} InlineToken
 * @property {"text"|"code"|"em"|"strong"|"link"|"image"} type
 * @property {string} [text]
 * @property {string} [href]
 * @property {InlineToken[]} [children]
 */

/**
 * @typedef {Object} ListItem
 * @property {string} text
 * @property {Block[]} blocks
 */

/**
 * @typedef {Object} Block
 * @property {"h"|"p"|"ul"|"ol"|"pre"|"hr"|"gap"|"table"} type
 * @property {number} [level]
 * @property {string} [text]
 * @property {ListItem[]} [items]
 * @property {string[]} [header]
 * @property {("left"|"center"|"right")[]} [align]
 * @property {string[][]} [rows]
 * @property {string} [lang]
 * @property {string} [marker]
 * @property {number} [blanks]
 * @property {number} [indent]
 * @property {boolean} [flush]
 */

const BULLET_RE = /^(\s*)([-*]|\d+\.)\s+(\S.*)$/;
const FENCE_RE = /^(\s*)```(.*)$/;
const HEADING_TAGS = ["h1", "h2", "h3", "h4", "h5", "h6"];

/**
 * @param {string|undefined} ch
 * @returns {boolean}
 */
function isWhitespace(ch) {
  return ch !== undefined && /\s/.test(ch);
}

/**
 * @param {string|undefined} ch
 * @returns {boolean}
 */
function isPunctuation(ch) {
  return ch !== undefined && /[!"#$%&'()*+,\-./:;<=>?@[\\\]^`{|}~]/.test(ch);
}

/**
 * Left-flanking: the run can open emphasis. Underscores refuse intra-word opens.
 * @param {string} source
 * @param {number} index
 * @param {number} length
 * @param {"*"|"_"} marker
 * @returns {boolean}
 */
function canOpen(source, index, length, marker) {
  const after = source[index + length];
  if (after === undefined || isWhitespace(after)) return false;
  if (marker === "*") return true;
  const before = source[index - 1];
  return before === undefined || isWhitespace(before) || isPunctuation(before) || before === "*";
}

/**
 * @param {string} source
 * @param {number} closerStart
 * @param {number} used
 * @param {"*"|"_"} marker
 * @returns {boolean}
 */
function canClose(source, closerStart, used, marker) {
  const before = source[closerStart - 1];
  if (before === undefined || isWhitespace(before)) return false;
  if (marker === "*") return true;
  const after = source[closerStart + used];
  return after === undefined || isWhitespace(after) || isPunctuation(after) || after === "*";
}

/**
 * @param {string} source
 * @param {number} from
 * @param {"*"|"_"} marker
 * @param {number} need
 * @returns {number}
 */
function findCloser(source, from, marker, need) {
  for (let j = from; j < source.length; j += 1) {
    if (source[j] === "\\") {
      j += 1;
      continue;
    }
    if (source[j] === "`") {
      const end = source.indexOf("`", j + 1);
      j = end === -1 ? source.length : end;
      continue;
    }
    if (source[j] !== marker) continue;
    let length = 0;
    while (source[j + length] === marker) length += 1;
    if (length >= need && canClose(source, j, need, marker)) return j;
    j += length - 1;
  }
  return -1;
}

/**
 * @param {string} source
 * @returns {InlineToken[]}
 */
function tokenizeInline(source) {
  /** @type {InlineToken[]} */
  const tokens = [];
  let text = "";
  let i = 0;

  const flush = () => {
    if (text.length === 0) return;
    tokens.push({ type: "text", text });
    text = "";
  };

  while (i < source.length) {
    const ch = source[i] ?? "";

    if (ch === "\\" && i + 1 < source.length) {
      text += source[i + 1];
      i += 2;
      continue;
    }

    if (ch === "`") {
      const end = source.indexOf("`", i + 1);
      if (end !== -1) {
        flush();
        tokens.push({ type: "code", text: source.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    if (ch === "!" || ch === "[") {
      const found = matchWrappedLink(source, i, ch === "!");
      if (found) {
        flush();
        if (ch === "!") tokens.push({ type: "image", text: found.label, href: found.href });
        else tokens.push({ type: "link", href: found.href, children: tokenizeInline(found.label) });
        i += found.length;
        continue;
      }
    }

    if (ch === "*" || ch === "_") {
      const marker = /** @type {"*"|"_"} */ (ch);
      let length = 0;
      while (source[i + length] === marker) length += 1;
      const openLen = Math.min(length, 3);
      const closeAt = canOpen(source, i, openLen, marker)
        ? findCloser(source, i + openLen, marker, openLen)
        : -1;
      if (closeAt !== -1) {
        flush();
        const children = tokenizeInline(source.slice(i + openLen, closeAt));
        if (openLen === 3) tokens.push({ type: "em", children: [{ type: "strong", children }] });
        else if (openLen === 2) tokens.push({ type: "strong", children });
        else tokens.push({ type: "em", children });
        i = closeAt + openLen;
        continue;
      }
      text += source.slice(i, i + length);
      i += length;
      continue;
    }

    text += ch;
    i += 1;
  }

  flush();
  return tokens;
}

/**
 * Inline link or image. An optional quoted title after the destination is ignored.
 * @param {string} source
 * @param {number} index
 * @param {boolean} image
 * @returns {{label: string, href: string, length: number}|null}
 */
function matchWrappedLink(source, index, image) {
  const mark = image ? "![" : "[";
  if (!source.startsWith(mark, index)) return null;
  const labelStart = index + mark.length;
  const endAlt = source.indexOf("]", labelStart);
  if (endAlt === -1 || source[endAlt + 1] !== "(") return null;
  let j = endAlt + 2;
  while (j < source.length && /\s/.test(source[j] ?? "")) j += 1;
  let href = "";
  if (source[j] === "<") {
    const close = source.indexOf(">", j + 1);
    if (close === -1) return null;
    href = source.slice(j + 1, close).trim();
    j = close + 1;
  } else {
    const begin = j;
    while (j < source.length && !/\s/.test(source[j] ?? "") && source[j] !== ")") j += 1;
    href = source.slice(begin, j);
  }
  if (!href) return null;
  while (j < source.length && /\s/.test(source[j] ?? "")) j += 1;
  const quote = source[j];
  if (quote === '"' || quote === "'") {
    j += 1;
    while (j < source.length && source[j] !== quote) j += 1;
    if (source[j] !== quote) return null;
    j += 1;
  }
  while (j < source.length && /\s/.test(source[j] ?? "")) j += 1;
  if (source[j] !== ")") return null;
  const label = source.slice(labelStart, endAlt);
  if (!image && label.length === 0) return null;
  return { label, href, length: j + 1 - index };
}

/**
 * Same-origin picture under data/. javascript: and data: URLs never pass.
 * @param {string} src
 * @returns {boolean}
 */
function isSafeImageSrc(src) {
  if (!isSafeHref(src)) return false;
  const path = src.split("?")[0]?.split("#")[0] ?? "";
  return path.startsWith("data/") && isImagePath(path);
}

/**
 * @param {HTMLElement} parent
 * @param {string} src
 * @param {string} alt
 */
function appendImage(parent, src, alt) {
  const label = plain(alt);
  if (!isSafeImageSrc(src)) {
    if (label) parent.append(document.createTextNode(label));
    return;
  }
  const img = document.createElement("img");
  img.setAttribute("src", src);
  img.setAttribute("alt", label);
  img.setAttribute("loading", "lazy");
  parent.append(img);
}

/**
 * Reject javascript: and other unexpected schemes. Relative URLs go through the caller.
 * The mapped result must also pass isSafeHref.
 * @param {string} href
 * @param {((href: string) => string)|undefined} map
 * @param {boolean} allowRelative
 * @returns {string}
 */
function safeDestination(href, map, allowRelative) {
  const trimmed = href.trim();
  if (!trimmed || /[\u0000-\u001F\u007F]/.test(trimmed)) return "";
  if (/^(javascript|data|vbscript):/i.test(trimmed)) return "";
  if (/^https?:\/\//i.test(trimmed) || /^mailto:/i.test(trimmed)) return isSafeHref(trimmed) ? trimmed : "";
  if (trimmed.startsWith("//")) {
    const absolute = `https:${trimmed}`;
    return isSafeHref(absolute) ? absolute : "";
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return "";
  if (!allowRelative) return "";
  const mapped = map ? map(trimmed) : trimmed;
  return typeof mapped === "string" && isSafeHref(mapped) ? mapped : "";
}

/**
 * @param {string} href
 * @returns {HTMLAnchorElement}
 */
/**
 * @param {string} href
 * @returns {HTMLAnchorElement}
 */
function anchor(href) {
  const link = document.createElement("a");
  if (!isSafeHref(href)) return link;
  link.setAttribute("href", href);
  link.setAttribute("rel", "noreferrer");
  if (/^https?:/i.test(href)) link.setAttribute("target", "_blank");
  return link;
}

/**
 * @param {HTMLElement} parent
 * @param {InlineToken[]} tokens
 * @param {MarkdownOptions} options
 */
function appendInlines(parent, tokens, options) {
  for (const token of tokens) {
    if (token.type === "text") {
      parent.append(document.createTextNode(plain(token.text ?? "")));
      continue;
    }
    if (token.type === "code") {
      const code = document.createElement("code");
      code.textContent = plain(token.text ?? "");
      parent.append(code);
      continue;
    }
    if (token.type === "image") {
      const src = safeDestination(token.href ?? "", options.imageSrc, true);
      appendImage(parent, src, token.text ?? "");
      continue;
    }
    if (token.type === "em" || token.type === "strong") {
      const el = document.createElement(token.type);
      appendInlines(el, token.children ?? [], options);
      parent.append(el);
      continue;
    }
    const href = safeDestination(token.href ?? "", options.linkHref, true);
    if (!href) {
      appendInlines(parent, token.children ?? [], options);
      continue;
    }
    const link = anchor(href);
    appendInlines(link, token.children ?? [], options);
    parent.append(link);
  }
}

/**
 * @param {string} line
 * @returns {number}
 */
function indentOf(line) {
  return /^(\s*)/.exec(line)?.[1]?.length ?? 0;
}

/**
 * @param {string} line
 * @returns {string[]}
 */
function splitTableRow(line) {
  let source = line.trim();
  if (source.startsWith("|")) source = source.slice(1);
  if (source.endsWith("|") && !source.endsWith("\\|")) source = source.slice(0, -1);
  /** @type {string[]} */
  const cells = [];
  let cur = "";
  let code = false;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i] ?? "";
    if (ch === "\\" && i + 1 < source.length && !code) {
      cur += source[i + 1] ?? "";
      i += 1;
      continue;
    }
    if (ch === "`") code = !code;
    if (ch === "|" && !code) {
      cells.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

/**
 * :--- left, :---: center, ---: right, --- left.
 * @param {string} cell
 * @returns {"left"|"center"|"right"}
 */
function columnAlign(cell) {
  const text = cell.trim();
  const left = text.startsWith(":");
  const right = text.endsWith(":");
  if (left && right) return "center";
  if (right) return "right";
  return "left";
}

/**
 * @param {string} line
 * @returns {boolean}
 */
function isSeparatorLine(line) {
  if (!line.includes("-")) return false;
  const cells = splitTableRow(line);
  if (cells.length === 0) return false;
  if (cells.some((cell) => !/^:?-+:?$/.test(cell.trim()))) return false;
  return cells.some((cell) => cell.includes("-"));
}

/**
 * @param {string[]} lines
 * @param {number} index
 * @param {number} end
 * @param {number} baseIndent
 * @returns {boolean}
 */
function isTableStart(lines, index, end, baseIndent) {
  if (index + 1 >= end) return false;
  const header = lines[index] ?? "";
  const sep = lines[index + 1] ?? "";
  if (indentOf(header) < baseIndent || indentOf(sep) < baseIndent) return false;
  if (!header.includes("|")) return false;
  if (/^\s*```/.test(header)) return false;
  return isSeparatorLine(sep);
}

/**
 * The separator row marks the header. Its colons set the column alignment.
 * @param {string[]} lines
 * @param {number} start
 * @param {number} end
 * @param {number} baseIndent
 * @returns {{block: Block, next: number}}
 */
function parseTable(lines, start, end, baseIndent) {
  const align = splitTableRow(lines[start + 1] ?? "").map(columnAlign);
  const columns = align.length;
  /**
   * @param {string[]} cells
   * @returns {string[]}
   */
  const fit = (cells) => {
    const out = cells.slice(0, columns);
    while (out.length < columns) out.push("");
    return out;
  };
  /** @type {string[][]} */
  const rows = [];
  let i = start + 2;
  while (i < end) {
    const line = lines[i] ?? "";
    if (line.trim() === "" || indentOf(line) < baseIndent) break;
    if (!line.includes("|")) break;
    if (FENCE_RE.test(line) || /^\s*#{1,6}\s+/.test(line)) break;
    rows.push(fit(splitTableRow(line)));
    i += 1;
  }
  return {
    block: { type: "table", header: fit(splitTableRow(lines[start] ?? "")), align, rows },
    next: i,
  };
}

/**
 * @param {string[]} lines
 * @param {number} start
 * @param {number} end
 * @param {number} baseIndent
 * @returns {{blocks: Block[], next: number}}
 */
function parseBlockLines(lines, start, end, baseIndent) {
  /** @type {Block[]} */
  const blocks = [];
  let i = start;
  let pendingBlanks = 0;

  while (i < end) {
    const line = lines[i] ?? "";
    if (line.trim() === "") {
      pendingBlanks += 1;
      i += 1;
      continue;
    }
    if (blocks.length > 0 && pendingBlanks > 1) {
      blocks.push({ type: "gap", blanks: pendingBlanks - 1 });
    }
    pendingBlanks = 0;
    if (indentOf(line) < baseIndent) break;

    const fence = FENCE_RE.exec(line);
    if (fence && (fence[1]?.length ?? 0) >= baseIndent) {
      const fenceIndent = fence[1]?.length ?? 0;
      /** @type {string[]} */
      const code = [];
      i += 1;
      while (i < end && !/^\s*```/.test(lines[i] ?? "")) {
        code.push(lines[i] ?? "");
        i += 1;
      }
      if (i < end) i += 1;
      blocks.push({
        type: "pre",
        text: code.join("\n"),
        lang: (fence[2] ?? "").trim(),
        indent: fenceIndent,
      });
      continue;
    }

    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line) && indentOf(line) <= baseIndent) {
      blocks.push({ type: "hr" });
      i += 1;
      continue;
    }

    const heading = /^(\s*)(#{1,6})\s+(.*)$/.exec(line);
    if (heading && (heading[1]?.length ?? 0) <= baseIndent) {
      blocks.push({ type: "h", level: heading[2]?.length ?? 1, text: heading[3] ?? "" });
      i += 1;
      continue;
    }

    if (isTableStart(lines, i, end, baseIndent)) {
      const parsed = parseTable(lines, i, end, baseIndent);
      blocks.push(parsed.block);
      i = parsed.next;
      continue;
    }

    const marker = BULLET_RE.exec(line);
    if (marker && (marker[1]?.length ?? 0) >= baseIndent) {
      const parsed = parseList(lines, i, end, marker[1]?.length ?? 0);
      blocks.push(parsed.block);
      i = parsed.next;
      continue;
    }

    /** @type {string[]} */
    const para = [line.trim()];
    i += 1;
    while (i < end) {
      const next = lines[i] ?? "";
      if (next.trim() === "" || indentOf(next) < baseIndent) break;
      if (
        FENCE_RE.test(next) ||
        /^\s*#{1,6}\s+/.test(next) ||
        BULLET_RE.test(next) ||
        /^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(next) ||
        isTableStart(lines, i, end, baseIndent)
      ) {
        break;
      }
      para.push(next.trim());
      i += 1;
    }
    blocks.push({ type: "p", text: para.join(" ") });
  }

  return { blocks, next: i };
}

/**
 * @param {string[]} lines
 * @param {number} index
 * @param {number} end
 * @returns {number}
 */
function skipFence(lines, index, end) {
  let i = index + 1;
  while (i < end && !/^\s*```/.test(lines[i] ?? "")) i += 1;
  return i < end ? i + 1 : i;
}

/**
 * @param {string[]} lines
 * @param {number} index
 * @param {number} end
 * @returns {number}
 */
function nextSignificant(lines, index, end) {
  let i = index;
  while (i < end && (lines[i] ?? "").trim() === "") i += 1;
  return i;
}

/**
 * A blank line or a fence at the item's own indent still belongs to the item
 * when a deeper marker follows. The fence stays in the item so that marker
 * remains nested.
 * @param {string[]} lines
 * @param {number} index
 * @param {number} end
 * @param {number} listIndent
 * @returns {boolean}
 */
function followingBelongsToItem(lines, index, end, listIndent) {
  const at = nextSignificant(lines, index, end);
  if (at >= end) return false;
  const line = lines[at] ?? "";
  const indent = indentOf(line);
  if (indent < listIndent) return false;
  if (FENCE_RE.test(line)) {
    return followingBelongsToItem(lines, skipFence(lines, at, end), end, listIndent);
  }
  const marker = BULLET_RE.exec(line);
  if (marker) return (marker[1]?.length ?? 0) > listIndent;
  if (/^\s*#{1,6}\s+/.test(line)) return false;
  return indent > listIndent;
}

/**
 * @param {string[]} lines
 * @param {number} index
 * @param {number} end
 * @param {number} listIndent
 * @returns {boolean}
 */
function lineBelongsToItem(lines, index, end, listIndent) {
  if (index >= end) return false;
  const line = lines[index] ?? "";
  if (line.trim() === "") return followingBelongsToItem(lines, index + 1, end, listIndent);
  if (FENCE_RE.test(line) && indentOf(line) <= listIndent) {
    return followingBelongsToItem(lines, index, end, listIndent);
  }
  if (indentOf(line) < listIndent) return false;
  const marker = BULLET_RE.exec(line);
  if (marker && (marker[1]?.length ?? 0) <= listIndent) return false;
  if (/^\s*#{1,6}\s+/.test(line) && indentOf(line) <= listIndent) return false;
  if (indentOf(line) === listIndent && !FENCE_RE.test(line)) return false;
  return true;
}

/**
 * @param {string[]} lines
 * @param {number} start
 * @param {number} end
 * @param {number} listIndent
 * @returns {{block: Block, next: number}}
 */
function parseList(lines, start, end, listIndent) {
  const first = BULLET_RE.exec(lines[start] ?? "");
  const ordered = /^\d+\.$/.test(first?.[2] ?? "");
  /** @type {ListItem[]} */
  const items = [];
  let i = start;

  while (i < end) {
    while (i < end && (lines[i] ?? "").trim() === "") i += 1;
    if (i >= end) break;

    const marker = BULLET_RE.exec(lines[i] ?? "");
    const markerIndent = marker?.[1]?.length ?? -1;
    if (!marker || markerIndent !== listIndent) break;
    if (/^\d+\.$/.test(marker[2] ?? "") !== ordered) break;

    /** @type {string[]} */
    const itemLines = [`${" ".repeat(listIndent)}${marker[3] ?? ""}`];
    i += 1;
    while (i < end && lineBelongsToItem(lines, i, end, listIndent)) {
      const next = lines[i] ?? "";
      if (FENCE_RE.test(next)) {
        const after = skipFence(lines, i, end);
        while (i < after) {
          itemLines.push(lines[i] ?? "");
          i += 1;
        }
        continue;
      }
      itemLines.push(next);
      i += 1;
    }

    const nested = parseBlockLines(itemLines, 0, itemLines.length, listIndent);
    for (const nestedBlock of nested.blocks) {
      if (nestedBlock.type === "pre" && (nestedBlock.indent ?? 0) <= listIndent) {
        nestedBlock.flush = true;
      }
    }
    const [firstBlock, ...rest] = nested.blocks;
    items.push({
      text: firstBlock?.type === "p" ? firstBlock.text ?? "" : "",
      blocks: firstBlock?.type === "p" ? rest : nested.blocks,
    });
  }

  return {
    block: { type: ordered ? "ol" : "ul", items, marker: first?.[2] ?? "" },
    next: i,
  };
}

/**
 * @param {HTMLElement} parent
 * @param {Block[]} blocks
 * @param {MarkdownOptions} options
 */
function appendBlocks(parent, blocks, options) {
  for (const block of blocks) parent.appendChild(renderBlock(block, options));
}

/**
 * @param {Block} block
 * @param {MarkdownOptions} options
 * @returns {HTMLElement}
 */
function renderBlock(block, options) {
  if (block.type === "gap") {
    const gap = document.createElement("div");
    gap.className = "md-gap";
    gap.setAttribute("aria-hidden", "true");
    const lines = Math.max(1, block.blanks ?? 1);
    gap.style.height = `calc(${lines} * 1.25em)`;
    return gap;
  }

  if (block.type === "hr") return document.createElement("hr");

  if (block.type === "h") {
    const level = Math.min(6, Math.max(1, block.level ?? 1));
    const el = document.createElement(HEADING_TAGS[level - 1] || "h1");
    appendInlines(el, tokenizeInline(block.text ?? ""), options);
    return el;
  }

  if (block.type === "pre") {
    const wrapper = document.createElement("div");
    wrapper.className = "code-block";
    if (block.lang) {
      const lang = document.createElement("span");
      lang.className = "code-lang";
      lang.textContent = plain(block.lang).slice(0, 32);
      wrapper.appendChild(lang);
    }
    const pre = document.createElement("pre");
    if (block.flush) pre.className = "md-flush";
    const code = document.createElement("code");
    const codeText = plain(block.text ?? "");
    code.textContent = codeText;
    pre.appendChild(code);

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "code-copy-btn";
    btn.textContent = "COPY";
    btn.setAttribute("aria-label", "Copy code");
    const status = document.createElement("span");
    status.className = "code-copy-status";
    wireCopy(btn, status, codeText);

    wrapper.appendChild(btn);
    wrapper.appendChild(status);
    wrapper.appendChild(pre);
    return wrapper;
  }

  if (block.type === "ul" || block.type === "ol") {
    const list = document.createElement(block.type);
    if (block.marker === "-") list.className = "md-dash";
    for (const item of block.items ?? []) {
      const li = document.createElement("li");
      if (item.text) appendInlines(li, tokenizeInline(item.text), options);
      appendBlocks(li, item.blocks, options);
      list.appendChild(li);
    }
    return list;
  }

  if (block.type === "table") {
    const table = document.createElement("table");
    table.className = "md-table";
    const thead = document.createElement("thead");
    const headRow = document.createElement("tr");
    (block.header ?? []).forEach((cell, index) => {
      const th = document.createElement("th");
      th.scope = "col";
      const align = block.align?.[index] || "left";
      th.className = `align-${align}`;
      appendInlines(th, tokenizeInline(cell), options);
      headRow.appendChild(th);
    });
    thead.appendChild(headRow);
    const tbody = document.createElement("tbody");
    for (const row of block.rows ?? []) {
      const tr = document.createElement("tr");
      row.forEach((cell, index) => {
        const td = document.createElement("td");
        const align = block.align?.[index] || "left";
        td.className = `align-${align}`;
        appendInlines(td, tokenizeInline(cell), options);
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    }
    table.append(thead, tbody);
    return table;
  }

  const text = block.text ?? "";
  const p = document.createElement("p");
  appendInlines(p, tokenizeInline(text), options);
  return p;
}

/**
 * Frontmatter is recognized only when the file starts with a `---` line,
 * so a later horizontal rule is left alone.
 * @param {string} content
 * @returns {{meta: Record<string, string>, body: string}}
 */
export function stripFrontmatter(content) {
  const lines = content.split(/\r?\n/);
  if (!lines[0] || !/^---\s*$/.test(lines[0].trim())) {
    return { meta: {}, body: content };
  }
  const end = lines.findIndex((line, index) => index > 0 && /^---\s*$/.test(line.trim()));
  if (end === -1) return { meta: {}, body: content };
  /** @type {Record<string, string>} */
  const meta = {};
  for (const line of lines.slice(1, end)) {
    const match = /^([^:]+):\s*(.*)$/.exec(line);
    if (!match?.[1]) continue;
    meta[plain(match[1].trim())] = plain((match[2] ?? "").trim());
  }
  return { meta, body: lines.slice(end + 1).join("\n") };
}

/**
 * Render markdown into a `.markdown-body` element.
 * @param {string} source
 * @param {MarkdownOptions} [options]
 * @returns {HTMLElement}
 */
export function renderMarkdown(source, options = {}) {
  const { body } = stripFrontmatter(source);
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  const root = document.createElement("div");
  root.className = "markdown-body";
  appendBlocks(root, parseBlockLines(lines, 0, lines.length, 0).blocks, options);
  return root;
}
