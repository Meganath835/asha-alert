import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { isDangerSign, DANGER_SIGNS } from '../src/shared/signs';

const data = JSON.parse(readFileSync('data/agent-eval.json', 'utf8'));

test('the agent test set has 40 labelled notes covering every danger sign', () => {
  assert.equal(data.cases.length, 40);
  const ids = new Set(data.list.map((b: { babyId: string }) => b.babyId));
  const seen = new Set<string>();
  for (const c of data.cases) {
    assert.ok(c.expect.length >= 1, c.id);
    for (const e of c.expect) {
      assert.ok(e.babyId === null || ids.has(e.babyId), `${c.id} baby`);
      for (const s of e.signs) { assert.ok(isDangerSign(s), `${c.id} ${s}`); seen.add(s); }
    }
  }
  assert.deepEqual([...seen].sort(), [...DANGER_SIGNS].sort());
  assert.equal(new Set(data.cases.map((c: { id: string }) => c.id)).size, 40, 'ids unique');
});
