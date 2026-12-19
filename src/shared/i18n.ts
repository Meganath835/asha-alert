/**
 * Every word the bot says, in Hindi (hi), Tamil (ta) and English (en).
 * To fix wording, edit here only.
 *
 * Voice: Polly has Hindi and Indian-English voices but no Tamil voice,
 * so Tamil users get Tamil text plus an Indian-English voice note.
 */
import type { ColdLevel } from './forecast';
import type { Role } from './db';

export type Lang = 'hi' | 'ta' | 'en';
export const LANGS: Lang[] = ['hi', 'ta', 'en'];
export const LANG_NAME: Record<Lang, string> = { hi: 'हिन्दी', ta: 'தமிழ்', en: 'English' };

export type Reason = 'FIRST_WEEK' | 'NO_VISIT' | 'VERY_LBW' | 'LBW' | 'WAS_COLD';

/** Which language the voice note is spoken in, per user language. */
export const VOICE_LANG: Record<Lang, 'hi' | 'en'> = { hi: 'hi', ta: 'en', en: 'en' };

/** Turns a Telegram language_code into one of ours (default Hindi). */
export function toLang(code?: string): Lang {
  const c = (code ?? '').toLowerCase().slice(0, 2);
  return (LANGS as string[]).includes(c) ? (c as Lang) : 'hi';
}

/**
 * Picks the localised field: name → nameHi / nameTa / name.
 * Falls back to the plain field if a translation is missing.
 */
export function local<O extends object>(obj: O | undefined, field: string, lang: Lang): string {
  if (!obj) return '?';
  const rec = obj as Record<string, unknown>;
  const suffix = lang === 'hi' ? 'Hi' : lang === 'ta' ? 'Ta' : '';
  return String(rec[field + suffix] ?? rec[field] ?? '?');
}

interface Strings {
  // ---- Voice note ----
  greeting: (name: string) => string;
  weather: (village: string, minC: string, level: ColdLevel) => string;
  weatherUnknown: (village: string) => string;
  noBabies: string;
  seeFirst: string;
  ordinals: string[];
  babyVoice: (mother: string, village: string, ageDays: number, reasons: string) => string;
  moreInList: (n: number) => string;
  closing: string[];
  level: Record<ColdLevel, string>;
  reason: Record<Reason, string>;
  // ---- Text list ----
  caption: (name: string) => string;
  listHeader: (date: string) => string;
  babyText: (mother: string, village: string, ageDays: number, kg: number) => string;
  noBabiesText: string;
  howToReply: string[];
  // ---- Bot replies ----
  help: string[];
  role: Record<Role, string>;
  joinNeedsCode: string;
  joinNotFound: (code: string) => string;
  joined: (name: string, role: string) => string;
  notJoined: string;
  ashaOnly: string;
  building: string;
  received: (text: string) => string;
  error: string;
  langMenu: string;
  langSet: string;
}

const hi: Strings = {
  greeting: (name) => `नमस्ते ${name} जी।`,
  weather: (v, t, level) => `कल ${v} में सबसे कम तापमान ${t} डिग्री रहेगा, ${hi.level[level]}।`,
  weatherUnknown: (v) => `कल ${v} के मौसम की जानकारी नहीं मिली, इसलिए सावधानी रखें।`,
  noBabies: 'कल किसी नवजात शिशु की विशेष जाँच की ज़रूरत नहीं है। धन्यवाद।',
  seeFirst: 'कल सबसे पहले इन शिशुओं को देखें।',
  ordinals: ['पहला', 'दूसरा', 'तीसरा', 'चौथा', 'पाँचवाँ'],
  babyVoice: (m, v, d, r) => `${m} का शिशु, ${v}, ${d} दिन का${r ? `, ${r}` : ''}।`,
  moreInList: (n) => `बाकी ${n} शिशुओं की सूची संदेश में है।`,
  closing: [
    'हर शिशु का तापमान लेकर सिर्फ़ नंबर भेजें।',
    'शिशु को माँ की छाती से लगाकर रखें, सिर और पैर ढककर रखें।',
    'धन्यवाद।',
  ],
  level: {
    SEVERE: 'बहुत ज़्यादा ठंड रहेगी',
    COLD: 'ठंड रहेगी',
    COOL: 'हल्की ठंड रहेगी',
    NORMAL: 'मौसम सामान्य रहेगा',
    UNKNOWN: 'मौसम की जानकारी नहीं मिली',
  },
  reason: {
    FIRST_WEEK: 'पहला हफ़्ता',
    NO_VISIT: 'विज़िट नहीं हुई',
    VERY_LBW: 'बहुत कम वज़न',
    LBW: 'कम वज़न',
    WAS_COLD: 'पिछली बार ठंडा',
  },
  caption: (name) => `👩‍⚕️ <b>${name} जी</b>, कल की ठंड चेतावनी`,
  listHeader: (d) => `🗓️ <b>कल की सूची (${d})</b>`,
  babyText: (m, v, d, kg) => `${m} का शिशु · ${v} · ${d} दिन · ${kg} kg`,
  noBabiesText: 'कल किसी शिशु की विशेष जाँच नहीं।',
  howToReply: [
    '🌡️ <b>जवाब कैसे दें:</b>',
    '<code>36.5</code> → सूची के अगले शिशु का तापमान',
    '<code>2 36.5</code> → शिशु नंबर 2 का तापमान',
  ],
  help: [
    '🙏 <b>नमस्ते! शिशु ठंड सुरक्षा सेवा</b>',
    '',
    'हर शाम आपको एक आवाज़ संदेश मिलेगा कि कल किन शिशुओं को पहले देखना है।',
    'शिशु का तापमान सिर्फ़ एक नंबर में भेजें, जैसे <code>36.5</code>',
    '',
    'पहली बार: अपना कोड भेजें, जैसे <code>/join ASHA-1</code>',
    'कल की सूची अभी पाने के लिए: <code>/tonight</code>',
    'भाषा बदलने के लिए: <code>/lang</code>',
    'खुली चेतावनियाँ देखने के लिए: <code>/alerts</code>',
  ],
  role: { ASHA: 'आशा', NURSE: 'नर्स (ANM)', PHC: 'स्वास्थ्य केंद्र' },
  joinNeedsCode: 'कोड के साथ भेजें, जैसे <code>/join ASHA-1</code>',
  joinNotFound: (c) => `❌ कोड <code>${c}</code> नहीं मिला।`,
  joined: (n, r) => `✅ जुड़ गए: <b>${n}</b> — ${r}`,
  notJoined: 'आप अभी जुड़े नहीं हैं। पहले <code>/join ASHA-1</code> भेजें।',
  ashaOnly: 'यह सिर्फ़ आशा के लिए है। पहले <code>/join ASHA-1</code> भेजें।',
  building: '⏳ कल की सूची बन रही है…',
  received: (t) => `📩 मिला: <code>${t}</code>`,
  error: '⚠️ कुछ गड़बड़ हुई, कृपया दोबारा भेजें।',
  langMenu: 'भाषा चुनें:',
  langSet: '✅ भाषा: हिन्दी',
};

const ta: Strings = {
  greeting: (name) => `வணக்கம் ${name} அவர்களே.`,
  weather: (v, t, level) => `நாளை ${v} பகுதியில் குறைந்தபட்ச வெப்பநிலை ${t} டிகிரி இருக்கும், ${ta.level[level]}.`,
  weatherUnknown: (v) => `நாளை ${v} பகுதிக்கான வானிலை தகவல் கிடைக்கவில்லை, கவனமாக இருங்கள்.`,
  noBabies: 'நாளை எந்தக் குழந்தைக்கும் சிறப்புப் பரிசோதனை தேவையில்லை. நன்றி.',
  seeFirst: 'நாளை முதலில் இந்தக் குழந்தைகளைப் பாருங்கள்.',
  ordinals: ['முதலாவது', 'இரண்டாவது', 'மூன்றாவது', 'நான்காவது', 'ஐந்தாவது'],
  babyVoice: (m, v, d, r) => `${m} அவர்களின் குழந்தை, ${v}, ${d} நாள்${r ? `, ${r}` : ''}.`,
  moreInList: (n) => `மீதமுள்ள ${n} குழந்தைகளின் பட்டியல் செய்தியில் உள்ளது.`,
  closing: [
    'ஒவ்வொரு குழந்தையின் வெப்பநிலையையும் எண்ணாக மட்டும் அனுப்புங்கள்.',
    'குழந்தையைத் தாயின் மார்போடு அணைத்து வையுங்கள், தலையையும் கால்களையும் மூடி வையுங்கள்.',
    'நன்றி.',
  ],
  level: {
    SEVERE: 'கடும் குளிர் இருக்கும்',
    COLD: 'குளிர் இருக்கும்',
    COOL: 'லேசான குளிர் இருக்கும்',
    NORMAL: 'வானிலை சாதாரணமாக இருக்கும்',
    UNKNOWN: 'வானிலை தகவல் கிடைக்கவில்லை',
  },
  reason: {
    FIRST_WEEK: 'முதல் வாரம்',
    NO_VISIT: 'வீட்டு வருகை இல்லை',
    VERY_LBW: 'மிகக் குறைந்த எடை',
    LBW: 'குறைந்த எடை',
    WAS_COLD: 'கடந்த முறை குளிர்ந்திருந்தது',
  },
  caption: (name) => `👩‍⚕️ <b>${name}</b>, நாளைக்கான குளிர் எச்சரிக்கை (குரல்: ஆங்கிலம்)`,
  listHeader: (d) => `🗓️ <b>நாளைய பட்டியல் (${d})</b>`,
  babyText: (m, v, d, kg) => `${m} அவர்களின் குழந்தை · ${v} · ${d} நாள் · ${kg} kg`,
  noBabiesText: 'நாளை எந்தக் குழந்தைக்கும் சிறப்புப் பரிசோதனை இல்லை.',
  howToReply: [
    '🌡️ <b>பதில் அனுப்புவது எப்படி:</b>',
    '<code>36.5</code> → பட்டியலில் அடுத்த குழந்தையின் வெப்பநிலை',
    '<code>2 36.5</code> → குழந்தை எண் 2-இன் வெப்பநிலை',
  ],
  help: [
    '🙏 <b>வணக்கம்! பச்சிளம் குழந்தை குளிர் பாதுகாப்பு சேவை</b>',
    '',
    'ஒவ்வொரு மாலையும், நாளை எந்தக் குழந்தைகளை முதலில் பார்க்க வேண்டும் என்று ஒரு குரல் செய்தி வரும்.',
    'குழந்தையின் வெப்பநிலையை ஒரு எண்ணாக மட்டும் அனுப்புங்கள், உதாரணம் <code>36.5</code>',
    '',
    'முதல் முறை: உங்கள் குறியீட்டை அனுப்புங்கள், உதாரணம் <code>/join ASHA-1</code>',
    'நாளைய பட்டியலை இப்போதே பெற: <code>/tonight</code>',
    'மொழியை மாற்ற: <code>/lang</code>',
    'திறந்த எச்சரிக்கைகளைப் பார்க்க: <code>/alerts</code>',
  ],
  role: { ASHA: 'ஆஷா', NURSE: 'செவிலியர் (ANM)', PHC: 'ஆரம்ப சுகாதார நிலையம்' },
  joinNeedsCode: 'குறியீட்டுடன் அனுப்புங்கள், உதாரணம் <code>/join ASHA-1</code>',
  joinNotFound: (c) => `❌ குறியீடு <code>${c}</code> கிடைக்கவில்லை.`,
  joined: (n, r) => `✅ இணைக்கப்பட்டது: <b>${n}</b> — ${r}`,
  notJoined: 'நீங்கள் இன்னும் இணையவில்லை. முதலில் <code>/join ASHA-1</code> அனுப்புங்கள்.',
  ashaOnly: 'இது ஆஷா பணியாளர்களுக்கு மட்டும். முதலில் <code>/join ASHA-1</code> அனுப்புங்கள்.',
  building: '⏳ நாளைய பட்டியல் தயாராகிறது…',
  received: (t) => `📩 பெறப்பட்டது: <code>${t}</code>`,
  error: '⚠️ ஏதோ தவறு நடந்தது, மீண்டும் அனுப்புங்கள்.',
  langMenu: 'மொழியைத் தேர்ந்தெடுங்கள்:',
  langSet: '✅ மொழி: தமிழ்',
};

const en: Strings = {
  greeting: (name) => `Hello ${name}.`,
  weather: (v, t, level) => `Tomorrow in ${v}, the lowest temperature will be ${t} degrees. ${en.level[level]}.`,
  weatherUnknown: (v) => `We could not get tomorrow's weather for ${v}, so please be careful.`,
  noBabies: 'No newborn needs a special check tomorrow. Thank you.',
  seeFirst: 'Tomorrow, please see these babies first.',
  ordinals: ['First', 'Second', 'Third', 'Fourth', 'Fifth'],
  babyVoice: (m, v, d, r) => `${m}'s baby, ${v}, ${d} days old${r ? `, ${r}` : ''}.`,
  moreInList: (n) => `The other ${n} babies are in the message list.`,
  closing: [
    'Check each baby\'s temperature and send just the number.',
    'Keep the baby skin-to-skin with the mother, with the head and feet covered.',
    'Thank you.',
  ],
  level: {
    SEVERE: 'It will be very cold',
    COLD: 'It will be cold',
    COOL: 'It will be slightly cold',
    NORMAL: 'The weather will be normal',
    UNKNOWN: 'Weather not available',
  },
  reason: {
    FIRST_WEEK: 'first week',
    NO_VISIT: 'no visit scheduled',
    VERY_LBW: 'very low weight',
    LBW: 'low weight',
    WAS_COLD: 'was cold last time',
  },
  caption: (name) => `👩‍⚕️ <b>${name}</b>, tomorrow's cold alert`,
  listHeader: (d) => `🗓️ <b>Tomorrow's list (${d})</b>`,
  babyText: (m, v, d, kg) => `${m}'s baby · ${v} · ${d} days · ${kg} kg`,
  noBabiesText: 'No special checks needed tomorrow.',
  howToReply: [
    '🌡️ <b>How to reply:</b>',
    '<code>36.5</code> → temperature of the next baby on the list',
    '<code>2 36.5</code> → temperature of baby number 2',
  ],
  help: [
    '🙏 <b>Hello! Newborn Cold Safety Service</b>',
    '',
    'Every evening you get a voice note saying which babies to see first tomorrow.',
    'Send the baby\'s temperature as one number, e.g. <code>36.5</code>',
    '',
    'First time: send your code, e.g. <code>/join ASHA-1</code>',
    'Get tomorrow\'s list now: <code>/tonight</code>',
    'Change language: <code>/lang</code>',
    'See open alerts: <code>/alerts</code>',
  ],
  role: { ASHA: 'ASHA', NURSE: 'Nurse (ANM)', PHC: 'Health centre' },
  joinNeedsCode: 'Send it with your code, e.g. <code>/join ASHA-1</code>',
  joinNotFound: (c) => `❌ Code <code>${c}</code> not found.`,
  joined: (n, r) => `✅ Linked: <b>${n}</b> — ${r}`,
  notJoined: 'You are not linked yet. Send <code>/join ASHA-1</code> first.',
  ashaOnly: 'This is for ASHAs only. Send <code>/join ASHA-1</code> first.',
  building: '⏳ Preparing tomorrow\'s list…',
  received: (t) => `📩 Received: <code>${t}</code>`,
  error: '⚠️ Something went wrong, please send again.',
  langMenu: 'Choose a language:',
  langSet: '✅ Language: English',
};

export const S: Record<Lang, Strings> = { hi, ta, en };

/** The /lang menu is the same in every language. */
export const LANG_OPTIONS = LANGS.map((l) => `<code>/lang ${l}</code> — ${LANG_NAME[l]}`).join('\n');
