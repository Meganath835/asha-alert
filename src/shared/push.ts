/**
 * Phone notifications through the browser (Web Push). No Telegram, WhatsApp,
 * SMS or app store: the ASHA or nurse opens her personal link once and taps
 * "Allow notifications". Keys (VAPID) live in SSM, created by `npm run setup-push`.
 */
import * as webpush from 'web-push';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { db, Person, PushSub, T } from './db';

export const VAPID_PARAM = '/asha/vapid';

interface Vapid { publicKey: string; privateKey: string; subject: string }
let vapid: Promise<Vapid | undefined> | undefined;

export function getVapid(): Promise<Vapid | undefined> {
  vapid ??= new SSMClient({})
    .send(new GetParameterCommand({ Name: process.env.VAPID_PARAM ?? VAPID_PARAM, WithDecryption: true }))
    .then((r) => JSON.parse(r.Parameter!.Value!) as Vapid)
    .catch((e) => { console.warn('No VAPID keys; push disabled', e?.name); return undefined; });
  return vapid;
}

export interface PushMessage {
  title: string;
  body: string;
  /** Path to open when tapped, e.g. "/" or "/#alert-<id>". */
  url?: string;
  /** Same tag replaces the earlier notification instead of stacking. */
  tag?: string;
  urgent?: boolean;
}

/** Telegram text is HTML; notifications are plain text. */
export const plain = (html: string) =>
  html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    // Phone notifications carry plain words; the emoji stay in Telegram only.
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/gu, '')
    .replace(/[ \t]+/g, ' ').replace(/^ /gm, '').trim();

/** Sends to every browser the person has subscribed. Expired ones are removed. */
export async function pushTo(person: Person | undefined, msg: PushMessage): Promise<number> {
  if (!person?.pushSubs?.length) return 0;
  const keys = await getVapid();
  if (!keys) return 0;
  webpush.setVapidDetails(keys.subject, keys.publicKey, keys.privateKey);

  const dead: string[] = [];
  let sent = 0;
  await Promise.all(person.pushSubs.map(async (sub) => {
    try {
      await webpush.sendNotification(sub, JSON.stringify(msg), { TTL: 6 * 3600, urgency: msg.urgent ? 'high' : 'normal' });
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) dead.push(sub.endpoint);
      else console.error('push failed', person.id, code ?? e);
    }
  }));
  if (dead.length) {
    const keep = person.pushSubs.filter((s) => !dead.includes(s.endpoint));
    await db.send(new UpdateCommand({
      TableName: T.people, Key: { id: person.id },
      UpdateExpression: 'SET pushSubs = :s', ExpressionAttributeValues: { ':s': keep },
    }));
  }
  return sent;
}

/** Forget this phone's subscription for everyone (it signed out, or someone else signed in on it). */
export async function removeEndpoint(endpoint: string, people: Person[]) {
  for (const p of people) {
    if (!p.pushSubs?.some((s) => s.endpoint === endpoint)) continue;
    await db.send(new UpdateCommand({
      TableName: T.people, Key: { id: p.id },
      UpdateExpression: 'SET pushSubs = :s', ExpressionAttributeValues: { ':s': p.pushSubs.filter((s) => s.endpoint !== endpoint) },
    }));
  }
}

export async function addSubscription(person: Person, sub: PushSub) {
  const subs = (person.pushSubs ?? []).filter((s) => s.endpoint !== sub.endpoint);
  subs.push({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } });
  await db.send(new UpdateCommand({
    TableName: T.people, Key: { id: person.id },
    UpdateExpression: 'SET pushSubs = :s', ExpressionAttributeValues: { ':s': subs.slice(-5) },
  }));
}
