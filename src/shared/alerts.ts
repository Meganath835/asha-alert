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
import { plain, pushTo } from './push';

export interface Alert {
  id: string;
  babyId: string;
  ashaId: string;
  status: 'OPEN' | 'CLOSED';
  level: 1 | 2 | 3;
  createdAt: string;
  firstTempC?: number; // undefined when started by a tap or danger sign, not a thermometer
  lastTempC?: number;
  lastAt: string;
  notified: string[]; // person ids alerted besides the ASHA (nurse, PHC)
  token?: string;     // Step Functions task token of the current wait
  executionArn?: string;
  safeTempC?: number; // set when a safe reading arrives
  closedAt?: string;
  /** Severity it started at: WATCH (cold to touch, recheck) or URGENT (nurse at once). */
  startedAs?: 'WATCH' | 'URGENT' | 'NO_REPORT';
  /** When the current wait times out and the next person is alerted (ISO). */
  deadline?: string;
  /** Danger signs reported so far (union, never removed). */
  signs?: string[];
  /** Nurse handover written by the voice agent, in Hindi and English. */
  handoverHi?: string;
  handoverEn?: string;
  /** Set when the nurse taps "I'm going". */
  goingBy?: string;
  /** Set when the nurse or health centre taps "Resolved". */
  resolvedBy?: string;
  /** Timeline shown on the health-centre board. */
  events?: AlertEvent[];
}

export interface AlertEvent {
  at: string;
  kind: 'WATCH' | 'URGENT' | 'NO_REPORT' | 'NUDGED' | 'CALLING' | 'RAISED' | 'READING' | 'NURSE_ALERTED' | 'PHC_ALERTED'
    | 'GOING' | 'RESOLVED' | 'CLOSED' | 'UNRESOLVED' | 'VOICE';
  by?: string;     // person id
  tempC?: number;
  signs?: string[];
  note?: string;   // e.g. the voice-note transcript
}

/** Adds one entry to the alert's timeline. */
export async function addEvent(alertId: string, e: Omit<AlertEvent, 'at'> & { at?: string }) {
  await db.send(new UpdateCommand({
    TableName: T.alerts,
    Key: { id: alertId },
    UpdateExpression: 'SET events = list_append(if_not_exists(events, :empty), :e)',
    ExpressionAttributeValues: { ':e': [{ at: new Date().toISOString(), ...e }], ':empty': [] },
  }));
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
    t: c.alert.lastTempC ?? '—',
    time: istTime(c.alert.lastAt),
    asha: chatLink(c.asha, lang),
    nurse: chatLink(c.nurse, lang),
    mins: minutesSince(c.alert.createdAt),
  };
}

/**
 * Tells each person: a phone notification (Web Push) to every browser they
 * allowed, plus Telegram if they joined the bot. With one test account holding
 * several roles, people share a chat, so Telegram duplicates are skipped.
 */
export async function sendToPeople(
  people: (Person | undefined)[],
  build: (lang: Lang, p: Person) => string,
  opts: { title?: string; url?: string; tag?: string; urgent?: boolean } = {},
) {
  const seenChat = new Set<string>();
  const seenPerson = new Set<string>();
  for (const p of people) {
    if (!p || seenPerson.has(p.id)) continue;
    seenPerson.add(p.id);
    const text = build(langOf(p), p);
    await pushTo(p, { title: opts.title ?? 'Godh', body: plain(text), url: opts.url ?? '/', tag: opts.tag, urgent: opts.urgent })
      .catch((e) => console.error('push failed', p.id, e));
    if (!p.chatId || seenChat.has(p.chatId)) continue;
    seenChat.add(p.chatId);
    await sendMessage(p.chatId, text).catch((e) => console.error('send failed', p.id, e));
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
  const t = c.alert.safeTempC ?? c.alert.lastTempC ?? '—';
  await addEvent(alertId, { kind: 'CLOSED', tempC: c.alert.safeTempC, by: c.alert.resolvedBy });
  const by = c.alert.resolvedBy ? await getPerson(c.alert.resolvedBy) : undefined;
  await sendToPeople([c.asha, ...notified], (lang) => by && c.alert.safeTempC === undefined
    ? A[lang].resolvedBy(esc(babyLabel(c.baby, lang)), esc(local(by, 'name', lang)), minutesSince(c.alert.createdAt))
    : A[lang].resolved(esc(babyLabel(c.baby, lang)), t, minutesSince(c.alert.createdAt)),
  { tag: `alert-${alertId}`, url: `/#alert-${alertId}` });
  return true;
}
