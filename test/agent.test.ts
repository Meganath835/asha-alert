import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeNote, effectiveSigns, type AgentTools } from '../src/shared/agent';

const tools: AgentTools = {
  tonightList: async () => [
    { n: 1, babyId: 'B01', mother: 'Pooja', otherNames: ['पूजा'], village: 'Rampur', ageDays: 5, weightKg: 2.1 },
  ],
  babyHistory: async () => ({ readings: [] }),
};

/** A fake Bedrock client that replays scripted model turns. */
function fakeClient(turns: unknown[][]) {
  let i = 0;
  const seen: unknown[] = [];
  return {
    seen,
    messages: {
      create: async (req: unknown) => {
        seen.push(req);
        const content = turns[i++] ?? [];
        const hasTool = content.some((b) => (b as { type: string }).type === 'tool_use');
        return { content, stop_reason: hasTool ? 'tool_use' : 'end_turn' };
      },
    },
  } as never;
}
const use = (id: string, name: string, input: unknown) => ({ type: 'tool_use', id, name, input });

test('unsure signs are kept and acted on; unknown signs and impossible temperatures are dropped', async () => {
  const client = fakeClient([
    [use('t1', 'get_tonight_list', {})],
    [use('t2', 'record_findings', {
      baby_id: 'B01', signs: ['NOT_FEEDING', 'MADE_UP'], unsure_signs: ['CHEST_INDRAWING', 'NOT_FEEDING'],
      temperature_c: 98.6, handover_hi: 'x', handover_en: 'y',
    })],
    [{ type: 'text', text: 'done' }],
  ]);
  const r = await analyzeNote('pooja ka bachcha doodh nahi pi raha, shayad seene mein khichav', tools, { client });
  assert.equal(r.findings.length, 1);
  const f = r.findings[0];
  assert.equal(f.babyId, 'B01');
  assert.deepEqual(f.signs, ['NOT_FEEDING']);
  assert.deepEqual(f.unsureSigns, ['CHEST_INDRAWING']);
  assert.equal(f.tempC, undefined, '98.6 is not a Celsius value; the model must convert, code never guesses');
  assert.deepEqual(effectiveSigns(f).sort(), ['CHEST_INDRAWING', 'NOT_FEEDING']);
  assert.deepEqual(r.toolCalls, ['get_tonight_list', 'record_findings']);
});

test('a baby not on the list comes back as null so the ASHA is asked, never silently dropped', async () => {
  const client = fakeClient([
    [use('t1', 'record_findings', { baby_id: 'B99', signs: ['LETHARGY'], unsure_signs: [], handover_hi: '', handover_en: '' }),
     use('t2', 'ask_followup', { question_hi: 'कौन सा शिशु?', question_en: 'Which baby?' })],
    [],
  ]);
  const r = await analyzeNote('reena ka bachcha sust hai', tools, { client });
  assert.equal(r.findings[0].babyId, null);
  assert.deepEqual(r.findings[0].signs, ['LETHARGY']);
  assert.equal(r.questionEn, 'Which baby?');
});

test('a refusal or empty answer is reported as an error, not as "baby is fine"', async () => {
  const refusing = { messages: { create: async () => ({ content: [], stop_reason: 'refusal' }) } } as never;
  assert.match((await analyzeNote('x', tools, { client: refusing })).error ?? '', /refusal/);
  const silent = fakeClient([[{ type: 'text', text: 'ok' }]]);
  assert.match((await analyzeNote('x', tools, { client: silent })).error ?? '', /recorded nothing/);
});

test('requests use strict tools, high effort and no forced tool choice', async () => {
  const client = fakeClient([[]]) as unknown as { seen: Record<string, unknown>[] };
  await analyzeNote('x', tools, { client: client as never });
  const req = client.seen[0] as { tools: { strict: boolean }[]; tool_choice?: unknown; output_config: { effort: string } };
  assert.ok(req.tools.every((t) => t.strict));
  assert.equal(req.tool_choice, undefined);
  assert.equal(req.output_config.effort, 'high');
});
