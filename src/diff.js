// A line diff: what the export changes in a class that was opened - the
// longest common subsequence of the lines, then hunks with a few lines of
// context around each change. Only the lines between the common head and
// tail take part.

// [{ op: ' ' | '-' | '+', text }] for every line of both
export function diffLines(a, b) {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const x = a.slice(head, a.length - tail);
  const y = b.slice(head, b.length - tail);
  const out = a.slice(0, head).map((text) => ({ op: ' ', text }));
  let i = 0;
  let j = 0;
  // what goes out before what comes in, as diffs read
  const upTo = (toI, toJ) => {
    while (i < toI) out.push({ op: '-', text: x[i++] });
    while (j < toJ) out.push({ op: '+', text: y[j++] });
  };
  for (const [ci, cj] of commonByEdits(x, y) || commonByTable(x, y)) {
    upTo(ci, cj);
    out.push({ op: ' ', text: x[i] });
    i++;
    j++;
  }
  upTo(x.length, y.length);
  for (const text of a.slice(a.length - tail)) out.push({ op: ' ', text });
  return out;
}

// The lines both sides have, as pairs of indexes: by the table of all pairs,
// lcs[i][j] the length of the common subsequence of x[i..] and y[j..]
function commonByTable(x, y) {
  const lcs = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1));
  for (let i = x.length - 1; i >= 0; i--) {
    for (let j = y.length - 1; j >= 0; j--) {
      lcs[i][j] = x[i] === y[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const pairs = [];
  let i = 0;
  let j = 0;
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) pairs.push([i++, j++]);
    else if (lcs[i + 1][j] >= lcs[i][j + 1]) i++;
    else j++;
  }
  return pairs;
}

// The same by the number of edits (Myers): a few changes far apart in a long
// class cost next to nothing, where the table has every pair of the lines
// between them. `reach` holds, for every diagonal k = i - j, how far i gets
// with d edits; the reach of every d is kept to walk back. Null once the
// edits are so many that the table is the smaller of the two
function commonByEdits(x, y) {
  const most = Math.ceil(Math.sqrt(x.length * y.length) / 2);
  const reach = new Int32Array(2 * most + 3);
  const mid = most + 1;
  const rounds = [];
  const down = (at, k, d) => k === -d || (k !== d && at(k - 1) < at(k + 1));
  for (let d = 0; d <= most; d++) {
    rounds.push(reach.slice(mid - d - 1, mid + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let i = down((n) => reach[mid + n], k, d) ? reach[mid + k + 1] : reach[mid + k - 1] + 1;
      while (i < x.length && i - k < y.length && x[i] === y[i - k]) i++;
      reach[mid + k] = i;
      if (i >= x.length && i - k >= y.length) return walkBack(d);
    }
  }
  return null;

  function walkBack(last) {
    const pairs = [];
    let i = x.length;
    let j = y.length;
    for (let d = last; d >= 0; d--) {
      const at = (n) => rounds[d][n + d + 1];
      const k = i - j;
      const fromK = down(at, k, d) ? k + 1 : k - 1;
      const fromI = d ? at(fromK) : 0;
      const fromJ = d ? fromI - fromK : 0;
      while (i > fromI && j > fromJ) pairs.push([--i, --j]);
      i = fromI;
      j = fromJ;
    }
    return pairs.reverse();
  }
}

// the diff in hunks: changed lines with `context` lines around them, the
// unchanged runs between as { op: '…', count } - and the line numbers of
// both sides on every line
export function diffHunks(a, b, context = 3) {
  const lines = diffLines(a, b);
  let na = 0;
  let nb = 0;
  for (const l of lines) {
    if (l.op !== '+') l.a = ++na;
    if (l.op !== '-') l.b = ++nb;
  }
  const keep = lines.map(() => false);
  lines.forEach((l, k) => {
    if (l.op === ' ') return;
    for (let m = Math.max(0, k - context); m <= Math.min(lines.length - 1, k + context); m++) keep[m] = true;
  });
  const out = [];
  let skipped = 0;
  lines.forEach((l, k) => {
    if (keep[k]) {
      if (skipped) { out.push({ op: '…', count: skipped }); skipped = 0; }
      out.push(l);
    } else skipped++;
  });
  if (skipped) out.push({ op: '…', count: skipped });
  return {
    lines: out,
    added: lines.filter((l) => l.op === '+').length,
    removed: lines.filter((l) => l.op === '-').length,
  };
}
