/**
 * Line diff. Myers O(ND) finds a shortest edit script; the renderer turns it
 * into rows (red strikeout removals, green additions). Both sides are plain
 * text and are inserted with textContent.
 */

/**
 * @typedef {Object} DiffOp
 * @property {"eq"|"del"|"add"} type
 * @property {string} text
 */

/**
 * @typedef {Object} DiffRow
 * @property {"ctx"|"add"|"del"|"skip"} kind
 * @property {string} text
 * @property {number|null} oldNo
 * @property {number|null} newNo
 * @property {number} [skip] Unchanged lines collapsed between hunks.
 */

/**
 * @typedef {Object} LineDiff
 * @property {DiffRow[]} rows
 * @property {number} added
 * @property {number} removed
 * @property {boolean} beforeMissingNewline
 * @property {boolean} afterMissingNewline
 */

/**
 * @typedef {Object} Split
 * @property {string[]} lines
 * @property {boolean} missingFinalNewline
 */

/**
 * @param {string} text
 * @returns {Split}
 */
function splitLines(text) {
  const norm = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (norm.length === 0) return { lines: [], missingFinalNewline: false };
  const missingFinalNewline = !norm.endsWith("\n");
  const lines = norm.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return { lines, missingFinalNewline };
}

/**
 * Myers diff. trace[d] is the V snapshot from the start of edit-distance d
 * (the end state of d-1). Backtracking starts from (N, M) and walks to zero.
 * @param {string[]} a
 * @param {string[]} b
 * @returns {DiffOp[]}
 */
function myers(a, b) {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  /** @type {Map<number, number>} */
  const v = new Map();
  v.set(1, 0);
  /** @type {Map<number, number>[]} */
  const trace = [];

  for (let d = 0; d <= max; d += 1) {
    trace.push(new Map(v));
    for (let k = -d; k <= d; k += 2) {
      const down = k === -d || (k !== d && (v.get(k - 1) ?? 0) < (v.get(k + 1) ?? 0));
      let x = down ? (v.get(k + 1) ?? 0) : (v.get(k - 1) ?? 0) + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x += 1;
        y += 1;
      }
      v.set(k, x);
      if (x >= n && y >= m) return backtrack(trace, a, b, d);
    }
  }
  return [
    ...a.map((text) => ({ type: /** @type {const} */ ("del"), text })),
    ...b.map((text) => ({ type: /** @type {const} */ ("add"), text })),
  ];
}

/**
 * @param {Map<number, number>[]} trace
 * @param {string[]} a
 * @param {string[]} b
 * @param {number} lastD
 * @returns {DiffOp[]}
 */
function backtrack(trace, a, b, lastD) {
  /** @type {DiffOp[]} */
  const ops = [];
  let x = a.length;
  let y = b.length;
  for (let d = lastD; d >= 0; d -= 1) {
    const snapshot = trace[d];
    if (!snapshot) break;
    const k = x - y;
    const down = k === -d || (k !== d && (snapshot.get(k - 1) ?? 0) < (snapshot.get(k + 1) ?? 0));
    const prevK = down ? k + 1 : k - 1;
    const prevX = snapshot.get(prevK) ?? 0;
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      x -= 1;
      y -= 1;
      const text = a[x];
      if (text !== undefined) ops.push({ type: "eq", text });
    }
    if (d === 0) break;
    if (x === prevX) {
      y -= 1;
      const text = b[y];
      if (text !== undefined) ops.push({ type: "add", text });
    } else {
      x -= 1;
      const text = a[x];
      if (text !== undefined) ops.push({ type: "del", text });
    }
  }
  ops.reverse();
  return ops;
}

/**
 * @param {string} before
 * @param {string} after
 * @returns {{ops: DiffOp[], before: Split, after: Split}}
 */
export function diffOps(before, after) {
  const left = splitLines(before);
  const right = splitLines(after);
  return { ops: myers(left.lines, right.lines), before: left, after: right };
}

/**
 * Collapse long equal runs to a skip row. `context` equal lines stay around each change.
 * @param {DiffOp[]} ops
 * @param {number} [context]
 * @returns {DiffRow[]}
 */
export function buildDiffRows(ops, context = 3) {
  const changed = ops.map((op) => op.type !== "eq");
  const keep = changed.map((flag, index) => {
    if (flag) return true;
    for (let j = Math.max(0, index - context); j <= Math.min(ops.length - 1, index + context); j += 1) {
      if (changed[j]) return true;
    }
    return false;
  });

  /** @type {DiffRow[]} */
  const rows = [];
  let oldNo = 1;
  let newNo = 1;
  let index = 0;
  while (index < ops.length) {
    if (!keep[index]) {
      let skip = 0;
      while (index < ops.length && !keep[index]) {
        skip += 1;
        oldNo += 1;
        newNo += 1;
        index += 1;
      }
      rows.push({ kind: "skip", text: "", oldNo: null, newNo: null, skip });
      continue;
    }
    const op = ops[index];
    if (!op) break;
    if (op.type === "eq") {
      rows.push({ kind: "ctx", text: op.text, oldNo, newNo });
      oldNo += 1;
      newNo += 1;
    } else if (op.type === "del") {
      rows.push({ kind: "del", text: op.text, oldNo, newNo: null });
      oldNo += 1;
    } else {
      rows.push({ kind: "add", text: op.text, oldNo: null, newNo });
      newNo += 1;
    }
    index += 1;
  }
  return rows;
}

/**
 * @param {string} before
 * @param {string} after
 * @param {number} [context]
 * @returns {LineDiff}
 */
export function diffLines(before, after, context = 3) {
  const { ops, before: left, after: right } = diffOps(before, after);
  let added = 0;
  let removed = 0;
  for (const op of ops) {
    if (op.type === "add") added += 1;
    else if (op.type === "del") removed += 1;
  }
  return {
    rows: buildDiffRows(ops, context),
    added,
    removed,
    beforeMissingNewline: left.missingFinalNewline && left.lines.length > 0,
    afterMissingNewline: right.missingFinalNewline && right.lines.length > 0,
  };
}
