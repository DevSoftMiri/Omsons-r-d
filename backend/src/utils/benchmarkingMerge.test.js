import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeBenchmarkingTable } from './benchmarkingMerge.js';

const table = (first, second) => ({
  name: 'Benchmarking',
  columns: [{ id: 'a' }, { id: 'b' }],
  rows: [{ id: 'row-1', cells: { a: first, b: second } }]
});

test('merges concurrent edits to different cells', () => {
  const base = table('old-a', 'old-b');
  const current = table('new-a', 'old-b');
  const incoming = table('old-a', 'new-b');

  assert.deepEqual(
    mergeBenchmarkingTable(current, base, incoming).rows[0].cells,
    { a: 'new-a', b: 'new-b' }
  );
});

test('rejects concurrent edits to the same cell', () => {
  const base = table('old-a', 'old-b');
  const current = table('first-edit', 'old-b');
  const incoming = table('second-edit', 'old-b');

  assert.throws(
    () => mergeBenchmarkingTable(current, base, incoming),
    (error) => error.statusCode === 409 && error.message.includes('row row-1.a')
  );
});
