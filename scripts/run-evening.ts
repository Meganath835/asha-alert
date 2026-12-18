/**
 * Runs the evening alert now instead of waiting for 6 PM.
 *   npm run evening            → sends to all ASHAs who have joined
 *   npm run evening -- --dry   → only prints the ranking and Hindi script
 */
import { readFileSync } from 'fs';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';

async function main() {
  const fn = JSON.parse(readFileSync('cdk-outputs.json', 'utf8')).AshaAlert.EveningFunction;
  const dryRun = process.argv.includes('--dry');
  const lang = process.argv.find((a) => a.startsWith('--lang='))?.split('=')[1]; // e.g. --lang=ta
  const res = await new LambdaClient({}).send(new InvokeCommand({
    FunctionName: fn,
    Payload: Buffer.from(JSON.stringify({ dryRun, lang })),
  }));
  const body = Buffer.from(res.Payload ?? []).toString();
  if (res.FunctionError) throw new Error(body);
  console.log(JSON.stringify(JSON.parse(body), null, 2));
}

main().catch((e) => { console.error(e.message ?? e); process.exit(1); });
