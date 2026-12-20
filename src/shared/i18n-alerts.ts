/**
 * Phase 3 wording: temperature replies and escalation alerts,
 * in Hindi (hi), Tamil (ta) and English (en).
 */
import type { Lang } from './i18n';

/** Details shown to the nurse / health centre. */
export interface AlertInfo {
  baby: string;    // "Pooja's baby"
  village: string;
  age: number;     // days
  kg: number;
  t: number | string; // latest °C, or '—' if no thermometer reading yet
  time: string;    // HH:MM IST of that reading
  asha: string;    // may contain a tap-to-chat link
  nurse: string;
  mins: number;    // minutes since the alert started
}

interface AlertStrings {
  babyName: (mother: string) => string;
  notANumber: string;
  outOfRange: (v: string) => string;
  noPlan: string;
  badIndex: (n: number, max: number) => string;
  planDone: string;
  nameNotFound: string;
  whichBaby: string;
  fConv: (f: number, c: number) => string;
  normal: (b: string, t: number) => string;
  next: (n: number, b: string) => string;
  coldStress: (b: string, t: number) => string;
  fever: (b: string, t: number) => string;
  hypo: (b: string, t: number, mins: number) => string;
  stillCold: (b: string, t: number | string) => string;
  alertNurse: (p: AlertInfo) => string;
  alertPhc: (p: AlertInfo) => string;
  escalated: (level: 2 | 3, who: string, b: string) => string;
  resolved: (b: string, t: number | string, mins: number) => string;
  unresolved: (b: string, mins: number) => string;
  noOpenAlerts: string;
  openAlert: (b: string, t: number | string, level: number, mins: number) => string;
  /** Very cold or a danger sign: the nurse is alerted at once, warming starts now. */
  urgentNow: (b: string, what: string) => string;
  /** Cold to touch / slightly cold: warming steps and a recheck timer. */
  watchStarted: (b: string, what: string, mins: number) => string;
  /** Told to the ASHA when the nurse taps "I'm going". */
  nurseGoing: (nurse: string, b: string) => string;
  /** Closed by a nurse / health centre tap instead of a reading. */
  resolvedBy: (b: string, who: string, mins: number) => string;
  /** Heading before the danger signs in the nurse alert. */
  signsLabel: string;
}

const hi: AlertStrings = {
  babyName: (m) => `${m} का शिशु`,
  notANumber: 'सिर्फ़ तापमान भेजें, जैसे <code>36.5</code> या <code>2 36.5</code>',
  outOfRange: (v) => `${v} तापमान नहीं लगता। थर्मामीटर दोबारा देखकर भेजें (जैसे <code>36.5</code>)।`,
  noPlan: 'अभी कोई सूची नहीं है। सूची पाने के लिए <code>/tonight</code> भेजें।',
  badIndex: (n, max) => `सूची में शिशु नंबर ${n} नहीं है (1 से ${max} तक)।`,
  planDone: 'सूची के सभी शिशुओं का तापमान आ गया है। किसी को बदलना हो तो नंबर के साथ भेजें, जैसे <code>2 36.5</code>',
  nameNotFound: 'यह नाम सूची में नहीं मिला। शिशु का नंबर भेजें, जैसे <code>2 36.5</code>',
  whichBaby: 'एक से ज़्यादा शिशुओं की चेतावनी खुली है। शिशु का नंबर भी भेजें, जैसे <code>2 36.5</code>',
  fConv: (f, c) => `(${f}°F = ${c}°C)`,
  normal: (b, t) => `✅ ${b}: ${t}°C — सामान्य। धन्यवाद!`,
  next: (n, b) => `अगला: <b>${n}.</b> ${b}`,
  coldStress: (b, t) => `⚠️ ${b}: ${t}°C — हल्का ठंडा।\nशिशु को माँ की छाती से लगाएँ, सिर-पैर ढकें, दूध पिलाएँ। 1 घंटे बाद फिर जाँचें।`,
  fever: (b, t) => `🌡️ ${b}: ${t}°C — बुखार। आज ही ANM को बताएँ।`,
  hypo: (b, t, mins) => [
    `🚨 ${b}: ${t}°C — <b>ख़तरनाक ठंडा!</b>`,
    'अभी यह करें:',
    '• शिशु को माँ की छाती से त्वचा से त्वचा लगाएँ',
    '• सिर, हाथ और पैर ढकें',
    '• स्तनपान कराएँ',
    '• खिड़की बंद करें, कमरा गर्म रखें',
    `<b>${mins} मिनट</b> में नया तापमान भेजें। 36.5°C से कम रहा तो नर्स को सूचना जाएगी।`,
  ].join('\n'),
  stillCold: (b, t) => `❄️ ${b}: ${t}°C — अभी भी ठंडा। गर्म रखते रहें और फिर से तापमान भेजें। चेतावनी खुली है।`,
  alertNurse: (p) => [
    '🚨 <b>ठंडा शिशु — मदद चाहिए</b>',
    `${p.baby}, ${p.village}`,
    `${p.age} दिन · ${p.kg} kg`,
    `तापमान: <b>${p.t}°C</b> (${p.time})`,
    `आशा: ${p.asha} — ${p.mins} मिनट से सुरक्षित तापमान नहीं आया।`,
    'कृपया अभी फ़ोन करें या घर जाएँ। सुरक्षित तापमान आने पर चेतावनी अपने-आप बंद होगी।',
  ].join('\n'),
  alertPhc: (p) => [
    '🚨🚨 <b>स्तर 3 — स्वास्थ्य केंद्र</b>',
    `${p.baby}, ${p.village}`,
    `${p.age} दिन · ${p.kg} kg`,
    `तापमान: <b>${p.t}°C</b> (${p.time})`,
    `आशा: ${p.asha} · नर्स: ${p.nurse}`,
    `${p.mins} मिनट बाद भी सुरक्षित नहीं। कृपया रेफ़रल / वाहन की व्यवस्था करें।`,
  ].join('\n'),
  escalated: (level, who, b) => level === 2
    ? `📣 ${b} के बारे में नर्स ${who} को सूचना भेजी गई। शिशु को गर्म रखते रहें।`
    : `📣 ${b} के बारे में स्वास्थ्य केंद्र (${who}) को सूचना भेजी गई।`,
  resolved: (b, t, mins) => `✅ <b>चेतावनी बंद</b>: ${b} अब गर्म है (${t}°C)। कुल समय: ${mins} मिनट।`,
  unresolved: (b, mins) => `⛔ <b>अब भी अनसुलझा</b>: ${b} — ${mins} मिनट से सुरक्षित तापमान नहीं। तुरंत कार्रवाई करें।`,
  noOpenAlerts: '✅ कोई खुली चेतावनी नहीं।',
  openAlert: (b, t, level, mins) => `🚨 ${b} — ${t}°C · स्तर ${level} · ${mins} मिनट से`,
  urgentNow: (b, what) => [
    `🚨 ${b}: ${what} — <b>ख़तरे का संकेत</b>`,
    '<b>नर्स को अभी सूचना भेज दी गई है।</b> तब तक:',
    '• शिशु को माँ की छाती से त्वचा से त्वचा लगाएँ',
    '• सिर, हाथ और पैर ढकें',
    '• स्तनपान कराते रहें',
    'तापमान लेकर भेजें। सुरक्षित तापमान (36.5°C) आने पर ही चेतावनी बंद होगी।',
  ].join('\n'),
  watchStarted: (b, what, mins) => [
    `⚠️ ${b}: ${what} — हल्का ठंडा`,
    '• माँ की छाती से लगाएँ, सिर-पैर ढकें, दूध पिलाएँ',
    `<b>${mins} मिनट</b> बाद फिर जाँचें। तब भी ठंडा रहा तो नर्स को सूचना जाएगी।`,
  ].join('\n'),
  nurseGoing: (nurse, b) => `🏃‍♀️ नर्स ${nurse} ${b} के लिए आ रही हैं। शिशु को गर्म रखें।`,
  resolvedBy: (b, who, mins) => `✅ <b>चेतावनी बंद</b>: ${who} ने ${b} को देख लिया। कुल समय: ${mins} मिनट।`,
  signsLabel: 'ख़तरे के संकेत',
};

const ta: AlertStrings = {
  babyName: (m) => `${m} அவர்களின் குழந்தை`,
  notANumber: 'வெப்பநிலையை மட்டும் அனுப்புங்கள், உதாரணம் <code>36.5</code> அல்லது <code>2 36.5</code>',
  outOfRange: (v) => `${v} வெப்பநிலை போல் தெரியவில்லை. வெப்பமானியை மீண்டும் பார்த்து அனுப்புங்கள் (உதாரணம் <code>36.5</code>).`,
  noPlan: 'இன்னும் பட்டியல் இல்லை. பட்டியலைப் பெற <code>/tonight</code> அனுப்புங்கள்.',
  badIndex: (n, max) => `பட்டியலில் குழந்தை எண் ${n} இல்லை (1 முதல் ${max} வரை).`,
  planDone: 'பட்டியலில் உள்ள எல்லாக் குழந்தைகளுக்கும் வெப்பநிலை வந்துவிட்டது. மாற்ற வேண்டுமானால் எண்ணுடன் அனுப்புங்கள், உதாரணம் <code>2 36.5</code>',
  nameNotFound: 'இந்தப் பெயர் பட்டியலில் இல்லை. குழந்தையின் எண்ணை அனுப்புங்கள், உதாரணம் <code>2 36.5</code>',
  whichBaby: 'ஒன்றுக்கு மேற்பட்ட குழந்தைகளுக்கு எச்சரிக்கை திறந்துள்ளது. குழந்தையின் எண்ணுடன் அனுப்புங்கள், உதாரணம் <code>2 36.5</code>',
  fConv: (f, c) => `(${f}°F = ${c}°C)`,
  normal: (b, t) => `✅ ${b}: ${t}°C — சாதாரணம். நன்றி!`,
  next: (n, b) => `அடுத்தது: <b>${n}.</b> ${b}`,
  coldStress: (b, t) => `⚠️ ${b}: ${t}°C — லேசான குளிர்.\nகுழந்தையைத் தாயின் மார்போடு அணைத்து வையுங்கள், தலை-கால்களை மூடுங்கள், பால் கொடுங்கள். 1 மணி நேரம் கழித்து மீண்டும் பாருங்கள்.`,
  fever: (b, t) => `🌡️ ${b}: ${t}°C — காய்ச்சல். இன்றே ANM-இடம் தெரிவியுங்கள்.`,
  hypo: (b, t, mins) => [
    `🚨 ${b}: ${t}°C — <b>ஆபத்தான குளிர்!</b>`,
    'இப்போதே செய்யுங்கள்:',
    '• குழந்தையைத் தாயின் மார்பில் தோலோடு தோல் வையுங்கள்',
    '• தலை, கைகள், கால்களை மூடுங்கள்',
    '• தாய்ப்பால் கொடுங்கள்',
    '• ஜன்னல்களை மூடி, அறையைச் சூடாக வையுங்கள்',
    `<b>${mins} நிமிடங்களுக்குள்</b> புதிய வெப்பநிலையை அனுப்புங்கள். 36.5°C-க்குக் குறைவாக இருந்தால் செவிலியருக்குத் தகவல் போகும்.`,
  ].join('\n'),
  stillCold: (b, t) => `❄️ ${b}: ${t}°C — இன்னும் குளிராக உள்ளது. சூடாக வைத்து மீண்டும் அனுப்புங்கள். எச்சரிக்கை திறந்தே உள்ளது.`,
  alertNurse: (p) => [
    '🚨 <b>குளிர்ந்த குழந்தை — உதவி தேவை</b>',
    `${p.baby}, ${p.village}`,
    `${p.age} நாள் · ${p.kg} kg`,
    `வெப்பநிலை: <b>${p.t}°C</b> (${p.time})`,
    `ஆஷா: ${p.asha} — ${p.mins} நிமிடமாகப் பாதுகாப்பான வெப்பநிலை வரவில்லை.`,
    'உடனே அழையுங்கள் அல்லது வீட்டுக்குச் செல்லுங்கள். பாதுகாப்பான வெப்பநிலை வந்ததும் எச்சரிக்கை தானாக மூடப்படும்.',
  ].join('\n'),
  alertPhc: (p) => [
    '🚨🚨 <b>நிலை 3 — சுகாதார நிலையம்</b>',
    `${p.baby}, ${p.village}`,
    `${p.age} நாள் · ${p.kg} kg`,
    `வெப்பநிலை: <b>${p.t}°C</b> (${p.time})`,
    `ஆஷா: ${p.asha} · செவிலியர்: ${p.nurse}`,
    `${p.mins} நிமிடங்களுக்குப் பிறகும் பாதுகாப்பாக இல்லை. பரிந்துரை / வாகன ஏற்பாடு செய்யுங்கள்.`,
  ].join('\n'),
  escalated: (level, who, b) => level === 2
    ? `📣 ${b} பற்றி செவிலியர் ${who} அவர்களுக்குத் தகவல் அனுப்பப்பட்டது. குழந்தையைச் சூடாக வைத்திருங்கள்.`
    : `📣 ${b} பற்றி சுகாதார நிலையத்துக்கு (${who}) தகவல் அனுப்பப்பட்டது.`,
  resolved: (b, t, mins) => `✅ <b>எச்சரிக்கை மூடப்பட்டது</b>: ${b} இப்போது சூடாக உள்ளது (${t}°C). மொத்த நேரம்: ${mins} நிமிடம்.`,
  unresolved: (b, mins) => `⛔ <b>இன்னும் தீர்க்கப்படவில்லை</b>: ${b} — ${mins} நிமிடமாகப் பாதுகாப்பான வெப்பநிலை இல்லை. உடனடி நடவடிக்கை தேவை.`,
  noOpenAlerts: '✅ திறந்த எச்சரிக்கைகள் இல்லை.',
  openAlert: (b, t, level, mins) => `🚨 ${b} — ${t}°C · நிலை ${level} · ${mins} நிமிடமாக`,
  urgentNow: (b, what) => [
    `🚨 ${b}: ${what} — <b>ஆபத்து அறிகுறி</b>`,
    '<b>செவிலியருக்கு இப்போதே தகவல் அனுப்பப்பட்டது.</b> அதுவரை:',
    '• குழந்தையை தாயின் மார்போடு தோலோடு தோல் வைக்கவும்',
    '• தலை, கை, கால்களை மூடவும்',
    '• தாய்ப்பால் கொடுக்கவும்',
    'வெப்பநிலையை அனுப்புங்கள். பாதுகாப்பான வெப்பநிலை (36.5°C) வந்தால் மட்டுமே எச்சரிக்கை மூடப்படும்.',
  ].join('\n'),
  watchStarted: (b, what, mins) => [
    `⚠️ ${b}: ${what} — சற்று குளிர்`,
    '• தாயின் மார்போடு வைக்கவும், தலை-கால் மூடவும், பால் கொடுக்கவும்',
    `<b>${mins} நிமிடத்தில்</b> மீண்டும் பாருங்கள். அப்போதும் குளிராக இருந்தால் செவிலியருக்கு தகவல் போகும்.`,
  ].join('\n'),
  nurseGoing: (nurse, b) => `🏃‍♀️ செவிலியர் ${nurse} ${b} க்காக வருகிறார். குழந்தையை சூடாக வைக்கவும்.`,
  resolvedBy: (b, who, mins) => `✅ <b>எச்சரிக்கை மூடப்பட்டது</b>: ${who} ${b} ஐ பார்த்துவிட்டார். மொத்த நேரம்: ${mins} நிமிடம்.`,
  signsLabel: 'ஆபத்து அறிகுறிகள்',
};

const en: AlertStrings = {
  babyName: (m) => `${m}'s baby`,
  notANumber: 'Send only the temperature, e.g. <code>36.5</code> or <code>2 36.5</code>',
  outOfRange: (v) => `${v} doesn't look like a temperature. Check the thermometer and send again (e.g. <code>36.5</code>).`,
  noPlan: 'No list yet. Send <code>/tonight</code> to get one.',
  badIndex: (n, max) => `There is no baby number ${n} on the list (1 to ${max}).`,
  planDone: 'Every baby on the list has a reading. To update one, send its number and temperature, e.g. <code>2 36.5</code>',
  nameNotFound: 'That name is not on the list. Send the baby\'s number, e.g. <code>2 36.5</code>',
  whichBaby: 'More than one baby has an open alert. Send the baby\'s number too, e.g. <code>2 36.5</code>',
  fConv: (f, c) => `(${f}°F = ${c}°C)`,
  normal: (b, t) => `✅ ${b}: ${t}°C — normal. Thank you!`,
  next: (n, b) => `Next: <b>${n}.</b> ${b}`,
  coldStress: (b, t) => `⚠️ ${b}: ${t}°C — slightly cold.\nSkin-to-skin with the mother, cover head and feet, breastfeed. Check again in 1 hour.`,
  fever: (b, t) => `🌡️ ${b}: ${t}°C — fever. Please tell the ANM today.`,
  hypo: (b, t, mins) => [
    `🚨 ${b}: ${t}°C — <b>DANGEROUSLY COLD!</b>`,
    'Do this NOW:',
    '• Skin-to-skin on the mother\'s chest',
    '• Cover head, hands and feet',
    '• Breastfeed',
    '• Close windows, warm the room',
    `Send a new temperature within <b>${mins} minutes</b>. If it is below 36.5°C, the nurse will be alerted.`,
  ].join('\n'),
  stillCold: (b, t) => `❄️ ${b}: ${t}°C — still cold. Keep warming and send again. The alert stays open.`,
  alertNurse: (p) => [
    '🚨 <b>Cold baby — needs help</b>',
    `${p.baby}, ${p.village}`,
    `${p.age} days · ${p.kg} kg`,
    `Temperature: <b>${p.t}°C</b> (${p.time})`,
    `ASHA: ${p.asha} — no safe reading for ${p.mins} min.`,
    'Please call or visit now. The alert closes by itself when a safe reading arrives.',
  ].join('\n'),
  alertPhc: (p) => [
    '🚨🚨 <b>Level 3 — health centre</b>',
    `${p.baby}, ${p.village}`,
    `${p.age} days · ${p.kg} kg`,
    `Temperature: <b>${p.t}°C</b> (${p.time})`,
    `ASHA: ${p.asha} · Nurse: ${p.nurse}`,
    `Still not safe after ${p.mins} min. Please arrange referral / transport.`,
  ].join('\n'),
  escalated: (level, who, b) => level === 2
    ? `📣 Nurse ${who} has been alerted about ${b}. Keep the baby warm.`
    : `📣 The health centre (${who}) has been alerted about ${b}.`,
  resolved: (b, t, mins) => `✅ <b>Alert closed</b>: ${b} is warm again (${t}°C). Total time: ${mins} min.`,
  unresolved: (b, mins) => `⛔ <b>Still unresolved</b>: ${b} — no safe reading for ${mins} min. Urgent action needed.`,
  noOpenAlerts: '✅ No open alerts.',
  openAlert: (b, t, level, mins) => `🚨 ${b} — ${t}°C · level ${level} · ${mins} min`,
  urgentNow: (b, what) => [
    `🚨 ${b}: ${what} — <b>danger sign</b>`,
    '<b>The nurse has been alerted now.</b> Until she comes:',
    '• Skin-to-skin on the mother\'s chest',
    '• Cover head, hands and feet',
    '• Keep breastfeeding',
    'Send the temperature. The alert closes only on a safe reading (36.5°C).',
  ].join('\n'),
  watchStarted: (b, what, mins) => [
    `⚠️ ${b}: ${what} — slightly cold`,
    '• Skin-to-skin, cover head and feet, breastfeed',
    `Check again in <b>${mins} minutes</b>. If still cold, the nurse will be alerted.`,
  ].join('\n'),
  nurseGoing: (nurse, b) => `🏃‍♀️ Nurse ${nurse} is on her way to ${b}. Keep the baby warm.`,
  resolvedBy: (b, who, mins) => `✅ <b>Alert closed</b>: ${who} has seen ${b}. Total time: ${mins} min.`,
  signsLabel: 'Danger signs',
};

export const A: Record<Lang, AlertStrings> = { hi, ta, en };
