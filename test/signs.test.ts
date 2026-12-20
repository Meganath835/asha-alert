import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describe as say, isSafeReading, severity } from '../src/shared/signs';

test('IMNCI thresholds: below 35.5 and fever are urgent, 35.5-36.4 is watch', () => {
  assert.equal(severity({ tempC: 35.4 }), 'URGENT');
  assert.equal(severity({ tempC: 35.5 }), 'WATCH');
  assert.equal(severity({ tempC: 36.4 }), 'WATCH');
  assert.equal(severity({ tempC: 36.5 }), 'NORMAL');
  assert.equal(severity({ tempC: 37.5 }), 'NORMAL');
  assert.equal(severity({ tempC: 37.6 }), 'URGENT');
});

test('taps: very cold is urgent, cold to touch is watch, warm is normal', () => {
  assert.equal(severity({ observation: 'VERY_COLD' }), 'URGENT');
  assert.equal(severity({ observation: 'COLD_TOUCH' }), 'WATCH');
  assert.equal(severity({ observation: 'WARM' }), 'NORMAL');
});

test('any danger sign other than cold-to-touch is urgent, even with a normal temperature', () => {
  for (const s of ['NOT_FEEDING', 'LETHARGY', 'FAST_BREATHING', 'CHEST_INDRAWING', 'CONVULSIONS', 'HOT_TO_TOUCH', 'YELLOW_PALMS_SOLES', 'UMBILICUS_INFECTED'])
    assert.equal(severity({ tempC: 36.8, signs: [s] }), 'URGENT', s);
  assert.equal(severity({ signs: ['COLD_TO_TOUCH'] }), 'WATCH');
});

test('the most serious input wins: a warm tap cannot hide a danger sign', () => {
  assert.equal(severity({ observation: 'WARM', signs: ['NOT_FEEDING'] }), 'URGENT');
  assert.equal(severity({ observation: 'WARM', tempC: 35.0 }), 'URGENT');
});

test('only a safe temperature with no danger signs counts as safe', () => {
  assert.ok(isSafeReading(36.6));
  assert.ok(!isSafeReading(36.6, ['NOT_FEEDING']));
  assert.ok(!isSafeReading(36.4));
  assert.ok(!isSafeReading(38.0));
  assert.ok(!isSafeReading(undefined));
});

test('describe lists what was reported', () => {
  assert.equal(say('en', { tempC: 35.2, signs: ['NOT_FEEDING'] }), '35.2°C, not feeding well');
  assert.equal(say('hi', { observation: 'VERY_COLD' }), 'बहुत ठंडा');
});
