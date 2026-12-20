/**
 * Demo reset (/demo?k=...): clears alerts and checks between takes.
 *
 * Off unless the SSM SecureString /asha/demo exists (created by
 * `npm run setup-demo`, removed by `npm run setup-demo -- off`). It shows no
 * people, links or codes: everyone signs in with their mobile number and PIN.
 */
import { timingSafeEqual } from 'crypto';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { SFNClient, StopExecutionCommand } from '@aws-sdk/client-sfn';
import { DeleteCommand, QueryCommand, ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { db, T } from './db';
import { Alert } from './alerts';
import { allPeople } from './checkin';
import { latestPlan } from './escalation';

export const DEMO_PARAM = '/asha/demo';
const ssm = new SSMClient({});
const sfn = new SFNClient({});

// Re-read at most once a minute, so `setup-demo -- off` takes effect quickly.
let cached: { key?: string; at: number } = { at: 0 };
async function demoKey(): Promise<string | undefined> {
  if (Date.now() - cached.at < 60_000) return cached.key;
  try {
    const r = await ssm.send(new GetParameterCommand({ Name: process.env.DEMO_PARAM ?? DEMO_PARAM, WithDecryption: true }));
    cached = { key: r.Parameter?.Value, at: Date.now() };
  } catch {
    cached = { key: undefined, at: Date.now() };
  }
  return cached.key;
}

export async function demoAllowed(given?: string): Promise<boolean> {
  const key = await demoKey();
  if (!key || !given) return false;
  const a = Buffer.from(key), b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** What the reset page shows: how much there is to clear. */
export async function demoState() {
  const ashas = (await allPeople()).filter((p) => p.role === 'ASHA');
  const plans = await Promise.all(ashas.map((p) => latestPlan(p.id)));
  return {
    openAlerts: (await openAlerts()).length,
    listDate: plans.filter(Boolean).map((p) => p!.date).sort().pop() ?? null,
    checked: plans.reduce((n, p) => n + Object.keys(p?.readings ?? {}).length, 0),
  };
}

async function openAlerts(): Promise<Alert[]> {
  const res = await db.send(new QueryCommand({
    TableName: T.alerts, IndexName: 'byStatus',
    KeyConditionExpression: '#s = :s', ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: { ':s': 'OPEN' },
  }));
  return (res.Items ?? []) as Alert[];
}

/**
 * Clean slate for another take: stop every escalation, delete all alerts and
 * today's checks, and clear what tonight's lists recorded. People, babies and
 * phone subscriptions stay, so the phones keep working.
 */
export async function resetDemo() {
  let stopped = 0, alerts = 0, readings = 0;
  for (const item of await scanAll(T.alerts)) {
    const a = item as unknown as Alert;
    if (a.status === 'OPEN' && a.executionArn) {
      try { await sfn.send(new StopExecutionCommand({ executionArn: a.executionArn, cause: 'demo reset' })); stopped++; } catch { /* already finished */ }
    }
    await db.send(new DeleteCommand({ TableName: T.alerts, Key: { id: a.id } }));
    alerts++;
  }
  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  for (const r of await scanAll(T.readings)) {
    if (String(r.ts) < since) continue;
    await db.send(new DeleteCommand({ TableName: T.readings, Key: { babyId: r.babyId, ts: r.ts } }));
    readings++;
  }
  for (const p of (await allPeople()).filter((x) => x.role === 'ASHA')) {
    const plan = await latestPlan(p.id);
    if (!plan) continue;
    await db.send(new UpdateCommand({
      TableName: T.plans, Key: { ashaId: plan.ashaId, date: plan.date },
      UpdateExpression: 'SET readings = :e REMOVE unchecked', ExpressionAttributeValues: { ':e': {} },
    }));
  }
  return { stopped, alerts, readings };
}

async function scanAll(table: string) {
  const items: Record<string, unknown>[] = [];
  let start: Record<string, unknown> | undefined;
  do {
    const res = await db.send(new ScanCommand({ TableName: table, ExclusiveStartKey: start }));
    items.push(...(res.Items ?? []));
    start = res.LastEvaluatedKey;
  } while (start);
  return items;
}
