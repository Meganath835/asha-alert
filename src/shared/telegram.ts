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

export const sendMessage = (chatId: string | number, text: string) =>
  call('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML' });
