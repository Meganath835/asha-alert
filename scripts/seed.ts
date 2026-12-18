/**
 * Loads test data: 3 villages, 2 ASHAs, 1 nurse (ANM), 1 health centre, 8 babies.
 * Baby ages are relative to today, so the day-14-to-42 gap always has babies in it.
 * Safe to run again: it overwrites the same IDs but keeps any linked Telegram chats.
 *   npm run seed
 */
import { readFileSync } from 'fs';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';

const out = JSON.parse(readFileSync('cdk-outputs.json', 'utf8')).AshaAlert;
const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));

const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10);

// Fictional people. Villages use real coordinates in Uttar Pradesh (cold-wave belt).
const people = [
  { id: 'PHC-1', role: 'PHC', name: 'PHC Mahmudabad (Medical Officer)' },
  { id: 'NURSE-1', role: 'NURSE', name: 'ANM Meena Devi', nameHi: 'मीना देवी', phcId: 'PHC-1' },
  { id: 'ASHA-1', role: 'ASHA', name: 'Sunita', nameHi: 'सुनीता', nurseId: 'NURSE-1', phcId: 'PHC-1' },
  { id: 'ASHA-2', role: 'ASHA', name: 'Rekha', nameHi: 'रेखा', nurseId: 'NURSE-1', phcId: 'PHC-1' },
];

const villages = [
  { id: 'V1', name: 'Rampur', nameHi: 'रामपुर', lat: 27.30, lon: 81.12, ashaId: 'ASHA-1' },
  { id: 'V2', name: 'Sonpur', nameHi: 'सोनपुर', lat: 27.57, lon: 81.60, ashaId: 'ASHA-1' },
  { id: 'V3', name: 'Bhagwanpur', nameHi: 'भगवानपुर', lat: 27.13, lon: 81.96, ashaId: 'ASHA-2' },
];

// name = how the baby is referred to (usually "<mother>'s baby" in the first weeks).
const babies = [
  { id: 'B01', mother: 'Pooja', motherHi: 'पूजा', ageDays: 4, weightKg: 2.1, villageId: 'V1', ashaId: 'ASHA-1' },
  { id: 'B02', mother: 'Anjali', motherHi: 'अंजलि', ageDays: 18, weightKg: 2.3, villageId: 'V1', ashaId: 'ASHA-1' },
  { id: 'B03', mother: 'Kavita', motherHi: 'कविता', ageDays: 27, weightKg: 3.0, villageId: 'V2', ashaId: 'ASHA-1' },
  { id: 'B04', mother: 'Neha', motherHi: 'नेहा', ageDays: 35, weightKg: 2.6, villageId: 'V2', ashaId: 'ASHA-1' },
  { id: 'B05', mother: 'Seema', motherHi: 'सीमा', ageDays: 55, weightKg: 3.1, villageId: 'V2', ashaId: 'ASHA-1' },
  { id: 'B06', mother: 'Rani', motherHi: 'रानी', ageDays: 9, weightKg: 1.9, villageId: 'V3', ashaId: 'ASHA-2' },
  { id: 'B07', mother: 'Geeta', motherHi: 'गीता', ageDays: 21, weightKg: 2.8, villageId: 'V3', ashaId: 'ASHA-2' },
  { id: 'B08', mother: 'Mamta', motherHi: 'ममता', ageDays: 40, weightKg: 2.4, villageId: 'V3', ashaId: 'ASHA-2' },
];

async function main() {
  for (const p of people) {
    // Keep chatId if this person already linked their Telegram.
    const existing = await db.send(new GetCommand({ TableName: out.PeopleTable, Key: { id: p.id } }));
    await db.send(new PutCommand({
      TableName: out.PeopleTable,
      Item: { ...p, ...(existing.Item?.chatId ? { chatId: existing.Item.chatId } : {}) },
    }));
  }
  for (const v of villages) await db.send(new PutCommand({ TableName: out.VillagesTable, Item: v }));
  for (const { ageDays, ...b } of babies) {
    await db.send(new PutCommand({ TableName: out.BabiesTable, Item: { ...b, dob: daysAgo(ageDays) } }));
  }
  console.log(`Seeded ${people.length} people, ${villages.length} villages, ${babies.length} babies.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
