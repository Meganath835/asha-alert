/**
 * Evening alert. Runs at 6 PM IST (EventBridge), or on demand:
 *   - `npm run evening`            → all ASHAs
 *   - `/tonight` in Telegram       → just that ASHA
 *   - payload { "dryRun": true }   → build everything, send nothing (returns the text)
 *
 * For each ASHA: tomorrow's forecast per village → rank her babies →
 * Hindi voice note (Polly) + numbered text list on Telegram → save the plan
 * so replies like "2 36.4" can be matched to the right baby.
 */
import { PutCommand, QueryCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { db, Person, T } from './shared/db';
import { tomorrowMinTemps, Village } from './shared/forecast';
import { Baby, rankBabies } from './shared/ranking';
import { textList, voiceScript } from './shared/message';
import { speech } from './shared/voice';
import { Lang, local, S, VOICE_LANG } from './shared/i18n';
import { sendMessage, sendVoice } from './shared/telegram';

interface EveningInput {
  ashaId?: string;  // only this ASHA
  dryRun?: boolean; // don't send or save
  lang?: Lang;      // override everyone's language (testing)
}

/** YYYY-MM-DD in India, `offsetDays` from today. */
export function istDate(offsetDays = 0): string {
  return new Date(Date.now() + offsetDays * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

const scanAll = async <X>(table: string) => ((await db.send(new ScanCommand({ TableName: table }))).Items ?? []) as X[];

async function lastReading(babyId: string): Promise<number | undefined> {
  const res = await db.send(new QueryCommand({
    TableName: T.readings,
    KeyConditionExpression: 'babyId = :b',
    ExpressionAttributeValues: { ':b': babyId },
    ScanIndexForward: false,
    Limit: 1,
  }));
  return res.Items?.[0]?.tempC as number | undefined;
}

export async function handler(input: EveningInput = {}) {
  const forDate = istDate(1);
  const [people, villageList, babies] = await Promise.all([
    scanAll<Person>(T.people),
    scanAll<Village>(T.villages),
    scanAll<Baby>(T.babies),
  ]);

  const ashas = people.filter((p) => p.role === 'ASHA' && (!input.ashaId || p.id === input.ashaId));
  const villages = Object.fromEntries(villageList.map((v) => [v.id, v]));
  const forecast = await tomorrowMinTemps(villageList);

  const lastC: Record<string, number | undefined> = {};
  await Promise.all(babies.map(async (b) => { lastC[b.id] = await lastReading(b.id); }));

  const summary: unknown[] = [];
  for (const asha of ashas) {
    try {
      const ranked = rankBabies(babies.filter((b) => b.ashaId === asha.id), forecast, forDate, lastC);
      const lang: Lang = input.lang ?? asha.lang ?? 'hi';
      // The voice is spoken in Hindi or English; Tamil users hear English.
      const voiceLang = VOICE_LANG[lang];
      const script = voiceScript(voiceLang, local(asha, 'name', voiceLang), ranked, villages, forecast);
      const list = textList(lang, ranked, villages, forecast, forDate);

      if (input.dryRun) {
        summary.push({ asha: asha.id, lang, babies: ranked.map((r) => `${r.baby.id}:${r.score}`), script, list });
        continue;
      }
      if (!asha.chatId) {
        console.warn(`${asha.id} has not joined on Telegram yet; skipping`);
        summary.push({ asha: asha.id, skipped: 'not joined' });
        continue;
      }

      const audio = await speech(script, voiceLang);
      await sendVoice(asha.chatId, audio, S[lang].caption(local(asha, 'name', lang)));
      await sendMessage(asha.chatId, list);

      await db.send(new PutCommand({
        TableName: T.plans,
        Item: {
          ashaId: asha.id,
          date: forDate,
          babyIds: ranked.map((r) => r.baby.id),
          sentAt: new Date().toISOString(),
        },
      }));
      summary.push({ asha: asha.id, sent: ranked.length });
    } catch (err) {
      // One ASHA failing must not stop the others.
      console.error(`Evening alert failed for ${asha.id}`, err);
      summary.push({ asha: asha.id, error: String(err) });
    }
  }

  console.log(JSON.stringify({ forDate, forecast, summary }));
  return { forDate, forecast, summary };
}
