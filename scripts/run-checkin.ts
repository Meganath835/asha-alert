/**
 * Runs the visit-deadline check now instead of waiting for 12:00 / 13:00 IST.
 *   npm run checkin              → NUDGE: tell ASHAs which top babies have no report
 *   npm run checkin -- escalate  → ESCALATE: still silent → alert starts at the nurse
 */
import { readFileSync } from 'fs';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';

async function main() {
  const fn = JSON.parse(readFileSync('cdk-outputs.json', 'utf8')).AshaAlert.CheckinFunction;
  const phase = process.argv.includes('escalate') ? 'ESCALATE' : 'NUDGE';
  const res = await new LambdaClient({}).send(new InvokeCommand({
    FunctionName: fn,
    Payload: Buffer.from(JSON.stringify({ phase, anyDate: true })),
  }));
  const body = Buffer.from(res.Payload ?? []).toString();
  if (res.FunctionError) throw new Error(body);
  console.log(JSON.stringify(JSON.parse(body), null, 2));
}

main().catch((e) => { console.error(e.message ?? e); process.exit(1); });
