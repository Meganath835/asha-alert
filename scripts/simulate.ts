/**
 * Sends messages to the bot exactly as Telegram would, as if typed in the
 * chat linked to an ASHA. Replies arrive in that Telegram chat.
 *
 *   npm run simulate -- "/tonight" "1 35.0" "36.8"
 *   npm run simulate -- --as=ASHA-3 "36.1"
 *   npm run simulate -- --test-escalation      (full scripted test, ~3 min)
 */
import { readFileSync } from 'fs';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { TOKEN_PARAM } from '../lib/asha-stack';
import { webhookSecret } from '../src/shared/telegram';

const out = JSON.parse(readFileSync('cdk-outputs.json', 'utf8')).AshaAlert;
const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const sleep = (s: number) => new Promise((r) => setTimeout(r, s * 1000));
let updateId = Date.now();

async function main() {
  const args = process.argv.slice(2);
  const as = args.find((a) => a.startsWith('--as='))?.split('=')[1] ?? 'ASHA-1';
  const token = (await new SSMClient({}).send(new GetParameterCommand({ Name: TOKEN_PARAM, WithDecryption: true }))).Parameter!.Value!;
  const person = (await db.send(new GetCommand({ TableName: out.PeopleTable, Key: { id: as } }))).Item;
  if (!person?.chatId) throw new Error(`${as} has not joined on Telegram yet (send /join ${as} in the bot first)`);
  const chatId = Number(person.chatId);

  const send = async (text: string) => {
    const res = await fetch(out.WebhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': webhookSecret(token) },
      body: JSON.stringify({
        update_id: updateId++,
        message: { message_id: updateId, date: Math.floor(Date.now() / 1000), chat: { id: chatId, type: 'private' }, from: { id: chatId, is_bot: false, first_name: 'Simulator' }, text },
      }),
    });
    console.log(`→ ${text.padEnd(16)} HTTP ${res.status}`);
    await sleep(2);
  };

  if (!args.includes('--test-escalation')) {
    for (const t of args.filter((a) => !a.startsWith('--'))) await send(t);
    return;
  }

  // ---------- Scripted end-to-end test ----------
  const alertsTable = await alertTableName();
  const latestAlert = async (babyId: string) => (await db.send(new QueryCommand({
    TableName: alertsTable, IndexName: 'byBaby', KeyConditionExpression: 'babyId = :b',
    ExpressionAttributeValues: { ':b': babyId }, ScanIndexForward: false, Limit: 1,
  }))).Items?.[0];
  const check = (label: string, ok: boolean, detail = '') => console.log(`${ok ? '✅ PASS' : '❌ FAIL'}  ${label} ${detail}`);

  console.log('\n— Setup: link nurse + health centre to this chat, fresh list');
  await send('/join NURSE-1');
  await send('/join PHC-1');
  await send('/tonight');
  await sleep(8);
  const plan = (await db.send(new QueryCommand({
    TableName: await planTableName(), KeyConditionExpression: 'ashaId = :a',
    ExpressionAttributeValues: { ':a': as }, ScanIndexForward: false, Limit: 1,
  }))).Items?.[0];
  const [b1, b2] = plan!.babyIds as string[];

  console.log('\n— Test 1: parser edge cases');
  await send('hello');      // → "send only the temperature"
  await send('25');         // → "doesn't look like a temperature"
  await send('3 97.5');     // → °F converted, 36.4 °C, slightly cold

  console.log('\n— Test 2: cold baby, warmed up before the nurse is needed');
  await send('1 35.0');
  await sleep(6);
  let a = await latestAlert(b1);
  check('alert opened at level 1', a?.status === 'OPEN' && a?.level === 1, `(${a?.status}, level ${a?.level})`);
  check('workflow waiting (token saved)', !!a?.token);
  await send('36.8');       // bare number → goes to the baby with the open alert
  await sleep(6);
  a = await latestAlert(b1);
  check('alert closed by safe reading', a?.status === 'CLOSED', `(${a?.status}, level ${a?.level})`);

  console.log('\n— Test 3: no safe reading → nurse is alerted');
  await send('2 35.2');
  await send('35.4');       // still cold → stays open
  const wait = Number((process.env.WAIT1 ?? '2')) * 60 + 25;
  console.log(`  waiting ${wait}s for the ASHA wait to time out…`);
  await sleep(wait);
  a = await latestAlert(b2);
  check('escalated to nurse (level 2)', a?.status === 'OPEN' && a?.level === 2, `(${a?.status}, level ${a?.level}, notified ${JSON.stringify(a?.notified)})`);
  await send('36.6');
  await sleep(6);
  a = await latestAlert(b2);
  check('closed after nurse level', a?.status === 'CLOSED', `(${a?.status})`);
}

async function tableName(part: string) {
  const { DynamoDBClient: C, ListTablesCommand } = await import('@aws-sdk/client-dynamodb');
  const names = (await new C({}).send(new ListTablesCommand({}))).TableNames ?? [];
  return names.find((n) => n.startsWith(`AshaAlert-${part}`))!;
}
const alertTableName = () => tableName('Alerts');
const planTableName = () => tableName('Plans');

main().catch((e) => { console.error(e.message ?? e); process.exit(1); });
