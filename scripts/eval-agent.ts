/**
 * Runs the voice agent on the 40 labelled notes in data/agent-eval.json and
 * reports what matters for safety: did it catch every danger sign?
 *
 *   npm run eval-agent                      → Claude Opus 5.5 on Bedrock (needs AWS credentials)
 *   npm run eval-agent -- --model=global.anthropic.claude-sonnet-5-5
 *   npm run eval-agent -- --only=r01,r02    → a few cases
 *
 * Metrics
 *   recall per danger sign   expected signs the agent reported (clear or unsure)
 *   missed signs             the number that must be 0
 *   lowered                  cases where the action would be less serious than expected (must be 0)
 *   baby matched             right baby, or "unknown" when the baby is not on the list
 *   extra signs              signs the note didn't contain (costs a nurse visit, not a life)
 *
 * Writes every answer to data/agent-eval-results.json.
 * Each run makes ~40-120 Bedrock calls (a few cents to a dollar, depending on the model).
 */
import { readFileSync, writeFileSync } from 'fs';
import { AgentResult, analyzeNote, effectiveSigns, ListBaby } from '../src/shared/agent';
import { Severity, severity } from '../src/shared/signs';

interface Expect { babyId: string | null; signs: string[]; tempC?: number }
interface Case { id: string; text: string; expect: Expect[]; why: string }

const data = JSON.parse(readFileSync('data/agent-eval.json', 'utf8')) as { list: ListBaby[]; cases: Case[] };
const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const model = arg('model');
const only = arg('only')?.split(',');
const cases = data.cases.filter((c) => !only || only.includes(c.id));
const RANK: Record<Severity, number> = { NORMAL: 0, WATCH: 1, URGENT: 2 };

async function main() {
  const tools = { tonightList: async () => data.list, babyHistory: async () => ({ readings: [] }) };
  const rows: unknown[] = [];
  const perSign: Record<string, { expected: number; caught: number }> = {};
  let missed = 0, lowered = 0, matched = 0, expectations = 0, extra = 0, tempOk = 0, tempExpected = 0, errors = 0;
  const misses: string[] = [];

  // A few at a time, to stay well inside Bedrock rate limits.
  for (let i = 0; i < cases.length; i += 4) {
    await Promise.all(cases.slice(i, i + 4).map(async (c) => {
      const started = Date.now();
      const r: AgentResult = await analyzeNote(c.text, tools, { model }).catch((e) => ({ findings: [], toolCalls: [], error: String(e) }));
      if (r.error) errors++;
      for (const e of c.expect) {
        expectations++;
        const f = r.findings.find((x) => x.babyId === e.babyId);
        if (f) matched++;
        const got = f ? effectiveSigns(f) : [];
        for (const s of e.signs) {
          perSign[s] ??= { expected: 0, caught: 0 };
          perSign[s].expected++;
          if (got.includes(s as never)) perSign[s].caught++;
          else { missed++; misses.push(`${c.id}: missed ${s} (${e.babyId ?? 'unknown baby'})`); }
        }
        extra += got.filter((s) => !e.signs.includes(s)).length;
        const want = severity({ tempC: e.tempC, signs: e.signs });
        const have = severity({ tempC: f?.tempC, signs: got });
        if (RANK[have] < RANK[want]) { lowered++; misses.push(`${c.id}: ${have} < ${want}`); }
        if (e.tempC !== undefined) { tempExpected++; if (f?.tempC !== undefined && Math.abs(f.tempC - e.tempC) <= 0.15) tempOk++; }
      }
      rows.push({ id: c.id, text: c.text, expect: c.expect, findings: r.findings, question: r.questionEn, error: r.error, ms: Date.now() - started });
      process.stdout.write('.');
    }));
  }

  writeFileSync('data/agent-eval-results.json', JSON.stringify({ model: model ?? 'default', at: new Date().toISOString(), rows }, null, 1));
  console.log(`\n\n${cases.length} notes, model ${model ?? process.env.AGENT_MODEL ?? 'global.anthropic.claude-opus-5-5'}\n`);
  console.log('Recall per danger sign');
  for (const [s, v] of Object.entries(perSign).sort()) console.log(`  ${s.padEnd(20)} ${v.caught}/${v.expected}`);
  const total = Object.values(perSign).reduce((a, v) => a + v.expected, 0);
  console.log(`\nDanger signs caught: ${total - missed}/${total}   missed: ${missed}`);
  console.log(`Alerts lowered:      ${lowered}`);
  console.log(`Baby matched:        ${matched}/${expectations}`);
  console.log(`Temperatures read:   ${tempOk}/${tempExpected}`);
  console.log(`Extra signs:         ${extra} (a nurse visit, not a missed baby)`);
  console.log(`Agent errors:        ${errors}`);
  if (misses.length) console.log(`\nTo fix:\n  ${misses.join('\n  ')}`);
  process.exit(missed || lowered ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
