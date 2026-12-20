/**
 * Telegram webhook. Every message sent to the bot arrives here.
 * Commands: /start, /help, /join <CODE>, /whoami, /tonight, /lang [hi|ta|en], /alerts.
 * Any other text from an ASHA is a temperature reading (see readings.ts).
 *
 * Language: the linked person's saved language, or (before /join) the
 * language of the user's Telegram app, defaulting to Hindi.
 */
import type { LambdaFunctionURLEvent, LambdaFunctionURLResult } from 'aws-lambda';
import { GetCommand, PutCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { db, Person, T } from './shared/db';
import { getToken, sendMessage, webhookSecret } from './shared/telegram';
import { Lang, LANG_OPTIONS, LANGS, local, S, toLang } from './shared/i18n';
import { handleReading, listOpenAlerts } from './readings';

const lambda = new LambdaClient({});
const ok: LambdaFunctionURLResult = { statusCode: 200, body: 'ok' };

export async function handler(event: LambdaFunctionURLEvent): Promise<LambdaFunctionURLResult> {
  // Only accept calls from Telegram (it sends the secret we registered).
  const token = await getToken();
  if (event.headers['x-telegram-bot-api-secret-token'] !== webhookSecret(token)) {
    return { statusCode: 401, body: 'unauthorized' };
  }

  const raw = event.isBase64Encoded ? Buffer.from(event.body ?? '', 'base64').toString() : event.body ?? '{}';
  const update = JSON.parse(raw);
  const msg = update.message;
  if (!msg?.chat?.id) return ok; // edits, joins, etc. are ignored
  if (!(await firstTime(update.update_id))) return ok; // Telegram re-sent it; already handled

  const chatId = String(msg.chat.id);
  const text: string = (msg.text ?? '').trim();
  const appLang = toLang(msg.from?.language_code);

  // Always answer 200, or Telegram retries the same message again and again.
  let lang: Lang = appLang;
  try {
    const me = await peopleForChat(chatId);
    lang = me.find((p) => p.lang)?.lang ?? appLang;
    await route({ chatId, text, me, lang });
  } catch (err) {
    console.error('Failed handling message', { chatId, text, err });
    await sendMessage(chatId, S[lang].error).catch(() => {});
  }
  return ok;
}

interface Ctx {
  chatId: string;
  text: string;
  me: Person[]; // roles linked to this chat (can be several)
  lang: Lang;
}

async function route(ctx: Ctx) {
  const { chatId, text, me, lang } = ctx;
  const s = S[lang];
  const [cmd, ...args] = text.split(/\s+/);

  switch (cmd.toLowerCase().replace(/@.*$/, '')) {
    case '/start':
    case '/help':
      return sendMessage(chatId, [...s.help, '', LANG_OPTIONS].join('\n'));

    case '/lang':
      return setLang(ctx, (args[0] ?? '').toLowerCase());

    case '/join':
      return join(ctx, (args[0] ?? '').toUpperCase());

    case '/tonight': {
      // Send tonight's evening alert now (handy for testing and demos).
      const asha = me.find((p) => p.role === 'ASHA');
      if (!asha) return sendMessage(chatId, s.ashaOnly);
      await lambda.send(new InvokeCommand({
        FunctionName: process.env.EVENING_FUNCTION,
        InvocationType: 'Event', // don't wait; the voice note arrives in a few seconds
        Payload: Buffer.from(JSON.stringify({ ashaId: asha.id })),
      }));
      return sendMessage(chatId, s.building);
    }

    case '/whoami':
      return sendMessage(chatId, me.length
        ? me.map((p) => `✅ ${escapeHtml(local(p, 'name', lang))} — ${s.role[p.role]} (${p.id})`).join('\n')
        : s.notJoined);

    case '/alerts':
      if (!me.length) return sendMessage(chatId, s.notJoined);
      return listOpenAlerts(chatId, me, lang);

    default: {
      if (!me.length) return sendMessage(chatId, s.notJoined);
      // Anything an ASHA sends that isn't a command is treated as a temperature.
      const asha = me.find((p) => p.role === 'ASHA');
      if (asha && !text.startsWith('/')) return handleReading(chatId, text, asha, lang);
      return sendMessage(chatId, s.received(escapeHtml(text)));
    }
  }
}

async function setLang({ chatId, me, lang }: Ctx, choice: string) {
  if (!(LANGS as string[]).includes(choice)) {
    return sendMessage(chatId, `${S[lang].langMenu}\n${LANG_OPTIONS}`);
  }
  const newLang = choice as Lang;
  if (!me.length) return sendMessage(chatId, S[newLang].notJoined);

  // Save on every role linked to this chat, so all messages follow it.
  for (const p of me) {
    await db.send(new UpdateCommand({
      TableName: T.people,
      Key: { id: p.id },
      UpdateExpression: 'SET lang = :l',
      ExpressionAttributeValues: { ':l': newLang },
    }));
  }
  return sendMessage(chatId, S[newLang].langSet);
}

async function join({ chatId, lang }: Ctx, code: string) {
  const s = S[lang];
  if (!code) return sendMessage(chatId, s.joinNeedsCode);
  const { Item } = await db.send(new GetCommand({ TableName: T.people, Key: { id: code } }));
  const person = Item as Person | undefined;
  if (!person) return sendMessage(chatId, s.joinNotFound(escapeHtml(code)));

  // Keep a language chosen earlier; otherwise use this chat's language.
  const personLang = person.lang ?? lang;
  await db.send(new UpdateCommand({
    TableName: T.people,
    Key: { id: code },
    UpdateExpression: 'SET chatId = :c, joinedAt = :t, lang = :l',
    ExpressionAttributeValues: { ':c': chatId, ':t': new Date().toISOString(), ':l': personLang },
  }));
  const ps = S[personLang];
  return sendMessage(chatId, ps.joined(escapeHtml(local(person, 'name', personLang)), ps.role[person.role]));
}

/** Records a Telegram update id; false if it was already processed. */
async function firstTime(updateId: unknown): Promise<boolean> {
  if (updateId === undefined) return true;
  try {
    await db.send(new PutCommand({
      TableName: T.seen,
      Item: { id: String(updateId), expiresAt: Math.floor(Date.now() / 1000) + 86_400 },
      ConditionExpression: 'attribute_not_exists(id)',
    }));
    return true;
  } catch (e) {
    if ((e as Error).name === 'ConditionalCheckFailedException') return false;
    throw e;
  }
}

export async function peopleForChat(chatId: string): Promise<Person[]> {
  const res = await db.send(new QueryCommand({
    TableName: T.people,
    IndexName: 'byChat',
    KeyConditionExpression: 'chatId = :c',
    ExpressionAttributeValues: { ':c': chatId },
  }));
  return (res.Items ?? []) as Person[];
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
