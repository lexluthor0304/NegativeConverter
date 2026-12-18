import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadProfile, PROFILES, LUT_SIZE } from './EnhancedProfiles.js';

const fetchOriginal = globalThis.fetch;
const requests = [];
let response = 'short';
globalThis.fetch = async url => {
  requests.push(url);
  if (response === 'short') return new Response(new Uint8Array(12));
  if (response === 'offline') throw new Error('offline');
  return new Response(await readFile(new URL(url)));
};
try {
  assert.equal(await loadProfile('none'), null);
  await assert.rejects(loadProfile('unknown'), /Unknown profile/);
  assert.equal(requests.length, 0);
  const bad = await Promise.allSettled([loadProfile('frontier'), loadProfile('frontier')]);
  assert.equal(requests.length, 1, 'concurrent users share a download');
  for (const result of bad) {
    assert.equal(result.status, 'rejected');
    assert.match(result.reason.message, /size/i);
  }
  response = 'offline';
  await assert.rejects(loadProfile('frontier'), /offline/);
  response = 'ok';
  for (const name of PROFILES.filter(name => name !== 'none')) {
    const [first, second] = await Promise.all([loadProfile(name), loadProfile(name)]);
    assert.equal(first, second);
    assert.equal(first, await loadProfile(name));
    assert.equal(first.name, name);
    assert.equal(first.data.length, 3 * LUT_SIZE ** 3);
    assert.ok(first.bakedData.length > 0 && first.bakedData.every(Number.isFinite));
  }
  assert.equal(requests.length, 2 + PROFILES.length - 1);
} finally {
  globalThis.fetch = fetchOriginal;
}
console.log('Scanner profiles verified with the shipping tables, shared requests and retry after failure');
