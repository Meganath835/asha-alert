/**
 * Sign-in with a mobile number and a 4-digit PIN, the way ASHAs already sign
 * in to government apps. The supervisor sets the PIN (seed data for the demo).
 * PINs are stored only as scrypt hashes. Five wrong tries lock the number for
 * 15 minutes. A successful sign-in returns the person's session token, which
 * the page keeps on that phone.
 */
import { randomBytes, scryptSync, timingSafeEqual } from 'crypto';
import { ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { db, Person, T } from './db';

const MAX_FAILS = 5;
const LOCK_MS = 15 * 60_000;

/** Keeps the last 10 digits, so "+91 90000 00001" and "9000000001" match. */
export const normalizePhone = (raw: string) => String(raw ?? '').replace(/\D/g, '').slice(-10);

export function hashPin(pin: string, salt = randomBytes(16).toString('hex')) {
  return { salt, hash: scryptSync(pin, salt, 32).toString('hex') };
}

function pinMatches(person: Person, pin: string) {
  if (!person.pinHash || !person.pinSalt) return false;
  const a = Buffer.from(hashPin(pin, person.pinSalt).hash, 'hex');
  const b = Buffer.from(person.pinHash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

export type LoginResult =
  | { ok: true; token: string; lang: string }
  | { ok: false; error: 'BAD_INPUT' | 'WRONG' | 'LOCKED'; minutes?: number };

export async function login(phoneRaw: unknown, pinRaw: unknown): Promise<LoginResult> {
  const phone = normalizePhone(String(phoneRaw ?? ''));
  const pin = String(pinRaw ?? '');
  if (phone.length !== 10 || !/^\d{4}$/.test(pin)) return { ok: false, error: 'BAD_INPUT' };

  // The People table is small (one block's ASHAs and nurses), so a filtered scan
  // is enough. A real rollout would add a phone index in a separate deploy.
  let person: Person | undefined;
  let start: Record<string, unknown> | undefined;
  do {
    const res = await db.send(new ScanCommand({
      TableName: T.people, FilterExpression: 'phone = :p', ExpressionAttributeValues: { ':p': phone }, ExclusiveStartKey: start,
    }));
    person = res.Items?.[0] as Person | undefined;
    start = res.LastEvaluatedKey;
  } while (!person && start);
  // Same answer for an unknown number and a wrong PIN, so numbers can't be probed.
  if (!person) return { ok: false, error: 'WRONG' };

  const now = Date.now();
  if (person.pinLockedUntil && Date.parse(person.pinLockedUntil) > now) {
    return { ok: false, error: 'LOCKED', minutes: Math.ceil((Date.parse(person.pinLockedUntil) - now) / 60_000) };
  }
  if (!pinMatches(person, pin)) {
    const fails = (person.pinFails ?? 0) + 1;
    const lock = fails >= MAX_FAILS;
    await db.send(new UpdateCommand({
      TableName: T.people, Key: { id: person.id },
      UpdateExpression: lock ? 'SET pinFails = :z, pinLockedUntil = :u' : 'SET pinFails = :f',
      ExpressionAttributeValues: lock ? { ':z': 0, ':u': new Date(now + LOCK_MS).toISOString() } : { ':f': fails },
    }));
    return lock ? { ok: false, error: 'LOCKED', minutes: LOCK_MS / 60_000 } : { ok: false, error: 'WRONG' };
  }

  const token = person.linkToken ?? randomBytes(18).toString('base64url');
  await db.send(new UpdateCommand({
    TableName: T.people, Key: { id: person.id },
    UpdateExpression: 'SET linkToken = :t, pinFails = :z REMOVE pinLockedUntil',
    ExpressionAttributeValues: { ':t': token, ':z': 0 },
  }));
  return { ok: true, token, lang: person.lang ?? 'hi' };
}
