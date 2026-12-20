/**
 * An ASHA sent a temperature. Work out which baby it is for, save it,
 * give advice, and start or close an escalation.
 *
 * Which baby:
 *   "2 36.5"        → baby number 2 on her latest list
 *   "Pooja 35.2"    → the baby whose mother's name matches
 *   "36.8" (alone)  → the baby with an open alert, if exactly one;
 *                      otherwise the next baby on the list without a reading
 */
import { randomUUID } from 'crypto';
import { PutCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { DescribeExecutionCommand, SendTaskSuccessCommand, SFNClient, StartExecutionCommand } from '@aws-sdk/client-sfn';
import { db, Person, T } from './shared/db';
import { Lang } from './shared/i18n';
import { A } from './shared/i18n-alerts';
import { classify, parseReading, SAFE_FROM_C } from './shared/thermo';
import { Alert, babyLabel, closeAlert, getBaby, openAlertForBaby, waits } from './shared/alerts';
import { esc, sendMessage } from './shared/telegram';
import type { Baby } from './shared/ranking';

const sfn = new SFNClient({});

interface Plan {
  ashaId: string;
  date: string;
  babyIds: string[];
  readings?: Record<string, number>;
}

async function latestPlan(ashaId: string): Promise<Plan | undefined> {
  const res = await db.send(new QueryCommand({
    TableName: T.plans,
    KeyConditionExpression: 'ashaId = :a',
    ExpressionAttributeValues: { ':a': ashaId },
    ScanIndexForward: false,
    Limit: 1,
  }));
  return res.Items?.[0] as Plan | undefined;
}

/** Strip numbers, units and punctuation; what's left may be a mother's name. */
const nameIn = (text: string) =>
  text.replace(/[\d०-९௦-௯.,:#°\-]/g, ' ').replace(/\b[cfCF]\b/g, ' ').trim().toLowerCase();

export async function handleReading(chatId: string, text: string, asha: Person, lang: Lang) {
  const a = A[lang];
  const parsed = parseReading(text);
  if (!parsed.ok) {
    return sendMessage(chatId, parsed.reason === 'OUT_OF_RANGE' ? a.outOfRange(esc(parsed.raw ?? text)) : a.notANumber);
  }
  const { index, tempC, fahrenheit } = parsed.value;

  const plan = await latestPlan(asha.id);
  if (!plan?.babyIds?.length) return sendMessage(chatId, a.noPlan);
  const babies = (await Promise.all(plan.babyIds.map(getBaby))).filter(Boolean) as Baby[];
  const done = plan.readings ?? {};

  // ---- Which baby? ----
  let baby: Baby | undefined;
  const name = nameIn(text);
  if (index !== undefined) {
    baby = babies[index - 1];
    if (!baby) return sendMessage(chatId, a.badIndex(index, babies.length));
  } else if (name) {
    baby = babies.find((b) => [b.mother, b.motherHi, b.motherTa].some((m) => m && name.includes(m.toLowerCase())));
    if (!baby) return sendMessage(chatId, a.nameNotFound);
  } else {
    const open = (await Promise.all(babies.map((b) => openAlertForBaby(b.id)))).filter(Boolean) as Alert[];
    // Several cold babies at once: a bare number is ambiguous, so ask.
    if (open.length > 1) return sendMessage(chatId, a.whichBaby);
    if (open.length === 1) baby = babies.find((b) => b.id === open[0].babyId);
    else baby = babies.find((b) => done[b.id] === undefined);
    if (!baby) return sendMessage(chatId, a.planDone);
  }

  // ---- Save ----
  const now = new Date().toISOString();
  await db.send(new PutCommand({
    TableName: T.readings,
    Item: { babyId: baby.id, ts: now, tempC, fahrenheit, raw: text, ashaId: asha.id },
  }));
  await db.send(new UpdateCommand({
    TableName: T.plans,
    Key: { ashaId: plan.ashaId, date: plan.date },
    UpdateExpression: 'SET readings = :r',
    ExpressionAttributeValues: { ':r': { ...done, [baby.id]: tempC } },
  }));

  const label = esc(babyLabel(baby, lang));
  const conv = fahrenheit ? `${a.fConv(fahrenheit, tempC)}\n` : '';
  const status = classify(tempC);

  // ---- Baby already has an open alert ----
  const open = await openAlertForBaby(baby.id);
  if (open) {
    const safe = tempC >= SAFE_FROM_C;
    await db.send(new UpdateCommand({
      TableName: T.alerts,
      Key: { id: open.id },
      UpdateExpression: `SET lastTempC = :t, lastAt = :now${safe ? ', safeTempC = :t' : ''}`,
      ExpressionAttributeValues: { ':t': tempC, ':now': now },
    }));
    if (safe) return resolve({ ...open, safeTempC: tempC }); // "alert closed" message follows
    return sendMessage(chatId, conv + a.stillCold(label, tempC));
  }

  // ---- New hypothermia → start escalation ----
  if (status === 'HYPO') {
    const alert: Alert = {
      id: randomUUID(),
      babyId: baby.id,
      ashaId: asha.id,
      status: 'OPEN',
      level: 1,
      createdAt: now,
      firstTempC: tempC,
      lastTempC: tempC,
      lastAt: now,
      notified: [],
    };
    await db.send(new PutCommand({ TableName: T.alerts, Item: alert }));
    await sendMessage(chatId, conv + a.hypo(label, tempC, waits()[0]));
    const exec = await sfn.send(new StartExecutionCommand({
      stateMachineArn: process.env.STATE_MACHINE_ARN,
      name: `${baby.id}-${now.replace(/[^0-9]/g, '').slice(0, 14)}-${alert.id.slice(0, 8)}`,
      input: JSON.stringify({ alertId: alert.id }),
    }));
    await db.send(new UpdateCommand({
      TableName: T.alerts,
      Key: { id: alert.id },
      UpdateExpression: 'SET executionArn = :e',
      ExpressionAttributeValues: { ':e': exec.executionArn },
    }));
    return;
  }

  // ---- Not dangerous: advice + who's next ----
  const reply = status === 'NORMAL' ? a.normal(label, tempC)
    : status === 'COLD_STRESS' ? a.coldStress(label, tempC)
    : a.fever(label, tempC);
  const nowDone = { ...done, [baby.id]: tempC };
  const nextIdx = babies.findIndex((b) => nowDone[b.id] === undefined);
  const next = nextIdx >= 0 ? `\n\n${a.next(nextIdx + 1, esc(babyLabel(babies[nextIdx], lang)))}` : '';
  return sendMessage(chatId, conv + reply + next);
}

/**
 * A safe reading arrived for an open alert. Wake the waiting Step Functions
 * task; if the workflow is no longer running, close the alert directly.
 * (If the workflow is between steps, its next wait sees safeTempC and finishes itself.)
 */
async function resolve(alert: Alert) {
  if (alert.token) {
    try {
      await sfn.send(new SendTaskSuccessCommand({ taskToken: alert.token, output: JSON.stringify({ safe: true }) }));
      return;
    } catch (e) {
      console.warn('SendTaskSuccess failed, checking execution', e);
    }
  }
  if (alert.executionArn) {
    const ex = await sfn.send(new DescribeExecutionCommand({ executionArn: alert.executionArn }));
    if (ex.status === 'RUNNING') return;
  }
  await closeAlert(alert.id);
}

/** `/alerts`: open alerts this person should know about. */
export async function listOpenAlerts(chatId: string, me: Person[], lang: Lang) {
  const a = A[lang];
  const asha = me.find((p) => p.role === 'ASHA');
  const res = await db.send(new QueryCommand({
    TableName: T.alerts,
    IndexName: 'byStatus',
    KeyConditionExpression: '#s = :o',
    ExpressionAttributeNames: { '#s': 'status' },
    ExpressionAttributeValues: { ':o': 'OPEN' },
  }));
  // Nurses and health centres see all; an ASHA (only) sees her own.
  const supervisor = me.some((p) => p.role !== 'ASHA');
  const items = ((res.Items ?? []) as Alert[]).filter((x) => supervisor || x.ashaId === asha?.id);
  if (!items.length) return sendMessage(chatId, a.noOpenAlerts);

  const lines = await Promise.all(items.map(async (x) => {
    const b = await getBaby(x.babyId);
    const mins = Math.max(1, Math.round((Date.now() - Date.parse(x.createdAt)) / 60_000));
    return a.openAlert(esc(b ? babyLabel(b, lang) : x.babyId), x.lastTempC, x.level, mins);
  }));
  return sendMessage(chatId, lines.join('\n'));
}
