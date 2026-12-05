import assert from 'node:assert/strict';
import test from 'node:test';
import { isOptionalPhoneValid } from '../src/math.js';

test('an empty optional phone number leaves a named contact reviewable', () => {
  const name = 'Ali';
  for (const phone of ['', '   ', '0300 1234567', '۰۳۰۰ ۱۲۳۴۵۶۷']) {
    assert.strictEqual(!name.trim() || !isOptionalPhoneValid(phone), false);
  }
  for (const phone of ['0300', '---', 'abc']) {
    assert.strictEqual(!name.trim() || !isOptionalPhoneValid(phone), true);
  }
  assert.strictEqual(!''.trim() || !isOptionalPhoneValid(''), true);
});
