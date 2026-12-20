/**
 * The web page and its API, served from one Lambda function URL (one origin,
 * so notifications and the service worker work without CORS).
 *
 * Every API call carries the person's secret link token (header x-token).
 * The page reads it from the personal link (?t=...) once and keeps it.
 *
 *   GET  /                       the page (index.html, sw.js, manifest, icon)
 *   GET  /api/me                 who am I, my role, the push key
 *   POST /api/lang               { lang }
 *   POST /api/push               { subscription }  → phone notifications on
 *   GET  /api/tonight            ASHA: tonight's ranked list with open alerts
 *   GET  /api/tonight/audio      ASHA: tonight's voice note (Polly, mp3)
 *   POST /api/check              ASHA: { babyId, observation?, tempC?, signs? }
 *   POST /api/voice              ASHA: { audio (base64), mime } or { text }
 *   GET  /api/alerts             open + recently closed alerts with timeline
 *   POST /api/alerts/:id/action  nurse / health centre: { action: GOING | RESOLVED }
 */
import { readFileSync } from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import type { LambdaFunctionURLEvent, LambdaFunctionURLResult } from 'aws-lambda';
import { QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { GetTranscriptionJobCommand, StartTranscriptionJobCommand, TranscribeClient, LanguageCode, MediaFormat } from '@aws-sdk/client-transcribe';
import { db, Person, T } from './shared/db';
import { Lang, local, toLang } from './shared/i18n';
import { Alert, babyLabel, getBaby, getPerson, getVillage, langOf, openAlertForBaby } from './shared/alerts';
import { allPeople, MUST_CHECK, nurseCalling } from './shared/checkin';
import { demoAllowed, demoState, resetDemo } from './shared/demo';
import { runCheckin, runEvening } from './shared/triggers';
import { login } from './shared/auth';
import { latestPlan, recordCheck, supervisorAction } from './shared/escalation';
import { addSubscription, getVapid, removeEndpoint } from './shared/push';
import { Baby, rankBabies } from './shared/ranking';
import { parseReading } from './shared/thermo';
import { isDangerSign, Observation } from './shared/signs';
import { analyzeNote, effectiveSigns, AgentTools, ListBaby } from './shared/agent';
import { speech } from './shared/voice';
import type { VillageForecast } from './shared/forecast';

const s3 = new S3Client({});
const transcribe = new TranscribeClient({});
const PUBLIC_DIR = process.env.PUBLIC_DIR ?? path.join(__dirname, 'public');

type Res = LambdaFunctionURLResult;
const json = (status: number, body: unknown): Res => ({
  statusCode: status,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  body: JSON.stringify(body),
});

const STATIC: Record<string, [string, string]> = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/sw.js': ['sw.js', 'text/javascript; charset=utf-8'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
  '/demo': ['demo.html', 'text/html; charset=utf-8'],
  '/icon-192.png': ['icon-192.png', 'image/png'],
  '/icon-512.png': ['icon-512.png', 'image/png'],
  '/apple-touch-icon.png': ['apple-touch-icon.png', 'image/png'],
};

export async function handler(event: LambdaFunctionURLEvent): Promise<Res> {
  const method = event.requestContext.http.method;
  const p = event.rawPath;
  try {
    if (method === 'GET' && STATIC[p]) {
      const [file, type] = STATIC[p];
      const binary = type.startsWith('image/png');
      const data = readFileSync(path.join(PUBLIC_DIR, file));
      return {
        statusCode: 200,
        headers: { 'content-type': type, 'cache-control': p === '/sw.js' ? 'no-cache' : binary ? 'max-age=86400' : 'max-age=60' },
        body: binary ? data.toString('base64') : data.toString('utf8'),
        isBase64Encoded: binary,
      };
    }
    if (!p.startsWith('/api/')) return { statusCode: 404, body: 'not found' };

    // ---- Demo controls: only with the demo key, and only while demo mode is on ----
    if (p.startsWith('/api/demo/')) {
      if (!(await demoAllowed(event.headers['x-demo-key']))) return json(403, { error: 'Demo mode is off or the key is wrong' });
      if (method === 'GET' && p === '/api/demo/state') return json(200, await demoState());
      if (method === 'POST' && p === '/api/demo/reset') return json(200, await resetDemo());
      return json(404, { error: 'not found' });
    }

    // ---- Sign-in: mobile number + PIN → session token kept on the phone ----
    if (method === 'POST' && p === '/api/login') {
      const r = await login(parseBody(event).phone, parseBody(event).pin);
      return json(r.ok ? 200 : r.error === 'BAD_INPUT' ? 400 : r.error === 'LOCKED' ? 429 : 401, r);
    }

    const me = await personForToken(event.headers['x-token']);
    if (!me) return json(401, { error: 'Unknown link. Ask your supervisor for your personal link.' });
    const body = parseBody(event);

    if (method === 'GET' && p === '/api/me') {
      const vapid = await getVapid();
      return json(200, {
        id: me.id, role: me.role, name: local(me, 'name', langOf(me)), lang: langOf(me),
        vapidPublicKey: vapid?.publicKey, pushOn: Boolean(me.pushSubs?.length),
      });
    }
    if (method === 'POST' && p === '/api/lang') {
      const lang = toLang(String(body.lang));
      await db.send(new UpdateCommand({ TableName: T.people, Key: { id: me.id }, UpdateExpression: 'SET lang = :l', ExpressionAttributeValues: { ':l': lang } }));
      return json(200, { lang });
    }
    if (method === 'POST' && p === '/api/push') {
      const sub = body.subscription as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
      if (!sub?.endpoint?.startsWith('https://') || !sub.keys?.p256dh || !sub.keys.auth) return json(400, { error: 'bad subscription' });
      // One phone, one person: if someone else signed in on this phone before, it stops getting their alerts.
      await removeEndpoint(sub.endpoint, (await allPeople()).filter((x) => x.id !== me.id));
      await addSubscription(me, sub as never);
      return json(200, { ok: true });
    }
    if (method === 'POST' && p === '/api/signout') {
      const endpoint = String(body.endpoint ?? '');
      if (endpoint) await removeEndpoint(endpoint, [me]);
      return json(200, { ok: true });
    }
    if (method === 'GET' && p === '/api/alerts') return json(200, await alertsFor(me));
    const call = p.match(/^\/api\/unchecked\/([A-Za-z0-9_-]{1,40})\/([A-Za-z0-9_-]{1,40})\/calling$/);
    // The nurse or health centre can start the day's jobs now (they also run by themselves).
    if (method === 'POST' && (p === '/api/run/list' || p === '/api/run/check' || p === '/api/run/escalate')) {
      if (me.role === 'ASHA') return json(403, { error: 'Only a nurse or health centre can do this' });
      if (p === '/api/run/list') return json(200, await runEvening());
      return json(200, await runCheckin(p === '/api/run/check' ? 'NUDGE' : 'ESCALATE'));
    }
    if (method === 'POST' && call) {
      if (me.role === 'ASHA') return json(403, { error: 'Only a nurse or health centre can do this' });
      return json(200, await nurseCalling(me, call[1], call[2]));
    }
    const act = p.match(/^\/api\/alerts\/([0-9a-f-]{36})\/action$/);
    if (method === 'POST' && act) {
      const action = body.action === 'RESOLVED' ? 'RESOLVED' : body.action === 'GOING' ? 'GOING' : undefined;
      if (!action) return json(400, { error: 'action must be GOING or RESOLVED' });
      if (me.role === 'ASHA') return json(403, { error: 'Only a nurse or health centre can do this' });
      return json(200, await supervisorAction(me, act[1], action));
    }

    // ---- ASHA only below ----
    if (me.role !== 'ASHA') return json(403, { error: 'ASHA only' });
    if (method === 'GET' && p === '/api/tonight') return json(200, await tonight(me));
    if (method === 'GET' && p === '/api/tonight/audio') {
      const plan = await latestPlan(me.id);
      if (!plan?.script) return json(404, { error: 'No voice note yet' });
      const mp3 = await speech(plan.script, plan.scriptLang ?? 'hi');
      return { statusCode: 200, headers: { 'content-type': 'audio/mpeg', 'cache-control': 'max-age=3600' }, body: Buffer.from(mp3).toString('base64'), isBase64Encoded: true };
    }
    if (method === 'POST' && p === '/api/check') return json(200, await check(me, body));
    if (method === 'POST' && p === '/api/voice') return json(200, await voice(me, body));
    return json(404, { error: 'not found' });
  } catch (err) {
    console.error('web error', p, err);
    return json(500, { error: 'Something went wrong. Please try again.' });
  }
}

function parseBody(event: LambdaFunctionURLEvent): Record<string, unknown> {
  if (!event.body) return {};
  const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString() : event.body;
  try { return JSON.parse(raw); } catch { return {}; }
}

async function personForToken(token?: string): Promise<Person | undefined> {
  if (!token || !/^[A-Za-z0-9_-]{16,64}$/.test(token)) return undefined;
  try {
    const res = await db.send(new QueryCommand({
      TableName: T.people, IndexName: 'byToken',
      KeyConditionExpression: 'linkToken = :t', ExpressionAttributeValues: { ':t': token }, Limit: 1,
    }));
    return res.Items?.[0] as Person | undefined;
  } catch (e) {
    // Right after a deploy DynamoDB may still be building the index ("backfilling").
    // The People table is small, so look the token up directly until it's ready.
    if ((e as Error).name !== 'ValidationException') throw e;
    return (await allPeople()).find((p) => p.linkToken === token);
  }
}

// ---------- ASHA: tonight's list ----------

async function tonight(me: Person) {
  const lang = langOf(me);
  const plan = await latestPlan(me.id);
  if (!plan?.babyIds?.length) return { date: null, babies: [] };
  const babies = (await Promise.all(plan.babyIds.map(getBaby))).filter(Boolean) as Baby[];
  const villages = Object.fromEntries((await Promise.all([...new Set(babies.map((b) => b.villageId))].map(getVillage)))
    .filter(Boolean).map((v) => [v!.id, v!]));
  const forecast = (plan.forecast ?? {}) as Record<string, VillageForecast>;
  const reasons = Object.fromEntries(rankBabies(babies, forecast, plan.date).map((r) => [r.baby.id, r.reasons]));

  const cards = await Promise.all(babies.map(async (b, i) => {
    const alert = await openAlertForBaby(b.id);
    return {
      n: i + 1,
      id: b.id,
      label: babyLabel(b, lang),
      village: local(villages[b.villageId], 'name', lang),
      minC: forecast[b.villageId]?.minC ?? null,
      level: forecast[b.villageId]?.level ?? 'UNKNOWN',
      ageDays: Math.round((Date.parse(plan.date) - Date.parse(b.dob)) / 86_400_000),
      weightKg: b.weightKg,
      reasons: reasons[b.id] ?? [],
      last: plan.readings?.[b.id] ?? null,
      unchecked: Boolean(plan.unchecked?.[b.id]) && plan.readings?.[b.id] === undefined && !alert,
      alert: alert ? alertSummary(alert) : null,
    };
  }));
  return { date: plan.date, hasVoice: Boolean(plan.script), babies: cards };
}

const alertSummary = (a: Alert) => ({
  id: a.id, level: a.level, startedAs: a.startedAs, deadline: a.deadline ?? null,
  lastTempC: a.lastTempC ?? null, signs: a.signs ?? [], goingBy: a.goingBy ?? null, createdAt: a.createdAt,
});

// ---------- ASHA: one tap / temperature ----------

async function check(me: Person, body: Record<string, unknown>) {
  const babyId = String(body.babyId ?? '');
  const observation = (['WARM', 'COLD_TOUCH', 'VERY_COLD'] as const).find((o) => o === body.observation) as Observation | undefined;
  let tempC: number | undefined;
  let fahrenheit: number | undefined;
  if (body.temp !== undefined && body.temp !== '') {
    const parsed = parseReading(String(body.temp));
    if (!parsed.ok) return { error: 'temperature', reason: parsed.reason };
    tempC = parsed.value.tempC;
    fahrenheit = parsed.value.fahrenheit;
  }
  const signs = Array.isArray(body.signs) ? body.signs.map(String).filter(isDangerSign) : [];
  if (!observation && tempC === undefined && !signs.length) return { error: 'empty' };
  const r = await recordCheck({ asha: me, babyId, tempC, fahrenheit, observation, signs, source: 'tap' });
  return { ...r, tempC };
}

// ---------- ASHA: voice note → agent ----------

async function voice(me: Person, body: Record<string, unknown>) {
  let transcript = typeof body.text === 'string' ? body.text.trim() : '';
  if (!transcript && typeof body.audio === 'string') transcript = await transcribeAudio(me, body.audio, String(body.mime ?? 'audio/webm'));
  if (!transcript) return { error: 'empty', transcript };

  const lang = langOf(me);
  const plan = await latestPlan(me.id);
  const tools: AgentTools = {
    tonightList: async () => {
      const babies = (await Promise.all((plan?.babyIds ?? []).map(getBaby))).filter(Boolean) as Baby[];
      return Promise.all(babies.map(async (b, i): Promise<ListBaby> => {
        const v = await getVillage(b.villageId);
        const open = await openAlertForBaby(b.id);
        return {
          n: i + 1, babyId: b.id, mother: b.mother,
          otherNames: [b.motherHi, b.motherTa].filter(Boolean) as string[],
          village: v?.name ?? b.villageId,
          ageDays: Math.round((Date.now() - Date.parse(b.dob)) / 86_400_000), weightKg: b.weightKg,
          openAlert: open ? { level: open.level, signs: open.signs ?? [], lastTempC: open.lastTempC } : undefined,
        };
      }));
    },
    babyHistory: async (babyId) => {
      const b = await getBaby(babyId);
      if (!b || b.ashaId !== me.id) throw new Error('Not on this list');
      const res = await db.send(new QueryCommand({
        TableName: T.readings, KeyConditionExpression: 'babyId = :b', ExpressionAttributeValues: { ':b': babyId },
        ScanIndexForward: false, Limit: 5,
      }));
      return { readings: (res.Items ?? []).map((x) => ({ at: x.ts, tempC: x.tempC, observation: x.observation, signs: x.signs })) };
    },
  };

  const agent = await analyzeNote(transcript, tools);
  console.log(JSON.stringify({ voice: me.id, transcript, findings: agent.findings, error: agent.error, calls: agent.toolCalls }));

  const results = [];
  const unmatched = [];
  for (const f of agent.findings) {
    const signs = effectiveSigns(f);
    if (!f.babyId) { if (signs.length || f.tempC !== undefined) unmatched.push({ signs, tempC: f.tempC }); continue; }
    if (!signs.length && f.tempC === undefined) continue; // nothing to act on
    const r = await recordCheck({
      asha: me, babyId: f.babyId, tempC: f.tempC, signs, source: 'voice', note: transcript,
      handoverHi: f.handoverHi, handoverEn: f.handoverEn, canClose: false, // the agent can never close an alert
    });
    results.push({ babyId: f.babyId, signs, unsureSigns: f.unsureSigns, tempC: f.tempC, handover: lang === 'en' ? f.handoverEn : f.handoverHi, ...r });
  }
  return {
    transcript,
    results,
    unmatched, // signs heard but baby unclear: the page asks her to pick the baby (one tap)
    question: lang === 'en' ? agent.questionEn : agent.questionHi,
    error: agent.error,
  };
}

async function transcribeAudio(me: Person, b64: string, mime: string): Promise<string> {
  const bucket = process.env.VOICE_BUCKET!;
  const audio = Buffer.from(b64, 'base64');
  if (audio.length < 1000 || audio.length > 4_000_000) throw new Error(`audio size ${audio.length}`);
  const format: MediaFormat = mime.includes('mp4') || mime.includes('m4a') ? 'mp4' : mime.includes('ogg') ? 'ogg' : mime.includes('wav') ? 'wav' : 'webm';
  const id = `${me.id}-${randomUUID()}`;
  const key = `voice/${id}.${format}`;
  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: audio, ContentType: mime }));

  const options: LanguageCode[] = langOf(me) === 'ta' ? ['ta-IN', 'en-IN'] : ['hi-IN', 'en-IN'];
  await transcribe.send(new StartTranscriptionJobCommand({
    TranscriptionJobName: id,
    Media: { MediaFileUri: `s3://${bucket}/${key}` },
    MediaFormat: format,
    IdentifyMultipleLanguages: true, // Hinglish: Hindi and English in one sentence
    LanguageOptions: options,
    OutputBucketName: bucket,
    OutputKey: `transcripts/${id}.json`,
  }));

  const until = Date.now() + 90_000;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 1500));
    const job = (await transcribe.send(new GetTranscriptionJobCommand({ TranscriptionJobName: id }))).TranscriptionJob;
    if (job?.TranscriptionJobStatus === 'FAILED') throw new Error(`Transcribe failed: ${job.FailureReason}`);
    if (job?.TranscriptionJobStatus === 'COMPLETED') {
      const obj = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: `transcripts/${id}.json` }));
      const data = JSON.parse(await obj.Body!.transformToString());
      return String(data.results?.transcripts?.[0]?.transcript ?? '').trim();
    }
  }
  throw new Error('Transcribe timed out');
}

// ---------- Board: alerts with timeline ----------

async function alertsFor(me: Person) {
  const lang: Lang = langOf(me);
  const query = async (status: 'OPEN' | 'CLOSED', since?: string) => ((await db.send(new QueryCommand({
    TableName: T.alerts, IndexName: 'byStatus',
    KeyConditionExpression: since ? '#s = :s AND createdAt > :since' : '#s = :s',
    ExpressionAttributeNames: { '#s': 'status' },
    ExpressionAttributeValues: since ? { ':s': status, ':since': since } : { ':s': status },
    ScanIndexForward: false,
  }))).Items ?? []) as Alert[];
  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  let items = [...await query('OPEN'), ...await query('CLOSED', since)];
  if (me.role === 'ASHA') items = items.filter((a) => a.ashaId === me.id);

  const names = new Map<string, string>();
  const nameOf = async (id?: string) => {
    if (!id) return undefined;
    if (!names.has(id)) names.set(id, local(await getPerson(id), 'name', lang) || id);
    return names.get(id);
  };
  const out = await Promise.all(items.map(async (a) => {
    const baby = await getBaby(a.babyId);
    const village = baby ? await getVillage(baby.villageId) : undefined;
    const events = await Promise.all((a.events ?? []).map(async (e) => ({ ...e, byName: await nameOf(e.by) })));
    return {
      ...alertSummary(a),
      status: a.status,
      closedAt: a.closedAt ?? null,
      baby: baby ? babyLabel(baby, lang) : a.babyId,
      village: local(village, 'name', lang),
      ageDays: baby ? Math.round((Date.now() - Date.parse(baby.dob)) / 86_400_000) : null,
      weightKg: baby?.weightKg ?? null,
      asha: await nameOf(a.ashaId),
      going: await nameOf(a.goingBy),
      handover: lang === 'en' ? a.handoverEn ?? null : a.handoverHi ?? a.handoverEn ?? null,
      events,
    };
  }));
  // Open first (most serious, then oldest), then recently closed.
  out.sort((x, y) => (x.status === y.status ? (y.level - x.level) || x.createdAt.localeCompare(y.createdAt) : x.status === 'OPEN' ? -1 : 1));
  const extra = me.role === 'ASHA' ? {} : await nightView(me, lang);
  return { now: new Date().toISOString(), role: me.role, alerts: out, ...extra };
}

/**
 * For the nurse and health centre: tonight's cold map (villages, coldest first,
 * with how many top-ranked babies are checked) and babies nobody has reported on.
 */
async function nightView(me: Person, lang: Lang) {
  const people = await allPeople();
  const nurseIds = new Set(people.filter((p) => p.role === 'NURSE' && p.phcId === me.id).map((p) => p.id));
  const mine = people.filter((p) => p.role === 'ASHA' && (p.nurseId === me.id || p.phcId === me.id || nurseIds.has(p.nurseId ?? '')));
  const byId = new Map(people.map((p) => [p.id, p]));

  type Row = { villageId: string; village: string; minC: number | null; level: string; babies: number; checked: number; alerts: number };
  const rows = new Map<string, Row>();
  const unchecked: unknown[] = [];
  let date = "";

  for (const asha of mine) {
    const plan = await latestPlan(asha.id);
    if (!plan?.babyIds?.length) continue;
    if (plan.date > date) date = plan.date;
    const top = plan.babyIds.slice(0, MUST_CHECK);
    for (const id of top) {
      const baby = await getBaby(id);
      if (!baby) continue;
      const v = rows.get(baby.villageId) ?? {
        villageId: baby.villageId,
        village: local(await getVillage(baby.villageId), 'name', lang),
        minC: plan.forecast?.[baby.villageId]?.minC ?? null,
        level: plan.forecast?.[baby.villageId]?.level ?? 'UNKNOWN',
        babies: 0, checked: 0, alerts: 0,
      };
      v.babies++;
      if (plan.readings?.[id] !== undefined) v.checked++;
      const open = await openAlertForBaby(id);
      if (open) v.alerts++;
      rows.set(baby.villageId, v);

      const u = plan.unchecked?.[id];
      if (u && plan.readings?.[id] === undefined && !open) {
        unchecked.push({
          ashaId: asha.id, babyId: id,
          asha: local(asha, 'name', lang), baby: babyLabel(baby, lang), village: v.village, minC: v.minC,
          ageDays: Math.round((Date.now() - Date.parse(baby.dob)) / 86_400_000), weightKg: baby.weightKg,
          nudgedAt: u.nudgedAt, calling: u.callingBy ? local(byId.get(u.callingBy), 'name', lang) : null,
        });
      }
    }
  }
  const coldMap = [...rows.values()].sort((a, b) => (a.minC ?? 99) - (b.minC ?? 99));
  return { coldMap, coldDate: date || null, unchecked };
}

