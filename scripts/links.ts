/**
 * Prints each person's personal link to the web page. Send each person only
 * their own link: anyone holding it can act as that person.
 *   npm run links
 */
import { readFileSync } from 'fs';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, ScanCommand } from '@aws-sdk/lib-dynamodb';

const out = JSON.parse(readFileSync('cdk-outputs.json', 'utf8')).AshaAlert;
const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));

async function main() {
  const people = (await db.send(new ScanCommand({ TableName: out.PeopleTable }))).Items ?? [];
  for (const p of people.sort((a, b) => String(a.id).localeCompare(String(b.id)))) {
    if (!p.linkToken) { console.log(`${p.id}: no link yet, run npm run seed`); continue; }
    console.log(`${String(p.id).padEnd(8)} ${String(p.role).padEnd(5)} ${String(p.name).padEnd(16)} ${out.WebUrl}?t=${p.linkToken}`);
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
