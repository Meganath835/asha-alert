/**
 * Loads test data: 4 villages, 3 ASHAs (2 Hindi, 1 Tamil), 1 nurse (ANM), 1 health centre, 10 babies.
 * Baby ages are relative to today, so the day-14-to-42 gap always has babies in it.
 * Safe to run again: it overwrites the same IDs but keeps any linked Telegram chats.
 *   npm run seed
 */
import { readFileSync } from 'fs';
import { randomBytes } from 'crypto';
import { hashPin } from '../src/shared/auth';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';

const out = JSON.parse(readFileSync('cdk-outputs.json', 'utf8')).AshaAlert;
const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));

const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10);

// Fictional people. Villages use real coordinates: Uttar Pradesh (cold-wave belt)
// and the Nilgiris in Tamil Nadu (winter frost). Names in English, Hindi and Tamil.
const people = [
  { id: 'PHC-1', role: 'PHC', name: 'PHC Mahmudabad', nameHi: 'पीएचसी महमूदाबाद', nameTa: 'மஹ்முதாபாத் ஆ.சு.நி.' },
  { id: 'NURSE-1', role: 'NURSE', name: 'Meena Devi', nameHi: 'मीना देवी', nameTa: 'மீனா தேவி', phcId: 'PHC-1' },
  { id: 'ASHA-1', role: 'ASHA', name: 'Sunita', nameHi: 'सुनीता', nameTa: 'சுனிதா', lang: 'hi', nurseId: 'NURSE-1', phcId: 'PHC-1' },
  { id: 'ASHA-2', role: 'ASHA', name: 'Rekha', nameHi: 'रेखा', nameTa: 'ரேகா', lang: 'hi', nurseId: 'NURSE-1', phcId: 'PHC-1' },
  { id: 'ASHA-3', role: 'ASHA', name: 'Lakshmi', nameHi: 'लक्ष्मी', nameTa: 'லட்சுமி', lang: 'ta', nurseId: 'NURSE-1', phcId: 'PHC-1' },
];

// Demo sign-in: mobile number + PIN for each person.
const LOGINS: Record<string, { phone: string; pin: string }> = {
  'ASHA-1': { phone: '9000000001', pin: '1111' },
  'ASHA-2': { phone: '9000000002', pin: '2222' },
  'ASHA-3': { phone: '9000000003', pin: '3333' },
  'NURSE-1': { phone: '9000000004', pin: '4444' },
  'PHC-1': { phone: '9000000005', pin: '5555' },
};

const villages = [
  { id: 'V1', name: 'Rampur', nameHi: 'रामपुर', nameTa: 'ராம்பூர்', lat: 27.30, lon: 81.12, ashaId: 'ASHA-1' },
  { id: 'V2', name: 'Sonpur', nameHi: 'सोनपुर', nameTa: 'சோன்பூர்', lat: 27.57, lon: 81.60, ashaId: 'ASHA-1' },
  { id: 'V3', name: 'Bhagwanpur', nameHi: 'भगवानपुर', nameTa: 'பகவான்பூர்', lat: 27.13, lon: 81.96, ashaId: 'ASHA-2' },
  { id: 'V4', name: 'Thalaikundha', nameHi: 'तलैकुंधा', nameTa: 'தலைகுந்தா', lat: 11.39, lon: 76.66, ashaId: 'ASHA-3' },
];

// Babies are referred to as "<mother>'s baby" in the first weeks.
const babies = [
  { id: 'B01', mother: 'Pooja', motherHi: 'पूजा', motherTa: 'பூஜா', ageDays: 4, weightKg: 2.1, villageId: 'V1', ashaId: 'ASHA-1' },
  { id: 'B02', mother: 'Anjali', motherHi: 'अंजलि', motherTa: 'அஞ்சலி', ageDays: 18, weightKg: 2.3, villageId: 'V1', ashaId: 'ASHA-1' },
  { id: 'B03', mother: 'Kavita', motherHi: 'कविता', motherTa: 'கவிதா', ageDays: 27, weightKg: 3.0, villageId: 'V2', ashaId: 'ASHA-1' },
  { id: 'B04', mother: 'Neha', motherHi: 'नेहा', motherTa: 'நேஹா', ageDays: 35, weightKg: 2.6, villageId: 'V2', ashaId: 'ASHA-1' },
  { id: 'B05', mother: 'Seema', motherHi: 'सीमा', motherTa: 'சீமா', ageDays: 55, weightKg: 3.1, villageId: 'V2', ashaId: 'ASHA-1' },
  { id: 'B06', mother: 'Rani', motherHi: 'रानी', motherTa: 'ராணி', ageDays: 9, weightKg: 1.9, villageId: 'V3', ashaId: 'ASHA-2' },
  { id: 'B07', mother: 'Geeta', motherHi: 'गीता', motherTa: 'கீதா', ageDays: 21, weightKg: 2.8, villageId: 'V3', ashaId: 'ASHA-2' },
  { id: 'B08', mother: 'Mamta', motherHi: 'ममता', motherTa: 'மம்தா', ageDays: 40, weightKg: 2.4, villageId: 'V3', ashaId: 'ASHA-2' },
  { id: 'B09', mother: 'Selvi', motherHi: 'सेल्वी', motherTa: 'செல்வி', ageDays: 6, weightKg: 2.2, villageId: 'V4', ashaId: 'ASHA-3' },
  { id: 'B10', mother: 'Kavitha', motherHi: 'कविता', motherTa: 'கவிதா', ageDays: 24, weightKg: 2.7, villageId: 'V4', ashaId: 'ASHA-3' },
];

async function main() {
  for (const p of people) {
    // Keep the linked Telegram chat and any language chosen with /lang.
    const existing = (await db.send(new GetCommand({ TableName: out.PeopleTable, Key: { id: p.id } }))).Item;
    await db.send(new PutCommand({
      TableName: out.PeopleTable,
      Item: {
        ...p,
        ...(existing?.chatId ? { chatId: existing.chatId, joinedAt: existing.joinedAt } : {}),
        ...(existing?.lang ? { lang: existing.lang } : {}),
        // Personal link for the web page. Kept if it exists so links already sent still work.
        linkToken: existing?.linkToken ?? randomBytes(18).toString('base64url'),
        // Demo sign-in (fictional numbers, never called or messaged): see LOGINS below.
        ...(() => { const l = LOGINS[p.id]; if (!l) return {}; const h = hashPin(l.pin); return { phone: l.phone, pinHash: h.hash, pinSalt: h.salt, pinFails: 0 }; })(),
        ...(existing?.pushSubs ? { pushSubs: existing.pushSubs } : {}),
      },
    }));
  }
  for (const v of villages) await db.send(new PutCommand({ TableName: out.VillagesTable, Item: v }));
  for (const { ageDays, ...b } of babies) {
    await db.send(new PutCommand({ TableName: out.BabiesTable, Item: { ...b, dob: daysAgo(ageDays) } }));
  }
  console.log(`Seeded ${people.length} people, ${villages.length} villages, ${babies.length} babies.`);
  console.log('Personal links: npm run links');
}

main().catch((e) => { console.error(e); process.exit(1); });
