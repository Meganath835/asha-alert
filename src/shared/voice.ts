import { PollyClient, SynthesizeSpeechCommand } from '@aws-sdk/client-polly';

const polly = new PollyClient({});

/** Hindi speech from Polly's neural voice Kajal (bilingual Hindi/Indian English). */
export async function hindiSpeech(text: string): Promise<Uint8Array> {
  const res = await polly.send(new SynthesizeSpeechCommand({
    Engine: 'neural',
    VoiceId: 'Kajal',
    LanguageCode: 'hi-IN',
    OutputFormat: 'mp3',
    Text: text,
  }));
  return res.AudioStream!.transformToByteArray();
}
