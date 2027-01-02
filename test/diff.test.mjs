// The line diff of the Changes view (src/diff.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffLines, diffHunks } from '../src/diff.js';

const apply = (d) => d.filter((l) => l.op !== '-').map((l) => l.text);
const original = (d) => d.filter((l) => l.op !== '+').map((l) => l.text);

test('a diff gives back both sides, and changes no more than it has to', () => {
  const a = ['a', 'b', 'c', 'd', 'e'];
  const b = ['a', 'x', 'c', 'd', 'e', 'f'];
  const d = diffLines(a, b);
  assert.deepEqual(original(d), a);
  assert.deepEqual(apply(d), b);
  assert.equal(d.filter((l) => l.op !== ' ').length, 3, 'b out, x in, f in');
});

test('two changes far apart in a long class are found without a table of every pair of its lines', () => {
  const a = Array.from({ length: 10000 }, (_, i) => `line ${i % 3000}`);
  const b = [...a];
  b[1] = 'declared';
  b.splice(9990, 1, 'bound', 'and more');
  const Real = globalThis.Uint32Array;
  let cells = 0;
  globalThis.Uint32Array = class extends Real { constructor(n) { super(n); cells += n; } };
  let d;
  try { d = diffLines(a, b); } finally { globalThis.Uint32Array = Real; }
  assert.deepEqual(original(d), a);
  assert.deepEqual(apply(d), b);
  assert.equal(d.filter((l) => l.op !== ' ').length, 5);
  assert.ok(cells < 1e6, `${cells} cells`);
});

test('few changes and many: both sides come back, by the fewest lines changed, what goes out first', () => {
  // the length of the longest common subsequence, the plain way
  const common = (a, b) => {
    let row = new Array(b.length + 1).fill(0);
    for (const t of a) { const next = [0]; b.forEach((u, j) => next.push(t === u ? row[j] + 1 : Math.max(row[j + 1], next[j]))); row = next; }
    return row[b.length];
  };
  let seed = 7;
  const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  for (let run = 0; run < 2000; run++) {
    const letters = 1 + rnd(8);
    const a = Array.from({ length: rnd(16) }, () => `l${rnd(letters)}`);
    const b = rnd(2) ? [...a] : Array.from({ length: rnd(16) }, () => `l${rnd(letters)}`);
    for (let n = rnd(4); n > 0; n--) b.splice(rnd(b.length + 1), rnd(3), `n${rnd(3)}`);
    const d = diffLines(a, b);
    const what = JSON.stringify([a, b, d]);
    assert.deepEqual(original(d), a, what);
    assert.deepEqual(apply(d), b, what);
    assert.equal(d.filter((l) => l.op === ' ').length, common(a, b), what);
    assert.ok(!d.some((l, i) => l.op === '-' && i && d[i - 1].op === '+'), what);
  }
});

test('equal sides have no change, empty sides are all one kind', () => {
  assert.ok(diffLines(['a', 'b'], ['a', 'b']).every((l) => l.op === ' '));
  assert.deepEqual(diffLines([], ['a']).map((l) => l.op), ['+']);
  assert.deepEqual(diffLines(['a'], []).map((l) => l.op), ['-']);
});

test('hunks keep the context around a change, count what they leave out, number both sides', () => {
  const a = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`);
  const b = [...a];
  b[9] = 'changed';
  const h = diffHunks(a, b, 2);
  assert.equal(h.added, 1);
  assert.equal(h.removed, 1);
  assert.deepEqual(h.lines.map((l) => l.op), ['…', ' ', ' ', '-', '+', ' ', ' ', '…']);
  assert.equal(h.lines[0].count, 7);
  assert.equal(h.lines.at(-1).count, 8);
  assert.equal(h.lines[3].a, 10);
  assert.equal(h.lines[4].b, 10);
  assert.deepEqual(diffHunks(a, a).lines, [{ op: '…', count: 20 }]);
});
