/**
 * Decides which babies an ASHA should see first tomorrow.
 * Higher score = more at risk of hypothermia = visit earlier.
 */
import type { ColdLevel, VillageForecast } from './forecast';
import type { Reason } from './i18n';

export interface Baby {
  id: string;
  mother: string;
  motherHi?: string;
  motherTa?: string;
  dob: string; // YYYY-MM-DD
  weightKg: number;
  villageId: string;
  ashaId: string;
}

export interface RankedBaby {
  baby: Baby;
  ageDays: number;
  score: number;
  reasons: Reason[]; // translated when the message is built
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
    const reasons: Reason[] = [];

    // Age: the first week is the most fragile, so it outweighs everything
    // except very low birth weight plus a cold last reading. A first-week baby
    // always ranks above an older baby of the same or higher weight in the
    // same village (tested in test/ranking.test.ts).
    if (ageDays <= 7) { score += 7; reasons.push('FIRST_WEEK'); }
    else if (ageDays <= 13) score += 4;
    else if (ageDays <= 28) score += 3;
    else score += 1;

    // The day 14–42 gap: no planned home visit. Shown as a reason, but it only
    // breaks ties: it must never lift an older baby above a younger one.
    if (ageDays >= 14 && ageDays <= 42) { score += 1; reasons.push('NO_VISIT'); }

    // Low birth weight loses heat much faster.
    if (baby.weightKg < 2.0) { score += 4; reasons.push('VERY_LBW'); }
    else if (lbw) { score += 3; reasons.push('LBW'); }

    // Tomorrow's cold in this baby's village.
    score += COLD_POINTS[forecast[baby.villageId]?.level ?? 'UNKNOWN'];

    // Was already cold-ish at the last check.
    const last = lastReadingC[baby.id];
    if (last !== undefined && last < 36.5) { score += 3; reasons.push('WAS_COLD'); }

    ranked.push({ baby, ageDays, score, reasons });
  }

  // Highest risk first; among equals, the youngest first.
  return ranked.sort((a, b) => b.score - a.score || a.ageDays - b.ageDays);
}
