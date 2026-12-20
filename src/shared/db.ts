import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

export const db = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});

export const T = {
  people: process.env.PEOPLE_TABLE!,
  villages: process.env.VILLAGES_TABLE!,
  babies: process.env.BABIES_TABLE!,
  readings: process.env.READINGS_TABLE!,
  plans: process.env.PLANS_TABLE!,
  alerts: process.env.ALERTS_TABLE!,
  seen: process.env.SEEN_TABLE!,
};

export type Role = 'ASHA' | 'NURSE' | 'PHC';

export interface Person {
  id: string;
  role: Role;
  name: string;
  nameHi?: string;
  nameTa?: string;
  lang?: 'hi' | 'ta' | 'en';
  chatId?: string;
  nurseId?: string;
  phcId?: string;
  /** Secret part of the person's personal link (opens the web page signed in). */
  linkToken?: string;
  /** Sign-in: mobile number (last 10 digits) and a 4-digit PIN, stored only as a scrypt hash. */
  phone?: string;
  pinHash?: string;
  pinSalt?: string;
  pinFails?: number;
  pinLockedUntil?: string;
  /** Web Push subscriptions, one per browser that tapped "Allow notifications". */
  pushSubs?: PushSub[];
}

export interface PushSub {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}
