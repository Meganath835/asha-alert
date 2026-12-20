import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashPin, normalizePhone } from '../src/shared/auth';

test('phone numbers match however they are typed', () => {
  assert.equal(normalizePhone('+91 90000 00001'), '9000000001');
  assert.equal(normalizePhone('090000-00001'), '9000000001');
  assert.equal(normalizePhone('9000000001'), '9000000001');
});

test('PINs are stored as salted hashes, never as the PIN', () => {
  const a = hashPin('1111');
  const b = hashPin('1111');
  assert.notEqual(a.hash, b.hash, 'different salts give different hashes');
  assert.equal(hashPin('1111', a.salt).hash, a.hash, 'same salt and PIN give the same hash');
  assert.notEqual(hashPin('1112', a.salt).hash, a.hash);
  assert.ok(!a.hash.includes('1111'));
});
