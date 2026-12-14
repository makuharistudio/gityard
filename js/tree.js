/**
 * One directory level from a flat git tree.
 * @typedef {import("./types.js").TreeEntry} TreeEntry
 */

/**
 * @typedef {Object} DirRow
 * @property {string} name
 * @property {string} path
 * @property {string} date
 * @property {string} subject
 * @property {string} commit
 * @property {string} author
 */

/**
 * @typedef {Object} DirListing
 * @property {DirRow[]} dirs
 * @property {TreeEntry[]} files
 */

/**
 * Folders sort first, then files.
 * @param {TreeEntry[]} entries
 * @param {string} dir
 * @returns {DirListing}
 */
export function listDirectory(entries, dir) {
  const prefix = dir ? `${dir}/` : "";
  /** @type {Map<string, DirRow>} */
  const dirs = new Map();
  /** @type {TreeEntry[]} */
  const files = [];

  for (const entry of entries) {
    if (prefix && !entry.path.startsWith(prefix)) continue;
    const rest = prefix ? entry.path.slice(prefix.length) : entry.path;
    if (!rest) continue;
    const slash = rest.indexOf("/");
    if (slash === -1) {
      files.push(entry);
      continue;
    }
    const name = rest.slice(0, slash);
    const path = prefix + name;
    const prev = dirs.get(name);
    if (!prev || (entry.date && entry.date > prev.date)) {
      dirs.set(name, {
        name,
        path,
        date: entry.date,
        subject: entry.subject,
        commit: entry.commit,
        author: entry.author,
      });
    }
  }

  /** @type {Intl.CollatorOptions} */
  const collator = { sensitivity: "base" };
  const dirRows = [...dirs.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, collator));
  files.sort((a, b) => a.path.localeCompare(b.path, undefined, collator));
  return { dirs: dirRows, files };
}

/** @type {number} */
export const PAGE_SIZE = 200;

/**
 * @template T
 * @typedef {Object} PageSlice
 * @property {T[]} items
 * @property {number} page
 * @property {number} pages
 * @property {number} total
 */

/**
 * @template T
 * @param {T[]} items
 * @param {number} page
 * @param {number} [size]
 * @returns {PageSlice<T>}
 */
export function paginate(items, page, size = PAGE_SIZE) {
  const total = items.length;
  const pages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(Math.max(1, page || 1), pages);
  const start = (current - 1) * size;
  return { items: items.slice(start, start + size), page: current, pages, total };
}
