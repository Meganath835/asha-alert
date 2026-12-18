/**
 * Builds the evening message: a spoken Hindi script for Polly and a
 * matching numbered text list (so the ASHA can reply "2 36.4").
 */
import type { ColdLevel, Village, VillageForecast } from './forecast';
import type { RankedBaby } from './ranking';

/** How many babies are named in the voice note (the rest are in the text list). */
export const VOICE_TOP_N = 5;

const ORDINAL_HI = ['पहला', 'दूसरा', 'तीसरा', 'चौथा', 'पाँचवाँ'];

const LEVEL_HI: Record<ColdLevel, string> = {
  SEVERE: 'बहुत ज़्यादा ठंड रहेगी',
  COLD: 'ठंड रहेगी',
  COOL: 'हल्की ठंड रहेगी',
  NORMAL: 'मौसम सामान्य रहेगा',
  UNKNOWN: 'मौसम की जानकारी नहीं मिली',
};

const LEVEL_ICON: Record<ColdLevel, string> = { SEVERE: '🥶', COLD: '❄️', COOL: '🌥️', NORMAL: '☀️', UNKNOWN: '❔' };

/** Spoken numbers: Polly reads "6.5" fine, but drop ".0" so it sounds natural. */
const n = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(1));

export function voiceScript(
  ashaName: string,
  ranked: RankedBaby[],
  villages: Record<string, Village>,
  forecast: Record<string, VillageForecast>,
): string {
  const parts: string[] = [`नमस्ते ${ashaName} जी।`];

  // Weather, coldest village first.
  const villageIds = [...new Set(ranked.map((r) => r.baby.villageId))]
    .sort((a, b) => (forecast[a]?.minC ?? 99) - (forecast[b]?.minC ?? 99));
  for (const id of villageIds) {
    const f = forecast[id];
    parts.push(f?.minC !== null && f?.minC !== undefined
      ? `कल ${villages[id]?.nameHi} में सबसे कम तापमान ${n(f.minC)} डिग्री रहेगा, ${LEVEL_HI[f.level]}।`
      : `कल ${villages[id]?.nameHi} के ${LEVEL_HI.UNKNOWN}, इसलिए सावधानी रखें।`);
  }

  if (!ranked.length) {
    parts.push('कल किसी नवजात शिशु की विशेष जाँच की ज़रूरत नहीं है। धन्यवाद।');
    return parts.join(' ');
  }

  parts.push('कल सबसे पहले इन शिशुओं को देखें।');
  ranked.slice(0, VOICE_TOP_N).forEach((r, i) => {
    const why = r.reasons.length ? `, ${r.reasons.join(', ')}` : '';
    parts.push(`${ORDINAL_HI[i]}, ${r.baby.motherHi} का शिशु, ${villages[r.baby.villageId]?.nameHi}, ${r.ageDays} दिन का${why}।`);
  });
  if (ranked.length > VOICE_TOP_N) parts.push(`बाकी ${ranked.length - VOICE_TOP_N} शिशुओं की सूची संदेश में है।`);

  parts.push(
    'हर शिशु का तापमान लेकर सिर्फ़ नंबर भेजें।',
    'शिशु को माँ की छाती से लगाकर रखें, सिर और पैर ढककर रखें।',
    'धन्यवाद।',
  );
  return parts.join(' ');
}

export function textList(
  ranked: RankedBaby[],
  villages: Record<string, Village>,
  forecast: Record<string, VillageForecast>,
  forDate: string,
): string {
  const lines = [`🗓️ <b>कल की सूची (${forDate})</b>`, ''];

  const seen = new Set<string>();
  for (const r of ranked) {
    const id = r.baby.villageId;
    if (seen.has(id)) continue;
    seen.add(id);
    const f = forecast[id];
    lines.push(`${LEVEL_ICON[f?.level ?? 'UNKNOWN']} ${villages[id]?.nameHi}: ${f?.minC ?? '?'}°C`);
  }
  if (!ranked.length) return [...lines, '', 'कल किसी शिशु की विशेष जाँच नहीं।'].join('\n');

  lines.push('');
  ranked.forEach((r, i) => {
    const why = r.reasons.length ? ` — ${r.reasons.join(', ')}` : '';
    lines.push(`<b>${i + 1}.</b> ${r.baby.motherHi} का शिशु · ${villages[r.baby.villageId]?.nameHi} · ${r.ageDays} दिन · ${r.baby.weightKg} kg${why}`);
  });
  lines.push(
    '',
    '🌡️ <b>जवाब कैसे दें:</b>',
    '<code>36.5</code> → सूची के अगले शिशु का तापमान',
    '<code>2 36.5</code> → शिशु नंबर 2 का तापमान',
  );
  return lines.join('\n');
}
