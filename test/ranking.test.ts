import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rankBabies, type Baby } from '../src/shared/ranking';
import type { ColdLevel, VillageForecast } from '../src/shared/forecast';

const forDate = '2026-12-21';
const dob = (ageDays: number) => new Date(Date.parse(forDate) - ageDays * 86_400_000).toISOString().slice(0, 10);
const baby = (id: string, ageDays: number, weightKg: number, villageId = 'V1'): Baby =>
  ({ id, mother: id, dob: dob(ageDays), weightKg, villageId, ashaId: 'A' });
const fc = (level: ColdLevel): Record<string, VillageForecast> => ({ V1: { minC: 5, level }, V2: { minC: 5, level } });

test('a 5-day-old 2.1 kg baby ranks above a 19-day-old 2.3 kg baby (the bug the demo showed)', () => {
  const r = rankBabies([baby('older', 19, 2.3), baby('pooja', 5, 2.1)], fc('COLD'), forDate);
  assert.deepEqual(r.map((x) => x.baby.id), ['pooja', 'older']);
});

test('property: a younger baby of the same or lower weight never ranks below an older one', () => {
  const levels: ColdLevel[] = ['SEVERE', 'COLD', 'COOL', 'NORMAL', 'UNKNOWN'];
  const weights = [1.8, 2.1, 2.4, 2.6, 3.2];
  for (const level of levels) for (const a1 of [1, 3, 5, 7, 10, 13, 14, 20, 28, 35, 42]) for (const a2 of [1, 3, 5, 7, 10, 13, 14, 20, 28, 35, 42])
    for (const w1 of weights) for (const w2 of weights) {
      if (!(a1 < a2 && w1 <= w2)) continue;
      const r = rankBabies([baby('old', a2, w2), baby('young', a1, w1)], fc(level), forDate);
      const yi = r.findIndex((x) => x.baby.id === 'young');
      const oi = r.findIndex((x) => x.baby.id === 'old');
      assert.ok(yi < oi, `young ${a1}d/${w1}kg should beat old ${a2}d/${w2}kg at ${level}`);
    }
});

test('a colder village and a cold last reading both raise a baby', () => {
  const r = rankBabies([baby('warmVillage', 20, 2.8, 'V1'), baby('coldVillage', 20, 2.8, 'V2')],
    { V1: { minC: 14, level: 'COOL' }, V2: { minC: 3, level: 'SEVERE' } }, forDate);
  assert.equal(r[0].baby.id, 'coldVillage');
  const r2 = rankBabies([baby('a', 20, 2.8), baby('b', 20, 2.8)], fc('COLD'), forDate, { b: 35.9 });
  assert.equal(r2[0].baby.id, 'b');
  assert.ok(r2[0].reasons.includes('WAS_COLD'));
});

test('babies past 42 days are left out unless low birth weight (then up to 60)', () => {
  const r = rankBabies([baby('big', 50, 3.0), baby('small', 50, 2.2), baby('tooOld', 70, 2.2)], fc('COLD'), forDate);
  assert.deepEqual(r.map((x) => x.baby.id), ['small']);
});
