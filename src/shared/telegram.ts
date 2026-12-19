import { createHash } from 'crypto';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';

const ssm = new SSMClient({});
let cachedToken: string | undefined;

/** Bot token from SSM Parameter Store (SecureString). Cached per Lambda container. */
export async function getToken(): Promise<string> {
  if (!cachedToken) {
    const res = await ssm.send(new GetParameterCommand({ Name: process.env.TOKEN_PARAM, WithDecryption: true }));
    cachedToken = res.Parameter!.Value!;
  }
  return cachedToken;
}

/**
 * Secret Telegram sends back in the X-Telegram-Bot-Api-Secret-Token header.
 * Derived from the bot token, so nothing extra needs storing; set-webhook.ts uses the same function.
 */
export function webhookSecret(token: string): string {
  return createHash('sha256').update(`asha-webhook:${token}`).digest('hex').slice(0, 48);
}

async function call(method: string, body: unknown) {
  const token = await getToken();
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = (await res.json()) as { ok: boolean; description?: string; result?: unknown };
  if (!json.ok) throw new Error(`Telegram ${method} failed: ${json.description}`);
  return json.result;
}

/** Escape user/DB text before putting it inside HTML messages. */
export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const sendMessage = (chatId: string | number, text: string) =>
  call('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML' });

/** Sends an MP3 as a voice note (Telegram plays MP3 voice notes inline). */
export async function sendVoice(chatId: string | number, mp3: Uint8Array, caption?: string) {
  const token = await getToken();
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('voice', new Blob([mp3], { type: 'audio/mpeg' }), 'alert.mp3');
  if (caption) {
    form.append('caption', caption);
    form.append('parse_mode', 'HTML');
  }
  const res = await fetch(`https://api.telegram.org/bot${token}/sendVoice`, { method: 'POST', body: form });
  const json = (await res.json()) as { ok: boolean; description?: string };
  if (!json.ok) throw new Error(`Telegram sendVoice failed: ${json.description}`);
}
