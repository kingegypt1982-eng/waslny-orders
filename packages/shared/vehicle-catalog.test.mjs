import assert from 'node:assert/strict';
import { test } from 'node:test';
import { catalogDrift } from './generate-vehicle-catalog.mjs';

test('generated API, admin and mobile catalogs match the shared JSON source', () => {
  assert.deepEqual(catalogDrift(), []);
});
