/**
 * The one place where a check of a baby becomes an action. The tap page, the
 * Telegram bot and the voice agent all call recordCheck(), so the safety rules
 * are the same whichever way the ASHA reports:
 *
 *   URGENT (below 35.5 °C, fever, "very cold", any danger sign)
 *       → nurse alerted at once + warming steps for the ASHA
 *   WATCH  (35.5–36.4 °C, "cold to touch")
 *       → warming steps + recheck timer; nurse alerted if it runs out
 *   A safe reading (36.5–37.5 °C, no danger sign) or the nurse's "Resolved"
 *       → the only two ways an alert closes
 *
 * Escalation only ever goes up. Nothing here lowers an open alert.
 */
import { randomUUID } from 'crypto';
import { PutCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { DescribeExecutionCommand, SendTaskSuccessCommand, SFNClient, StartExecutionCommand } from '@aws-sdk/client-sfn';
import { db, Person, T } from './db';
import { local } from './i18n';
import { A } from './i18n-alerts';
import {
  addEvent, Alert, alertInfo, babyLabel, closeAlert, getAlert, getBaby, getPerson, langOf, loadContext,
  openAlertForBaby, sendToPeople, waits,
} from './alerts';
import { describe, isSafeReading, Observation, SIGN_LABEL, Severity, severity, isDangerSign } from './signs';
import { esc } from './telegram';

const sfn = new SFNClient({});

export interface Plan {
  ashaId: string;
  date: string;
  babyIds: string[];
  readings?: Record<string, number | string>;
  script?: string;      // the evening voice-note text, for the page's play button
  scriptLang?: 'hi' | 'en';
  forecast?: Record<string, { minC: number | null; level: string }>;
  /** Top-ranked babies with no report by the visit deadline (see checkin.ts). */
  unchecked?: Record<string, { nudgedAt: string; callingBy?: string; alertId?: string }>;
}

export async function latestPlan(ashaId: string): Promise<Plan | undefined> {
  const res = await db.send(new QueryCommand({
    TableName: T.plans,
    KeyConditionExpression: 'ashaId = :a',
    ExpressionAttributeValues: { ':a': ashaId },
    ScanIndexForward: false,
    Limit: 1,
  }));
  return res.Items?.[0] as Plan | undefined;
}

export interface CheckInput {
  asha: Person;
  babyId: string;
  tempC?: number;
  fahrenheit?: number;
  observation?: Observation;
  signs?: string[];
  source: 'tap' | 'telegram' | 'voice';
  note?: string;          // raw text / voice transcript
  handoverHi?: string;    // from the voice agent
  handoverEn?: string;
  /** False for the voice agent: it may raise an alert but never close one. */
  canClose?: boolean;
}

export type CheckAction = 'NONE' | 'WATCH_STARTED' | 'URGENT_STARTED' | 'RAISED' | 'STILL_OPEN' | 'CLOSED' | 'NEED_TEMP';

export interface CheckResult {
  severity: Severity;
  action: CheckAction;
  alertId?: string;
  /** Reply for the ASHA, in her language (Telegram HTML). */
  message: string;
}

export async function recordCheck(input: CheckInput): Promise<CheckResult> {
  const { asha } = input;
  const signs = (input.signs ?? []).filter(isDangerSign);
  const baby = await getBaby(input.babyId);
  if (!baby || baby.ashaId !== asha.id) throw new Error(`Baby ${input.babyId} is not on ${asha.id}'s list`);
  const lang = langOf(asha);
  const a = A[lang];
  const label = esc(babyLabel(baby, lang));
  const now = new Date().toISOString();
  const what = esc(describe(lang, { tempC: input.tempC, observation: input.observation, signs }));
  const sev = severity({ tempC: input.tempC, observation: input.observation, signs });

  // ---- Save the check ----
  await db.send(new PutCommand({
    TableName: T.readings,
    Item: {
      babyId: baby.id, ts: now, ashaId: asha.id, source: input.source,
      tempC: input.tempC, fahrenheit: input.fahrenheit, observation: input.observation,
      signs: signs.length ? signs : undefined, raw: input.note,
    },
  }));
  const plan = await latestPlan(asha.id);
  if (plan?.babyIds.includes(baby.id)) {
    await db.send(new UpdateCommand({
      TableName: T.plans,
      Key: { ashaId: plan.ashaId, date: plan.date },
      UpdateExpression: 'SET readings = :r',
      ExpressionAttributeValues: { ':r': { ...(plan.readings ?? {}), [baby.id]: input.tempC ?? input.observation ?? sev } },
    }));
  }

  // ---- Baby already has an open alert ----
  const open = await openAlertForBaby(baby.id);
  if (open) {
    const closes = input.canClose !== false && isSafeReading(input.tempC, signs);
    const sets = ['lastAt = :now'];
    const vals: Record<string, unknown> = { ':now': now };
    if (input.tempC !== undefined) { sets.push('lastTempC = :t'); vals[':t'] = input.tempC; }
    if (closes) sets.push('safeTempC = :t');
    if (signs.length) { sets.push('signs = :s'); vals[':s'] = [...new Set([...(open.signs ?? []), ...signs])]; }
    if (input.handoverHi) { sets.push('handoverHi = :hh'); vals[':hh'] = input.handoverHi; }
    if (input.handoverEn) { sets.push('handoverEn = :he'); vals[':he'] = input.handoverEn; }
    await db.send(new UpdateCommand({
      TableName: T.alerts, Key: { id: open.id },
      UpdateExpression: `SET ${sets.join(', ')}`, ExpressionAttributeValues: vals,
    }));
    await addEvent(open.id, {
      kind: input.source === 'voice' ? 'VOICE' : 'READING', by: asha.id,
      tempC: input.tempC, signs: signs.length ? signs : undefined, note: input.note,
    });

    if (closes) {
      await resolve({ ...open, safeTempC: input.tempC });
      return { severity: sev, action: 'CLOSED', alertId: open.id, message: a.resolved(label, input.tempC!, 0) };
    }
    if (sev === 'URGENT' && open.level < 2) {
      await raise(open.id, asha.id);
      return { severity: sev, action: 'RAISED', alertId: open.id, message: a.urgentNow(label, what) };
    }
    if (input.observation === 'WARM' && input.tempC === undefined) {
      return { severity: sev, action: 'NEED_TEMP', alertId: open.id, message: a.stillCold(label, '—') };
    }
    return {
      severity: sev, action: 'STILL_OPEN', alertId: open.id,
      message: input.tempC !== undefined ? a.stillCold(label, input.tempC) : a.urgentNow(label, what),
    };
  }

  // ---- No open alert ----
  if (sev === 'NORMAL') {
    return {
      severity: sev, action: 'NONE',
      message: input.tempC !== undefined ? a.normal(label, input.tempC) : `✅ ${label}: ${what}`,
    };
  }
  const alertId = await startAlert({ ...input, signs }, sev, baby.id, now);
  return sev === 'URGENT'
    ? { severity: sev, action: 'URGENT_STARTED', alertId, message: a.urgentNow(label, what) }
    : { severity: sev, action: 'WATCH_STARTED', alertId, message: a.watchStarted(label, what, waits()[0]) };
}

export async function startAlert(input: CheckInput & { signs: string[] }, sev: Severity | 'NO_REPORT', babyId: string, now: string) {
  const alert: Alert = {
    id: randomUUID(),
    babyId,
    ashaId: input.asha.id,
    status: 'OPEN',
    level: 1,
    createdAt: now,
    firstTempC: input.tempC,
    lastTempC: input.tempC,
    lastAt: now,
    notified: [],
    startedAs: sev === 'URGENT' ? 'URGENT' : sev === 'NO_REPORT' ? 'NO_REPORT' : 'WATCH',
    signs: input.signs.length ? input.signs : undefined,
    handoverHi: input.handoverHi,
    handoverEn: input.handoverEn,
    events: [{
      at: now, kind: sev === 'URGENT' ? 'URGENT' : sev === 'NO_REPORT' ? 'NO_REPORT' : 'WATCH', by: input.asha.id,
      tempC: input.tempC, signs: input.signs.length ? input.signs : undefined, note: input.note,
    }],
  };
  await db.send(new PutCommand({ TableName: T.alerts, Item: alert }));
  // URGENT starts the state machine at the nurse step; WATCH starts at the ASHA's recheck wait.
  const exec = await sfn.send(new StartExecutionCommand({
    stateMachineArn: process.env.STATE_MACHINE_ARN,
    name: `${babyId}-${now.replace(/[^0-9]/g, '').slice(0, 14)}-${alert.id.slice(0, 8)}`,
    input: JSON.stringify({ alertId: alert.id, startLevel: sev === 'WATCH' ? 1 : 2 }),
  }));
  await db.send(new UpdateCommand({
    TableName: T.alerts, Key: { id: alert.id },
    UpdateExpression: 'SET executionArn = :e', ExpressionAttributeValues: { ':e': exec.executionArn },
  }));
  return alert.id;
}

/** A WATCH alert turned URGENT (e.g. a danger sign at the recheck): alert the nurse now. */
async function raise(alertId: string, by: string) {
  await addEvent(alertId, { kind: 'RAISED', by });
  await notifyLevel(alertId, 2);
}

/**
 * Level 2: nurse, level 3: health centre. Safe to call twice for the same
 * level (the Step Functions timeout and an earlier raise can both ask): only
 * the first call alerts anyone.
 */
export async function notifyLevel(alertId: string, level: 2 | 3): Promise<boolean> {
  const c = await loadContext(alertId);
  if (c.alert.status !== 'OPEN') return false;
  const target = level === 2 ? c.nurse : c.phc;
  if (!target) throw new Error(`No ${level === 2 ? 'nurse' : 'health centre'} for ${c.alert.ashaId}`);

  try {
    await db.send(new UpdateCommand({
      TableName: T.alerts,
      Key: { id: alertId },
      UpdateExpression: 'SET #lvl = :l, notified = list_append(if_not_exists(notified, :empty), :who)',
      ConditionExpression: '#lvl < :l AND #s = :open',
      ExpressionAttributeNames: { '#lvl': 'level', '#s': 'status' },
      ExpressionAttributeValues: { ':l': level, ':who': [target.id], ':empty': [], ':open': 'OPEN' },
    }));
  } catch (e) {
    if ((e as Error).name === 'ConditionalCheckFailedException') return false; // already at this level
    throw e;
  }
  await addEvent(alertId, { kind: level === 2 ? 'NURSE_ALERTED' : 'PHC_ALERTED', by: target.id });

  const extra = (lang: 'hi' | 'ta' | 'en') => {
    const lines: string[] = [];
    const signs = (c.alert.signs ?? []).filter(isDangerSign);
    if (signs.length) lines.push(`<b>${A[lang].signsLabel}:</b> ${signs.map((s) => SIGN_LABEL[lang][s]).join(', ')}`);
    const handover = lang === 'en' ? c.alert.handoverEn : c.alert.handoverHi ?? c.alert.handoverEn;
    if (handover) lines.push(`📝 ${esc(handover)}`);
    return lines.length ? `\n${lines.join('\n')}` : '';
  };
  await sendToPeople([target], (lang) =>
    (level === 2 ? A[lang].alertNurse(alertInfo(c, lang)) : A[lang].alertPhc(alertInfo(c, lang))) + extra(lang),
  {
    title: c.alert.startedAs === 'NO_REPORT'
      ? (level === 2 ? 'Baby not checked — nurse needed' : 'Baby still not checked — health centre needed')
      : (level === 2 ? 'Cold baby — nurse needed' : 'Cold baby — health centre needed'),
    url: `/#alert-${alertId}`, tag: `alert-${alertId}`, urgent: true });

  const aLang = langOf(c.asha);
  await sendToPeople([c.asha], () =>
    A[aLang].escalated(level, esc(local(target, 'name', aLang)), esc(babyLabel(c.baby, aLang))),
  { url: `/#alert-${alertId}`, tag: `alert-${alertId}` });
  return true;
}

/**
 * A safe reading or a nurse's "Resolved" arrived. Wake the waiting Step
 * Functions task; if the workflow is no longer running, close directly.
 * (If the workflow is between steps, its next wait sees the flag and finishes itself.)
 */
export async function resolve(alert: Alert) {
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

/** The nurse or health centre taps "I'm going" or "Resolved" on the board. */
export async function supervisorAction(person: Person, alertId: string, action: 'GOING' | 'RESOLVED') {
  if (person.role === 'ASHA') throw new Error('Only a nurse or health centre can do this');
  const alert = await getAlert(alertId);
  if (!alert || alert.status !== 'OPEN') return { ok: false, reason: 'not open' };

  if (action === 'GOING') {
    await db.send(new UpdateCommand({
      TableName: T.alerts, Key: { id: alertId },
      UpdateExpression: 'SET goingBy = :p', ExpressionAttributeValues: { ':p': person.id },
    }));
    await addEvent(alertId, { kind: 'GOING', by: person.id });
    const asha = await getPerson(alert.ashaId);
    const baby = await getBaby(alert.babyId);
    const l = langOf(asha);
    await sendToPeople([asha], () => A[l].nurseGoing(esc(local(person, 'name', l)), esc(baby ? babyLabel(baby, l) : '')),
      { url: `/#alert-${alertId}`, tag: `alert-${alertId}` });
    return { ok: true };
  }

  await db.send(new UpdateCommand({
    TableName: T.alerts, Key: { id: alertId },
    UpdateExpression: 'SET resolvedBy = :p', ExpressionAttributeValues: { ':p': person.id },
  }));
  await addEvent(alertId, { kind: 'RESOLVED', by: person.id });
  await resolve({ ...alert, resolvedBy: person.id });
  return { ok: true };
}
