/**
 * Visit-deadline check: babies nobody reported on. Two EventBridge schedules
 * call this with { phase: 'NUDGE' } and { phase: 'ESCALATE' }; `npm run checkin`
 * calls it for the demo with anyDate: true.
 */
import { runCheckin } from './shared/checkin';

export async function handler(event: { phase?: string; anyDate?: boolean }) {
  const phase = event?.phase === 'ESCALATE' ? 'ESCALATE' : 'NUDGE';
  const out = await runCheckin(phase, Boolean(event?.anyDate));
  console.log(JSON.stringify(out));
  return out;
}
