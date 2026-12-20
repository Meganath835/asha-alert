/**
 * One-time: creates the Web Push (VAPID) keys and stores them in SSM, so the
 * Lambdas can send phone notifications. Safe to run again: it never replaces
 * existing keys (that would break every phone that already allowed notifications).
 *   npm run setup-push
 */
import * as webpush from 'web-push';
import { GetParameterCommand, PutParameterCommand, SSMClient } from '@aws-sdk/client-ssm';

const NAME = '/asha/vapid';
const ssm = new SSMClient({});

async function main() {
  try {
    await ssm.send(new GetParameterCommand({ Name: NAME }));
    console.log(`${NAME} already exists; keeping it.`);
    return;
  } catch (e) {
    if ((e as Error).name !== 'ParameterNotFound') throw e;
  }
  const keys = webpush.generateVAPIDKeys();
  await ssm.send(new PutParameterCommand({
    Name: NAME,
    Type: 'SecureString',
    Value: JSON.stringify({ ...keys, subject: 'https://github.com/anushka11p/asha-alert' }),
  }));
  console.log(`Created ${NAME}. Phone notifications are on.`);
}
main().catch((e) => { console.error(e); process.exit(1); });
