/**
 * Runs the scheduled jobs on demand. The 6 PM list and the noon check run by
 * themselves every day; the nurse's board can also start them now (resend the
 * list, check who hasn't reported), which is also how the demo is driven.
 */
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';

const lambda = new LambdaClient({});

async function invoke(fn: string | undefined, payload: unknown) {
  if (!fn) throw new Error('Function not configured');
  const res = await lambda.send(new InvokeCommand({ FunctionName: fn, Payload: Buffer.from(JSON.stringify(payload)) }));
  const body = Buffer.from(res.Payload ?? []).toString();
  if (res.FunctionError) throw new Error(body.slice(0, 300));
  return JSON.parse(body || '{}');
}

export const runEvening = () => invoke(process.env.EVENING_FUNCTION, {});
export const runCheckin = (phase: 'NUDGE' | 'ESCALATE') => invoke(process.env.CHECKIN_FUNCTION, { phase, anyDate: true });
