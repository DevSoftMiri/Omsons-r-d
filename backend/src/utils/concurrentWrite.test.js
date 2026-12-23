import assert from 'node:assert/strict';
import test from 'node:test';
import { withConcurrentWriteRetry } from './concurrentWrite.js';

function versionError() {
  const error = new Error('No matching document found for id "x" version 34');
  error.name = 'VersionError';
  return error;
}

test('returns the result without retrying when the save succeeds', async () => {
  let calls = 0;
  const result = await withConcurrentWriteRetry(async () => {
    calls += 1;
    return 'saved';
  }, 'conflict');
  assert.equal(result, 'saved');
  assert.equal(calls, 1);
});

test('replays the change after a concurrent save bumped the version', async () => {
  let calls = 0;
  const result = await withConcurrentWriteRetry(async () => {
    calls += 1;
    if (calls < 3) throw versionError();
    return 'saved';
  }, 'conflict');
  assert.equal(result, 'saved');
  assert.equal(calls, 3);
});

test('retries a duplicate-key race on the upsert', async () => {
  let calls = 0;
  const result = await withConcurrentWriteRetry(async () => {
    calls += 1;
    if (calls === 1) {
      const error = new Error('E11000 duplicate key error');
      error.code = 11000;
      throw error;
    }
    return 'saved';
  }, 'conflict');
  assert.equal(result, 'saved');
  assert.equal(calls, 2);
});

test('gives a 409 with a readable message once the attempts run out', async () => {
  let calls = 0;
  await assert.rejects(
    withConcurrentWriteRetry(async () => {
      calls += 1;
      throw versionError();
    }, 'Reload the sheet and try again.'),
    (error) => error.statusCode === 409 && error.message === 'Reload the sheet and try again.'
  );
  assert.equal(calls, 4);
});

test('never retries an unrelated failure', async () => {
  let calls = 0;
  await assert.rejects(
    withConcurrentWriteRetry(async () => {
      calls += 1;
      const error = new Error('Benchmarking table not found');
      error.statusCode = 404;
      throw error;
    }, 'conflict'),
    (error) => error.statusCode === 404
  );
  assert.equal(calls, 1);
});
