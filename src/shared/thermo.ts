/**
 * Temperature rules and reply parsing. All thresholds live here.
 */

/** Below this a newborn is hypothermic → escalation starts. */
export const HYPO_BELOW_C = 35.5;
/** At or above this a reading is "safe" and closes an open alert (WHO normal range starts here). */
export const SAFE_FROM_C = 36.5;
/** Above this: fever. */
export const FEVER_ABOVE_C = 37.5;

export type Status = 'HYPO' | 'COLD_STRESS' | 'NORMAL' | 'FEVER';

export function classify(c: number): Status {
  if (c < HYPO_BELOW_C) return 'HYPO';
  if (c < SAFE_FROM_C) return 'COLD_STRESS';
  if (c > FEVER_ABOVE_C) return 'FEVER';
  return 'NORMAL';
}

export interface Parsed {
  index?: number;      // "2 36.5" → 2
  tempC: number;
  fahrenheit?: number; // set when the ASHA sent °F
}

export type ParseResult =
  | { ok: true; value: Parsed }
  | { ok: false; reason: 'NO_NUMBER' | 'OUT_OF_RANGE'; raw?: string };

/** Hindi (०-९) and Tamil (௦-௯) digits → 0-9. */
function normaliseDigits(s: string): string {
  return s
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966))
    .replace(/[௦-௯]/g, (d) => String(d.charCodeAt(0) - 0x0be6));
}

const round1 = (x: number) => Math.round(x * 10) / 10;

/**
 * Understands: "36.5", "36,5", "36.5 C", "97.5" / "97.5F" (°F), "365" (missing dot),
 * "2 36.5", "2-36.5", "2: 36.5", "#2 36.5". Letters (e.g. a name) are ignored here.
 */
export function parseReading(text: string): ParseResult {
  const t = normaliseDigits(text).replace(/(\d),(\d)/g, '$1.$2');
  const nums = t.match(/\d+(?:\.\d+)?/g) ?? [];
  if (nums.length === 0 || nums.length > 2) return { ok: false, reason: 'NO_NUMBER' };

  const index = nums.length === 2 ? Number(nums[0]) : undefined;
  if (index !== undefined && (!Number.isInteger(index) || index < 1 || index > 99)) {
    return { ok: false, reason: 'NO_NUMBER' };
  }

  const raw = nums[nums.length - 1];
  let v = Number(raw);
  if (Number.isInteger(v) && v >= 300 && v <= 430) v = v / 10; // "365" → 36.5

  const saysF = /\d\s*°?\s*f\b/i.test(t);
  if (saysF || (v >= 86 && v <= 110)) {
    const c = round1((v - 32) / 1.8);
    if (c < 30 || c > 43) return { ok: false, reason: 'OUT_OF_RANGE', raw };
    return { ok: true, value: { index, tempC: c, fahrenheit: v } };
  }
  if (v < 30 || v > 43) return { ok: false, reason: 'OUT_OF_RANGE', raw };
  return { ok: true, value: { index, tempC: round1(v) } };
}
