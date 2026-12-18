/**
 * Telegram webhook. Every message sent to the bot arrives here.
 * Phase 1: /start, /join <CODE>, /whoami, /help. Other text is acknowledged.
 * Phase 3 adds temperature replies and escalation.
 */
import type { LambdaFunctionURLEvent, LambdaFunctionURLResult } from 'aws-lambda';
import { GetCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { db, Person, T } from './shared/db';
import { getToken, sendMessage, webhookSecret } from './shared/telegram';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';

const lambda = new LambdaClient({});

const ROLE_HI: Record<string, string> = { ASHA: 'आशा', NURSE: 'नर्स (ANM)', PHC: 'स्वास्थ्य केंद्र' };
const ok: LambdaFunctionURLResult = { statusCode: 200, body: 'ok' };

export async function handler(event: LambdaFunctionURLEvent): Promise<LambdaFunctionURLResult> {
  // 1. Only accept calls from Telegram (it sends the secret we registered).
  const token = await getToken();
  if (event.headers['x-telegram-bot-api-secret-token'] !== webhookSecret(token)) {
    return { statusCode: 401, body: 'unauthorized' };
  }

  const raw = event.isBase64Encoded ? Buffer.from(event.body ?? '', 'base64').toString() : event.body ?? '{}';
  const update = JSON.parse(raw);
  const msg = update.message;
  if (!msg?.chat?.id) return ok; // edits, joins, etc. are ignored

  const chatId = String(msg.chat.id);
  const text: string = (msg.text ?? '').trim();

  // Always answer 200, or Telegram retries the same message again and again.
  try {
    await route(chatId, text);
  } catch (err) {
    console.error('Failed handling message', { chatId, text, err });
    await sendMessage(chatId, '⚠️ कुछ गड़बड़ हुई, कृपया दोबारा भेजें। (Something went wrong, please resend.)').catch(() => {});
  }
  return ok;
}

async function route(chatId: string, text: string) {
  const [cmd, ...args] = text.split(/\s+/);
  switch (cmd.toLowerCase().replace(/@.*$/, '')) {
    case '/start':
    case '/help':
      return sendMessage(chatId, [
        '🙏 <b>नमस्ते! शिशु ठंड सुरक्षा सेवा</b>',
        '',
        'हर शाम आपको एक आवाज़ संदेश मिलेगा कि कल किन शिशुओं को पहले देखना है।',
        'शिशु का तापमान सिर्फ़ एक नंबर में भेजें, जैसे <code>36.5</code>',
        '',
        'पहली बार: अपना कोड भेजें, जैसे <code>/join ASHA-1</code>',
        'कल की सूची अभी पाने के लिए: <code>/tonight</code>',
        '',
        '<i>Every evening you get a voice note saying which babies to see first. Reply with the temperature as one number. First time: send /join followed by your code.</i>',
      ].join('\n'));

    case '/join':
      return join(chatId, (args[0] ?? '').toUpperCase());

    case '/tonight': {
      // Send tonight's evening alert now (handy for testing and demos).
      const asha = (await peopleForChat(chatId)).find((p) => p.role === 'ASHA');
      if (!asha) return sendMessage(chatId, 'यह सिर्फ़ आशा के लिए है। पहले <code>/join ASHA-1</code> भेजें।');
      await lambda.send(new InvokeCommand({
        FunctionName: process.env.EVENING_FUNCTION,
        InvocationType: 'Event', // don't wait; the voice note arrives in a few seconds
        Payload: Buffer.from(JSON.stringify({ ashaId: asha.id })),
      }));
      return sendMessage(chatId, '⏳ कल की सूची बन रही है…');
    }

    case '/whoami': {
      const me = await peopleForChat(chatId);
      return sendMessage(chatId, me.length
        ? me.map((p) => `✅ ${p.name} — ${ROLE_HI[p.role]} (${p.id})`).join('\n')
        : 'आप अभी जुड़े नहीं हैं। <code>/join ASHA-1</code> भेजें।');
    }

    default: {
      const me = await peopleForChat(chatId);
      if (!me.length) return sendMessage(chatId, 'पहले अपना कोड भेजें, जैसे <code>/join ASHA-1</code>');
      return sendMessage(chatId, `📩 मिला: <code>${escapeHtml(text)}</code>`);
    }
  }
}

async function join(chatId: string, code: string) {
  if (!code) return sendMessage(chatId, 'कोड के साथ भेजें, जैसे <code>/join ASHA-1</code>');
  const { Item } = await db.send(new GetCommand({ TableName: T.people, Key: { id: code } }));
  const person = Item as Person | undefined;
  if (!person) return sendMessage(chatId, `❌ कोड <code>${escapeHtml(code)}</code> नहीं मिला।`);

  await db.send(new UpdateCommand({
    TableName: T.people,
    Key: { id: code },
    UpdateExpression: 'SET chatId = :c, joinedAt = :t',
    ExpressionAttributeValues: { ':c': chatId, ':t': new Date().toISOString() },
  }));
  return sendMessage(chatId, `✅ जुड़ गए: <b>${escapeHtml(person.name)}</b> — ${ROLE_HI[person.role]}`);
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
