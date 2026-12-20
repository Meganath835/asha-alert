/**
 * Sends messages to the bot exactly as Telegram would, as if typed in the
 * chat linked to an ASHA. Replies arrive in that Telegram chat.
 *
 *   npm run simulate -- "/tonight" "1 35.0" "36.8"
 *   npm run simulate -- --as=ASHA-3 "36.1"
 *   npm run simulate -- --test-escalation      (cold → nurse → closed, ~3 min)
 *   npm run simulate -- --test-level3          (cold → nurse → health centre → unresolved, ~11 min)
 *   npm run simulate -- --test-edge            (happy path, 35.5 boundary, two cold babies, security, ~1 min)
 *   npm run simulate -- --dup "1 36.9"         (send twice with one update id, like a Telegram retry)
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

  // --dup: send every message twice with the same update id, like a Telegram retry.
  const dup = args.includes('--dup');
  const send = async (text: string) => {
    if (dup) { await post(text, updateId); await post(text, updateId++); return; }
    await post(text, updateId++);
  };
  const post = async (text: string, id: number) => {
    const res = await fetch(out.WebhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': webhookSecret(token) },
      body: JSON.stringify({
        update_id: id,
        message: { message_id: id, date: Math.floor(Date.now() / 1000), chat: { id: chatId, type: 'private' }, from: { id: chatId, is_bot: false, first_name: 'Simulator' }, text },
      }),
    });
    console.log(`→ ${text.padEnd(16)} HTTP ${res.status}`);
    await sleep(2);
  };

  if (args.includes('--test-level3')) return testLevel3(send, as);
  if (args.includes('--test-edge')) return testEdge(send, as, token);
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

/**
 * Full path, ~11 min with test waits: cold → nurse → health centre → unresolved,
 * then a late safe reading must still close it (workflow already finished).
 */
async function testLevel3(send: (t: string) => Promise<void>, as: string) {
  const [w1, w2, w3] = (process.env.WAITS ?? '2,3,5').split(',').map(Number);
  const alertsTable = await alertTableName();
  const plan = (await db.send(new QueryCommand({
    TableName: await planTableName(), KeyConditionExpression: 'ashaId = :a',
    ExpressionAttributeValues: { ':a': as }, ScanIndexForward: false, Limit: 1,
  }))).Items?.[0];
  const babyId = plan!.babyIds[3] ?? plan!.babyIds[0];
  const idx = plan!.babyIds.indexOf(babyId) + 1;
  const latest = async () => (await db.send(new QueryCommand({
    TableName: alertsTable, IndexName: 'byBaby', KeyConditionExpression: 'babyId = :b',
    ExpressionAttributeValues: { ':b': babyId }, ScanIndexForward: false, Limit: 1,
  }))).Items?.[0];
  const check = (label: string, ok: boolean, detail = '') => console.log(`${ok ? '✅ PASS' : '❌ FAIL'}  ${label} ${detail}`);

  await send(`${idx} 34.8`);
  await sleep((w1 + w2) * 60 + 30);
  let a = await latest();
  check('level 3: health centre alerted', a?.level === 3 && a?.notified?.includes('PHC-1'), `(level ${a?.level}, notified ${JSON.stringify(a?.notified)})`);
  await sleep(w3 * 60 + 20);
  a = await latest();
  check('after level 3: still OPEN (unresolved warning sent)', a?.status === 'OPEN', `(${a?.status})`);
  await send('36.6');
  await sleep(6);
  a = await latest();
  check('late safe reading closes it (workflow already ended)', a?.status === 'CLOSED', `(${a?.status})`);
}

/** Phase 5 edge cases, ~1 min. */
async function testEdge(send: (t: string) => Promise<void>, as: string, token: string) {
  const check = (label: string, ok: boolean, detail = '') => console.log(`${ok ? '✅ PASS' : '❌ FAIL'}  ${label} ${detail}`);
  const alertsTable = await alertTableName();
  const plansTable = await planTableName();
  const plan = async () => (await db.send(new QueryCommand({
    TableName: plansTable, KeyConditionExpression: 'ashaId = :a',
    ExpressionAttributeValues: { ':a': as }, ScanIndexForward: false, Limit: 1,
  }))).Items?.[0];
  const latest = async (babyId: string) => (await db.send(new QueryCommand({
    TableName: alertsTable, IndexName: 'byBaby', KeyConditionExpression: 'babyId = :b',
    ExpressionAttributeValues: { ':b': babyId }, ScanIndexForward: false, Limit: 1,
  }))).Items?.[0];
  const isOpen = async (b: string) => (await latest(b))?.status === 'OPEN';

  console.log('\n— Happy path: fresh list, every baby normal, in order');
  await send('/tonight');
  await sleep(8);
  const ids = (await plan())!.babyIds as string[];
  for (const t of ['36.8', '36.9', '37.0', '36.6'].slice(0, ids.length)) await send(t);
  let p = await plan();
  check('every baby has a reading', ids.every((id) => p!.readings?.[id] !== undefined), JSON.stringify(p!.readings));
  check('no alerts opened', !(await Promise.all(ids.map(isOpen))).some(Boolean));
  await send('36.7'); // list complete → "send the number too"

  console.log('\n— Boundary: exactly 35.5 °C is "slightly cold", not an emergency');
  const before = (await latest(ids[0]))?.id;
  await send('1 35.5');
  await sleep(3);
  check('35.5 does not open an alert', (await latest(ids[0]))?.id === before);

  console.log('\n— Two cold babies at once');
  await send('1 35.0');
  await send('2 35.1');
  await sleep(4);
  check('both alerts open', (await isOpen(ids[0])) && (await isOpen(ids[1])));
  await send('36.8'); // ambiguous → bot asks which baby
  await sleep(3);
  check('bare number did not close either', (await isOpen(ids[0])) && (await isOpen(ids[1])));
  await send('1 36.8');
  await send('2 36.9');
  await sleep(6);
  check('both closed with numbered replies', !(await isOpen(ids[0])) && !(await isOpen(ids[1])));

  console.log('\n— Security');
  const raw = (headers: Record<string, string>, chatId: number) => fetch(out.WebhookUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ update_id: Date.now(), message: { message_id: 1, date: 0, chat: { id: chatId, type: 'private' }, text: '35.0' } }),
  }).then((r) => r.status);
  check('request without Telegram secret is rejected', (await raw({}, 1)) === 401);
  check('unknown sender handled without crashing', (await raw({ 'x-telegram-bot-api-secret-token': webhookSecret(token) }, 1)) === 200);
}

async function tableName(part: string) {
  const { DynamoDBClient: C, ListTablesCommand } = await import('@aws-sdk/client-dynamodb');
  const names = (await new C({}).send(new ListTablesCommand({}))).TableNames ?? [];
  return names.find((n) => n.startsWith(`AshaAlert-${part}`))!;
}
const alertTableName = () => tableName('Alerts');
const planTableName = () => tableName('Plans');

main().catch((e) => { console.error(e.message ?? e); process.exit(1); });
