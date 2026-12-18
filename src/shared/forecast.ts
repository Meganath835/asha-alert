/**
 * Tomorrow's minimum temperature per village from Open-Meteo (free, no API key).
 * One request covers all villages.
 */
export interface Village {
  id: string;
  name: string;
  nameHi?: string;
  nameTa?: string;
  lat: number;
  lon: number;
  ashaId: string;
}

export type ColdLevel = 'SEVERE' | 'COLD' | 'COOL' | 'NORMAL' | 'UNKNOWN';

export interface VillageForecast {
  minC: number | null;
  level: ColdLevel;
}

/** Thresholds loosely follow IMD cold-wave guidance for the plains. */
export function coldLevel(minC: number | null): ColdLevel {
  if (minC === null) return 'UNKNOWN';
  if (minC <= 4) return 'SEVERE';
  if (minC <= 10) return 'COLD';
  if (minC <= 15) return 'COOL';
  return 'NORMAL';
}

export async function tomorrowMinTemps(villages: Village[]): Promise<Record<string, VillageForecast>> {
  const result: Record<string, VillageForecast> = {};
  if (!villages.length) return result;

  const params = new URLSearchParams({
    latitude: villages.map((v) => v.lat).join(','),
    longitude: villages.map((v) => v.lon).join(','),
    daily: 'temperature_2m_min',
    timezone: 'Asia/Kolkata',
    forecast_days: '2',
  });

  try {
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    // One location → an object; several → an array, in the same order as requested.
    const list = Array.isArray(json) ? json : [json];
    villages.forEach((v, i) => {
      const minC = list[i]?.daily?.temperature_2m_min?.[1]; // [0] = today, [1] = tomorrow
      const value = typeof minC === 'number' ? Math.round(minC * 10) / 10 : null;
      result[v.id] = { minC: value, level: coldLevel(value) };
    });
  } catch (err) {
    // Never skip the evening alert because the weather API is down.
    console.error('Forecast failed, sending alert without it', err);
    for (const v of villages) result[v.id] = { minC: null, level: 'UNKNOWN' };
  }
  return result;
}
