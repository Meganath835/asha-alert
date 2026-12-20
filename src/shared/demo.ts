/**
 * Demo control page (/demo?k=...), for recording the video and live judging.
 *
 * Off unless the SSM SecureString /asha/demo exists (created by
 * `npm run setup-demo`, removed by `npm run setup-demo -- off`). Anyone with
 * the demo key can sign in as anyone, so turn it off after the demo.
 *
 * It shows a QR code per person (scan with the phone camera instead of
 * copying links) and three buttons: send tonight's list, run the noon check,
 * and reset alerts for another take.
 */
import { timingSafeEqual } from 'crypto';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { SFNClient, StopExecutionCommand } from '@aws-sdk/client-sfn';
import { DeleteCommand, QueryCommand, ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import * as QRCode from 'qrcode';
import { db, Person, T } from './db';
import { local } from './i18n';
import { Alert } from './alerts';
import { allPeople } from './checkin';
import { latestPlan } from './escalation';

export const DEMO_PARAM = '/asha/demo';
const ssm = new SSMClient({});
const lambda = new LambdaClient({});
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

const ORDER: Record<string, number> = { ASHA: 0, NURSE: 1, PHC: 2 };

/** Everyone, with their personal link and a QR code of it. */
export async function demoState(base: string) {
  const people = (await allPeople())
    .filter((p) => p.linkToken)
    .sort((a, b) => (ORDER[a.role] - ORDER[b.role]) || a.id.localeCompare(b.id));
  const cards = await Promise.all(people.map(async (p: Person) => {
    const link = `${base}/?t=${p.linkToken}`;
    return {
      id: p.id, role: p.role, name: local(p, 'name', 'en'), nameLocal: local(p, 'name', p.lang ?? 'hi'),
      lang: p.lang ?? 'hi', pushOn: Boolean(p.pushSubs?.length), link,
      qr: await QRCode.toString(link, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#1f1b16', light: '#fdfbf7' } }),
    };
  }));
  const open = await openAlerts();
  const plans = await Promise.all(people.filter((p) => p.role === 'ASHA').map((p) => latestPlan(p.id)));
  return {
    people: cards,
    openAlerts: open.length,
    listDate: plans.filter(Boolean).map((p) => p!.date).sort().pop() ?? null,
    checked: plans.reduce((n, p) => n + Object.keys(p?.readings ?? {}).length, 0),
  };
}

async function invoke(fn: string | undefined, payload: unknown) {
  if (!fn) throw new Error('Function not configured');
  const res = await lambda.send(new InvokeCommand({ FunctionName: fn, Payload: Buffer.from(JSON.stringify(payload)) }));
  const body = Buffer.from(res.Payload ?? []).toString();
  if (res.FunctionError) throw new Error(body.slice(0, 300));
  return JSON.parse(body || '{}');
}

export const runEvening = () => invoke(process.env.EVENING_FUNCTION, {});
export const runCheckin = (phase: 'NUDGE' | 'ESCALATE') => invoke(process.env.CHECKIN_FUNCTION, { phase, anyDate: true });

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
