/**
 * Decides which babies an ASHA should see first tomorrow.
 * Higher score = more at risk of hypothermia = visit earlier.
 */
import type { ColdLevel, VillageForecast } from './forecast';

export interface Baby {
  id: string;
  mother: string;
  motherHi: string;
  dob: string; // YYYY-MM-DD
  weightKg: number;
  villageId: string;
  ashaId: string;
}

export interface RankedBaby {
  baby: Baby;
  ageDays: number;
  score: number;
  reasons: string[]; // short Hindi tags, e.g. "कम वज़न"
}

/** Babies older than this are not included unless low birth weight. */
const MAX_AGE_DAYS = 42;
const MAX_AGE_LBW_DAYS = 60;

const COLD_POINTS: Record<ColdLevel, number> = { SEVERE: 3, COLD: 2, COOL: 1, NORMAL: 0, UNKNOWN: 1 };

export function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 86_400_000);
}

export function rankBabies(
  babies: Baby[],
  forecast: Record<string, VillageForecast>,
  forDate: string,
  lastReadingC: Record<string, number | undefined> = {},
): RankedBaby[] {
  const ranked: RankedBaby[] = [];

  for (const baby of babies) {
    const ageDays = daysBetween(baby.dob, forDate);
    const lbw = baby.weightKg < 2.5;
    if (ageDays < 0 || ageDays > (lbw ? MAX_AGE_LBW_DAYS : MAX_AGE_DAYS)) continue;

    let score = 0;
    const reasons: string[] = [];

    // Age: the first week is the most fragile.
    if (ageDays <= 7) { score += 3; reasons.push('पहला हफ़्ता'); }
    else if (ageDays <= 28) score += 2;
    else score += 1;

    // The day 14–42 gap: no planned home visit, so we add one.
    if (ageDays >= 14 && ageDays <= 42) { score += 2; reasons.push('विज़िट नहीं हुई'); }

    // Low birth weight loses heat much faster.
    if (baby.weightKg < 2.0) { score += 4; reasons.push('बहुत कम वज़न'); }
    else if (lbw) { score += 3; reasons.push('कम वज़न'); }

    // Tomorrow's cold in this baby's village.
    score += COLD_POINTS[forecast[baby.villageId]?.level ?? 'UNKNOWN'];

    // Was already cold-ish at the last check.
    const last = lastReadingC[baby.id];
    if (last !== undefined && last < 36.5) { score += 3; reasons.push('पिछली बार ठंडा'); }

    ranked.push({ baby, ageDays, score, reasons });
  }

  // Highest risk first; among equals, the youngest first.
  return ranked.sort((a, b) => b.score - a.score || a.ageDays - b.ageDays);
}
