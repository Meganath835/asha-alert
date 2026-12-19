/**
 * Cold-baby alerts: storage helpers and the shared "close" logic
 * (used by the escalation Lambda and, as a fallback, by the webhook).
 */
import { GetCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { db, Person, T } from './db';
import type { Village } from './forecast';
import type { Baby } from './ranking';
import { Lang, local } from './i18n';
import { A, AlertInfo } from './i18n-alerts';
import { daysBetween } from './ranking';
import { esc, sendMessage } from './telegram';

export interface Alert {
  id: string;
  babyId: string;
  ashaId: string;
  status: 'OPEN' | 'CLOSED';
  level: 1 | 2 | 3;
  createdAt: string;
  firstTempC: number;
  lastTempC: number;
  lastAt: string;
  notified: string[]; // person ids alerted besides the ASHA (nurse, PHC)
  token?: string;     // Step Functions task token of the current wait
  executionArn?: string;
  safeTempC?: number; // set when a safe reading arrives
  closedAt?: string;
}

/** Minutes to wait at each level before escalating: [ASHA, nurse, health centre]. */
export const waits = (): number[] => (process.env.WAIT_MINUTES ?? '2,3,5').split(',').map(Number);

export const istTime = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false });

export const minutesSince = (iso: string) => Math.max(1, Math.round((Date.now() - Date.parse(iso)) / 60_000));

const get = async <X>(table: string, id: string) =>
  (await db.send(new GetCommand({ TableName: table, Key: { id } }))).Item as X | undefined;

export const getAlert = (id: string) => get<Alert>(T.alerts, id);
export const getPerson = (id?: string) => (id ? get<Person>(T.people, id) : Promise.resolve(undefined));
export const getBaby = (id: string) => get<Baby>(T.babies, id);
export const getVillage = (id: string) => get<Village>(T.villages, id);

export async function openAlertForBaby(babyId: string): Promise<Alert | undefined> {
  const res = await db.send(new QueryCommand({
    TableName: T.alerts,
    IndexName: 'byBaby',
    KeyConditionExpression: 'babyId = :b',
    ExpressionAttributeValues: { ':b': babyId },
    ScanIndexForward: false,
    Limit: 1,
  }));
  const a = res.Items?.[0] as Alert | undefined;
  return a?.status === 'OPEN' ? a : undefined;
}

export const langOf = (p?: Person): Lang => p?.lang ?? 'hi';

/** Name that the nurse can tap to open a chat with that person. */
export function chatLink(p: Person | undefined, lang: Lang): string {
  if (!p) return '?';
  const name = esc(local(p, 'name', lang));
  return p.chatId ? `<a href="tg://user?id=${p.chatId}">${name}</a>` : name;
}

/** Everything needed to describe an alert, loaded in one go. */
export async function loadContext(alertId: string) {
  const alert = await getAlert(alertId);
  if (!alert) throw new Error(`Alert ${alertId} not found`);
  const baby = (await getBaby(alert.babyId))!;
  const [village, asha] = await Promise.all([getVillage(baby.villageId), getPerson(alert.ashaId)]);
  const nurse = await getPerson(asha?.nurseId);
  const phc = await getPerson(asha?.phcId ?? nurse?.phcId);
  return { alert, baby, village, asha, nurse, phc };
}

export type AlertContext = Awaited<ReturnType<typeof loadContext>>;

export const babyLabel = (baby: Baby, lang: Lang) => A[lang].babyName(local(baby, 'mother', lang));

export function alertInfo(c: AlertContext, lang: Lang): AlertInfo {
  return {
    baby: esc(babyLabel(c.baby, lang)),
    village: esc(local(c.village, 'name', lang)),
    age: daysBetween(c.baby.dob, new Date().toISOString().slice(0, 10)),
    kg: c.baby.weightKg,
    t: c.alert.lastTempC,
    time: istTime(c.alert.lastAt),
    asha: chatLink(c.asha, lang),
    nurse: chatLink(c.nurse, lang),
    mins: minutesSince(c.alert.createdAt),
  };
}

/**
 * Sends one message per Telegram chat. With one test account holding
 * several roles, people share a chat, so duplicates are skipped.
 */
export async function sendToPeople(people: (Person | undefined)[], build: (lang: Lang, p: Person) => string) {
  const seen = new Set<string>();
  for (const p of people) {
    if (!p?.chatId || seen.has(p.chatId)) continue;
    seen.add(p.chatId);
    await sendMessage(p.chatId, build(langOf(p), p)).catch((e) => console.error('send failed', p.id, e));
  }
}

/** Marks the alert closed (only once) and tells everyone involved. */
export async function closeAlert(alertId: string): Promise<boolean> {
  try {
    await db.send(new UpdateCommand({
      TableName: T.alerts,
      Key: { id: alertId },
      UpdateExpression: 'SET #s = :closed, closedAt = :now REMOVE #tok',
      ConditionExpression: '#s = :open',
      ExpressionAttributeNames: { '#s': 'status', '#tok': 'token' },
      ExpressionAttributeValues: { ':closed': 'CLOSED', ':open': 'OPEN', ':now': new Date().toISOString() },
    }));
  } catch (e) {
    if ((e as Error).name === 'ConditionalCheckFailedException') return false; // already closed
    throw e;
  }
  const c = await loadContext(alertId);
  const notified = await Promise.all((c.alert.notified ?? []).map((id) => getPerson(id)));
  const t = c.alert.safeTempC ?? c.alert.lastTempC;
  await sendToPeople([c.asha, ...notified], (lang) =>
    A[lang].resolved(esc(babyLabel(c.baby, lang)), t, minutesSince(c.alert.createdAt)));
  return true;
}
