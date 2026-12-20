/**
 * "Silence counts as a report."
 *
 * Every other cold-alert system waits for someone to say a baby is cold. Godh
 * also notices when nobody says anything. At the visit deadline it looks at
 * each ASHA's top-ranked babies for the day:
 *
 *   NUDGE     (12:00 IST)  no report yet → push to the ASHA, and the baby shows
 *                          as UNCHECKED on the nurse's board with "I'll call her"
 *   ESCALATE  (13:00 IST)  still no report → a normal alert, starting at the
 *                          nurse, that closes only on a safe reading or the
 *                          nurse's "Resolved"
 *
 * A report of any kind (tap, temperature, voice note, Telegram) on that baby
 * clears it, because recordCheck() writes it into the plan's readings.
 */
import { ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { db, Person, T } from './db';
import { Lang, local } from './i18n';
import { babyLabel, getBaby, getPerson, langOf, openAlertForBaby, sendToPeople } from './alerts';
import { latestPlan, Plan, startAlert } from './escalation';

/** How many of the top-ranked babies must be checked by the deadline. */
export const MUST_CHECK = 3;

const W: Record<Lang, {
  nudge: (names: string) => string;
  calling: (nurse: string, b: string) => string;
  handover: string;
}> = {
  hi: {
    nudge: (n) => `❓ आज इन शिशुओं की जाँच अभी तक दर्ज नहीं हुई: <b>${n}</b>।\nकृपया जाकर देखें और बटन दबाएँ। एक घंटे में नर्स को सूचना जाएगी।`,
    calling: (nurse, b) => `📞 ${nurse} आपको ${b} के बारे में फ़ोन करेंगी।`,
    handover: 'आज की जाँच समय पर दर्ज नहीं हुई। शिशु की स्थिति पता नहीं।',
  },
  en: {
    nudge: (n) => `❓ No check recorded yet today for: <b>${n}</b>.\nPlease visit and tap a button. The nurse will be alerted in one hour.`,
    calling: (nurse, b) => `📞 ${nurse} will call you about ${b}.`,
    handover: 'No check was recorded by the visit deadline. The baby\'s condition is unknown.',
  },
  ta: {
    nudge: (n) => `❓ இன்று இந்தக் குழந்தைகளின் பரிசோதனை இன்னும் பதிவாகவில்லை: <b>${n}</b>.\nதயவுசெய்து சென்று பார்த்து பொத்தானை அழுத்துங்கள். ஒரு மணி நேரத்தில் செவிலியருக்கு தெரிவிக்கப்படும்.`,
    calling: (nurse, b) => `📞 ${nurse} ${b} பற்றி உங்களை அழைப்பார்.`,
    handover: 'இன்றைய பரிசோதனை நேரத்தில் பதிவாகவில்லை. குழந்தையின் நிலை தெரியவில்லை.',
  },
};

export const istDate = (d = new Date()) => new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);

/** Top-ranked babies on this plan with no report and no open alert. */
export async function uncheckedOn(plan: Plan): Promise<string[]> {
  const top = plan.babyIds.slice(0, MUST_CHECK);
  const out: string[] = [];
  for (const id of top) {
    if (plan.readings?.[id] !== undefined) continue;
    if (await openAlertForBaby(id)) continue; // already being handled
    out.push(id);
  }
  return out;
}

export async function allPeople(): Promise<Person[]> {
  const items: Person[] = [];
  let start: Record<string, unknown> | undefined;
  do {
    const res = await db.send(new ScanCommand({ TableName: T.people, ExclusiveStartKey: start }));
    items.push(...((res.Items ?? []) as Person[]));
    start = res.LastEvaluatedKey;
  } while (start);
  return items;
}

/**
 * phase NUDGE or ESCALATE. `anyDate` skips the "plan is for today" check so the
 * demo can run it straight after the 6 PM list.
 */
export async function runCheckin(phase: 'NUDGE' | 'ESCALATE', anyDate = false) {
  const today = istDate();
  const ashas = (await allPeople()).filter((p) => p.role === 'ASHA');
  const summary: Record<string, string[]> = {};

  for (const asha of ashas) {
    const plan = await latestPlan(asha.id);
    if (!plan || (!anyDate && plan.date !== today)) continue;
    const missing = await uncheckedOn(plan);
    if (!missing.length) continue;
    const now = new Date().toISOString();
    const lang = langOf(asha);

    if (phase === 'NUDGE') {
      const unchecked = { ...(plan.unchecked ?? {}) };
      for (const id of missing) unchecked[id] ??= { nudgedAt: now };
      await savePlanUnchecked(plan, unchecked);
      const names = (await Promise.all(missing.map(getBaby))).filter(Boolean).map((b) => babyLabel(b!, lang)).join(', ');
      await sendToPeople([asha], (l) => W[l].nudge(names), { title: '❓ Babies not checked yet', url: '/', tag: `checkin-${plan.date}`, urgent: true });
      summary[asha.id] = missing;
      continue;
    }

    // ESCALATE: only babies that were nudged and are still silent.
    const unchecked = { ...(plan.unchecked ?? {}) };
    for (const id of missing) {
      const u = unchecked[id];
      if (!u || u.alertId) continue;
      const alertId = await startAlert({
        asha, babyId: id, source: 'tap', signs: [],
        handoverHi: W.hi.handover, handoverEn: W.en.handover,
      }, 'NO_REPORT', id, now);
      unchecked[id] = { ...u, alertId };
      (summary[asha.id] ??= []).push(id);
    }
    await savePlanUnchecked(plan, unchecked);
  }
  return { phase, today, summary };
}

async function savePlanUnchecked(plan: Plan, unchecked: NonNullable<Plan['unchecked']>) {
  await db.send(new UpdateCommand({
    TableName: T.plans, Key: { ashaId: plan.ashaId, date: plan.date },
    UpdateExpression: 'SET unchecked = :u', ExpressionAttributeValues: { ':u': unchecked },
  }));
}

/** The nurse taps "I'll call her" on an UNCHECKED card. */
export async function nurseCalling(nurse: Person, ashaId: string, babyId: string) {
  if (nurse.role === 'ASHA') throw new Error('Only a nurse or health centre can do this');
  const plan = await latestPlan(ashaId);
  const u = plan?.unchecked?.[babyId];
  if (!plan || !u) return { ok: false };
  await savePlanUnchecked(plan, { ...plan.unchecked, [babyId]: { ...u, callingBy: nurse.id } });
  const [asha, baby] = await Promise.all([getPerson(ashaId), getBaby(babyId)]);
  if (asha && baby) {
    const l = langOf(asha);
    await sendToPeople([asha], () => W[l].calling(local(nurse, 'name', l), babyLabel(baby, l)), { url: '/', tag: `checkin-${plan.date}` });
  }
  return { ok: true };
}
