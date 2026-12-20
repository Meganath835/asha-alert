/**
 * Demo mode for recording and judging.
 *   npm run setup-demo          → turns it on (or keeps the current key) and prints the demo link
 *   npm run setup-demo -- off   → turns it off; the demo page and its buttons stop working
 *
 * The demo page shows everyone's personal link as a QR code and can trigger the
 * 6 PM list and the noon check, so keep the demo link private and turn it off after.
 */
import { readFileSync } from 'fs';
import { randomBytes } from 'crypto';
import { DeleteParameterCommand, GetParameterCommand, PutParameterCommand, SSMClient } from '@aws-sdk/client-ssm';

const NAME = '/asha/demo';
const ssm = new SSMClient({});

async function main() {
  if (process.argv.includes('off')) {
    await ssm.send(new DeleteParameterCommand({ Name: NAME })).catch(() => undefined);
    console.log('Demo mode is off (it takes up to a minute to stop working).');
    return;
  }
  let key: string;
  try {
    key = (await ssm.send(new GetParameterCommand({ Name: NAME, WithDecryption: true }))).Parameter!.Value!;
  } catch (e) {
    if ((e as Error).name !== 'ParameterNotFound') throw e;
    key = randomBytes(18).toString('base64url');
    await ssm.send(new PutParameterCommand({ Name: NAME, Type: 'SecureString', Value: key }));
  }
  const url = JSON.parse(readFileSync('cdk-outputs.json', 'utf8')).AshaAlert.WebUrl.replace(/\/$/, '');
  console.log('Demo mode is on. Open this on the laptop (keep it private):\n');
  console.log(`${url}/demo?k=${key}\n`);
  console.log('Turn it off after judging: npm run setup-demo -- off');
}
main().catch((e) => { console.error(e.message ?? e); process.exit(1); });
