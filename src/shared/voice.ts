import { PollyClient, SynthesizeSpeechCommand } from '@aws-sdk/client-polly';

const polly = new PollyClient({});

/**
 * Speech from Polly's neural voice Kajal, which speaks both Hindi and
 * Indian English. (Polly has no Tamil voice; see VOICE_LANG in i18n.ts.)
 */
export async function speech(text: string, lang: 'hi' | 'en'): Promise<Uint8Array> {
  const res = await polly.send(new SynthesizeSpeechCommand({
    Engine: 'neural',
    VoiceId: 'Kajal',
    LanguageCode: lang === 'hi' ? 'hi-IN' : 'en-IN',
    OutputFormat: 'mp3',
    Text: text,
  }));
  return res.AudioStream!.transformToByteArray();
}
