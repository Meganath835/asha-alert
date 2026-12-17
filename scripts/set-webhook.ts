/**
 * Points the Telegram bot at the deployed Lambda. Run after each first deploy:
 *   npm run set-webhook
 * Reads the bot token from SSM itself, so the token is never printed or typed here.
 */
import { readFileSync } from 'fs';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { TOKEN_PARAM } from '../lib/asha-stack';
import { webhookSecret } from '../src/shared/telegram';

async function main() {
  const url = JSON.parse(readFileSync('cdk-outputs.json', 'utf8')).AshaAlert.WebhookUrl;
  const ssm = new SSMClient({});
  const token = (await ssm.send(new GetParameterCommand({ Name: TOKEN_PARAM, WithDecryption: true }))).Parameter!.Value!;

  const res = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      url,
      secret_token: webhookSecret(token),
      allowed_updates: ['message'],
      drop_pending_updates: true,
    }),
  });
  const json = (await res.json()) as { ok: boolean; description?: string };
  if (!json.ok) throw new Error(`setWebhook failed: ${json.description}`);

  const me = (await (await fetch(`https://api.telegram.org/bot${token}/getMe`)).json()) as { result: { username: string } };
  console.log(`Webhook set. Open https://t.me/${me.result.username} and send /start`);
}

main().catch((e) => { console.error(e.message ?? e); process.exit(1); });
