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
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { db, Person, T } from './shared/db';
import { Lang } from './shared/i18n';
import { A } from './shared/i18n-alerts';
import { parseReading } from './shared/thermo';
import { Alert, babyLabel, getBaby, openAlertForBaby } from './shared/alerts';
import { latestPlan, recordCheck } from './shared/escalation';
import { esc, sendMessage } from './shared/telegram';
import type { Baby } from './shared/ranking';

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

  // ---- Save, advise, start / raise / close an alert (shared rules) ----
  const conv = fahrenheit ? `${a.fConv(fahrenheit, tempC)}\n` : '';
  const result = await recordCheck({ asha, babyId: baby.id, tempC, fahrenheit, source: 'telegram', note: text });
  if (result.action !== 'NONE') {
    // CLOSED: the "alert closed" message is sent to everyone by closeAlert.
    if (result.action !== 'CLOSED') await sendMessage(chatId, conv + result.message);
    return;
  }
  const nowDone = { ...done, [baby.id]: tempC };
  const nextIdx = babies.findIndex((b) => nowDone[b.id] === undefined);
  const next = nextIdx >= 0 ? `\n\n${a.next(nextIdx + 1, esc(babyLabel(babies[nextIdx], lang)))}` : '';
  return sendMessage(chatId, conv + result.message + next);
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
    return a.openAlert(esc(b ? babyLabel(b, lang) : x.babyId), x.lastTempC ?? "—", x.level, mins);
  }));
  return sendMessage(chatId, lines.join('\n'));
}
