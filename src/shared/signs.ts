/**
 * Newborn danger signs (HBNC / IMNCI home-visit checklist) and the one rule
 * that decides how serious a check is. Pure code, no AWS: unit-tested in
 * test/signs.test.ts and shared by the tap page, the Telegram bot and the
 * voice agent.
 */
import type { Lang } from './i18n';
import { FEVER_ABOVE_C, HYPO_BELOW_C, SAFE_FROM_C } from './thermo';

export const DANGER_SIGNS = [
  'NOT_FEEDING',        // not feeding well / not sucking
  'LETHARGY',           // drowsy, floppy, moves only when stimulated or not at all
  'FAST_BREATHING',     // 60 or more breaths a minute
  'CHEST_INDRAWING',    // severe chest indrawing, grunting
  'CONVULSIONS',        // fits, stiffening, jerking
  'COLD_TO_TOUCH',      // cold hands/feet/body (hypothermia sign without a thermometer)
  'HOT_TO_TOUCH',       // feels hot (fever)
  'YELLOW_PALMS_SOLES', // jaundice reaching palms and soles
  'UMBILICUS_INFECTED', // red or pus at the cord stump
] as const;
export type DangerSign = typeof DANGER_SIGNS[number];

export const isDangerSign = (x: string): x is DangerSign => (DANGER_SIGNS as readonly string[]).includes(x);

/** What the ASHA taps when she has no thermometer (or doesn't want to type). */
export type Observation = 'WARM' | 'COLD_TOUCH' | 'VERY_COLD';

export type Severity = 'NORMAL' | 'WATCH' | 'URGENT';

/**
 * URGENT → the nurse is alerted at once (IMNCI: below 35.5 °C, fever, or any
 *          danger sign other than "cold to touch" means urgent referral).
 * WATCH  → warming steps + recheck timer; the nurse is alerted only if the
 *          baby is still cold when the timer runs out.
 * NORMAL → nothing to do.
 * The most serious input always wins.
 */
export function severity(input: { tempC?: number; observation?: Observation; signs?: string[] }): Severity {
  const { tempC, observation, signs = [] } = input;
  if (tempC !== undefined && (tempC < HYPO_BELOW_C || tempC > FEVER_ABOVE_C)) return 'URGENT';
  if (observation === 'VERY_COLD') return 'URGENT';
  if (signs.some((s) => s !== 'COLD_TO_TOUCH')) return 'URGENT';
  if (tempC !== undefined && tempC < SAFE_FROM_C) return 'WATCH';
  if (observation === 'COLD_TOUCH' || signs.includes('COLD_TO_TOUCH')) return 'WATCH';
  return 'NORMAL';
}

const ORDER: Record<Severity, number> = { NORMAL: 0, WATCH: 1, URGENT: 2 };
export const maxSeverity = (a: Severity, b: Severity): Severity => (ORDER[a] >= ORDER[b] ? a : b);
export const atLeast = (a: Severity, b: Severity) => ORDER[a] >= ORDER[b];

/** A reading that may close an open alert: a safe temperature and no danger sign. */
export const isSafeReading = (tempC: number | undefined, signs: string[] = []) =>
  tempC !== undefined && tempC >= SAFE_FROM_C && tempC <= FEVER_ABOVE_C && signs.length === 0;

export const SIGN_LABEL: Record<Lang, Record<DangerSign, string>> = {
  hi: {
    NOT_FEEDING: 'दूध नहीं पी रहा',
    LETHARGY: 'सुस्त / कम हिल रहा',
    FAST_BREATHING: 'तेज़ साँस',
    CHEST_INDRAWING: 'छाती धँस रही',
    CONVULSIONS: 'झटके / दौरे',
    COLD_TO_TOUCH: 'छूने पर ठंडा',
    HOT_TO_TOUCH: 'छूने पर गर्म (बुखार)',
    YELLOW_PALMS_SOLES: 'हथेली-तलवे पीले',
    UMBILICUS_INFECTED: 'नाल लाल / मवाद',
  },
  ta: {
    NOT_FEEDING: 'பால் குடிக்கவில்லை',
    LETHARGY: 'சோர்வு / குறைவாக அசைகிறது',
    FAST_BREATHING: 'வேகமான மூச்சு',
    CHEST_INDRAWING: 'மார்பு உள்ளிழுக்கிறது',
    CONVULSIONS: 'வலிப்பு',
    COLD_TO_TOUCH: 'தொட்டால் குளிர்',
    HOT_TO_TOUCH: 'தொட்டால் சூடு (காய்ச்சல்)',
    YELLOW_PALMS_SOLES: 'உள்ளங்கை-பாதம் மஞ்சள்',
    UMBILICUS_INFECTED: 'தொப்புள் சிவப்பு / சீழ்',
  },
  en: {
    NOT_FEEDING: 'not feeding well',
    LETHARGY: 'lethargic / moving less',
    FAST_BREATHING: 'fast breathing',
    CHEST_INDRAWING: 'chest indrawing',
    CONVULSIONS: 'convulsions',
    COLD_TO_TOUCH: 'cold to touch',
    HOT_TO_TOUCH: 'hot to touch (fever)',
    YELLOW_PALMS_SOLES: 'yellow palms/soles',
    UMBILICUS_INFECTED: 'cord red / pus',
  },
};

export const OBS_LABEL: Record<Lang, Record<Observation, string>> = {
  hi: { WARM: 'गर्म', COLD_TOUCH: 'छूने पर ठंडा', VERY_COLD: 'बहुत ठंडा' },
  ta: { WARM: 'சூடாக உள்ளது', COLD_TOUCH: 'தொட்டால் குளிர்', VERY_COLD: 'மிகவும் குளிர்' },
  en: { WARM: 'Warm', COLD_TOUCH: 'Cold to touch', VERY_COLD: 'Very cold' },
};

/** "35.2°C, not feeding well" — what was reported, for messages. */
export function describe(lang: Lang, x: { tempC?: number; observation?: Observation; signs?: string[] }): string {
  const parts: string[] = [];
  if (x.tempC !== undefined) parts.push(`${x.tempC}°C`);
  else if (x.observation) parts.push(OBS_LABEL[lang][x.observation]);
  for (const s of x.signs ?? []) if (isDangerSign(s) && !(s === 'COLD_TO_TOUCH' && x.observation === 'COLD_TOUCH')) parts.push(SIGN_LABEL[lang][s]);
  return parts.join(', ');
}
