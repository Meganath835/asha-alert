/**
 * Builds the evening message in the ASHA's language: a spoken script for
 * Polly and a matching numbered text list (so she can reply "2 36.4").
 * The words themselves live in i18n.ts.
 */
import type { ColdLevel, Village, VillageForecast } from './forecast';
import type { RankedBaby } from './ranking';
import { Lang, local, S } from './i18n';

/** How many babies are named in the voice note (the rest are in the text list). */
export const VOICE_TOP_N = 5;

const LEVEL_ICON: Record<ColdLevel, string> = { SEVERE: '🥶', COLD: '❄️', COOL: '🌥️', NORMAL: '☀️', UNKNOWN: '❔' };

/** Spoken numbers: drop ".0" so it sounds natural. */
const n = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(1));

const reasonText = (r: RankedBaby, lang: Lang) => r.reasons.map((x) => S[lang].reason[x]).join(', ');

export function voiceScript(
  lang: Lang,
  ashaName: string,
  ranked: RankedBaby[],
  villages: Record<string, Village>,
  forecast: Record<string, VillageForecast>,
): string {
  const s = S[lang];
  const parts: string[] = [s.greeting(ashaName)];

  // Weather, coldest village first.
  const villageIds = [...new Set(ranked.map((r) => r.baby.villageId))]
    .sort((a, b) => (forecast[a]?.minC ?? 99) - (forecast[b]?.minC ?? 99));
  for (const id of villageIds) {
    const f = forecast[id];
    const vName = local(villages[id], 'name', lang);
    parts.push(f && f.minC !== null ? s.weather(vName, n(f.minC), f.level) : s.weatherUnknown(vName));
  }

  if (!ranked.length) {
    parts.push(s.noBabies);
    return parts.join(' ');
  }

  parts.push(s.seeFirst);
  ranked.slice(0, VOICE_TOP_N).forEach((r, i) => {
    const line = s.babyVoice(
      local(r.baby, 'mother', lang),
      local(villages[r.baby.villageId], 'name', lang),
      r.ageDays,
      reasonText(r, lang),
    );
    parts.push(`${s.ordinals[i]}, ${line}`);
  });
  if (ranked.length > VOICE_TOP_N) parts.push(s.moreInList(ranked.length - VOICE_TOP_N));

  parts.push(...s.closing);
  return parts.join(' ');
}

export function textList(
  lang: Lang,
  ranked: RankedBaby[],
  villages: Record<string, Village>,
  forecast: Record<string, VillageForecast>,
  forDate: string,
): string {
  const s = S[lang];
  const lines = [s.listHeader(forDate), ''];

  const seen = new Set<string>();
  for (const r of ranked) {
    const id = r.baby.villageId;
    if (seen.has(id)) continue;
    seen.add(id);
    const f = forecast[id];
    lines.push(`${LEVEL_ICON[f?.level ?? 'UNKNOWN']} ${local(villages[id], 'name', lang)}: ${f?.minC ?? '?'}°C`);
  }
  if (!ranked.length) return [...lines, '', s.noBabiesText].join('\n');

  lines.push('');
  ranked.forEach((r, i) => {
    const why = reasonText(r, lang);
    const base = s.babyText(local(r.baby, 'mother', lang), local(villages[r.baby.villageId], 'name', lang), r.ageDays, r.baby.weightKg);
    lines.push(`<b>${i + 1}.</b> ${base}${why ? ` — ${why}` : ''}`);
  });
  lines.push('', ...s.howToReply);
  return lines.join('\n');
}
