/**
 * Voice-note agent. The ASHA speaks in her own words ("Pooja ka bachcha doodh
 * nahi pi raha, haath pair thande hain") and Claude, through Amazon Bedrock,
 * works out which baby she means, which newborn danger signs she described,
 * and writes the nurse's handover.
 *
 * What the agent may do: look up tonight's list and a baby's history, record
 * findings, ask one follow-up question.
 * What it may NOT do (enforced in code, not just the prompt):
 *   - lower risk or close an alert (escalation.ts gets canClose: false)
 *   - drop an uncertain sign: "unsure" signs are treated as present
 * Ranking, escalation and closing stay deterministic code.
 *
 * The tools are injected, so the eval (scripts/eval-agent.ts) runs the same
 * agent against a fixed list without touching DynamoDB.
 */
import Anthropic from '@anthropic-ai/sdk';
import { AnthropicBedrock } from '@anthropic-ai/bedrock-sdk';
import { DANGER_SIGNS, DangerSign, isDangerSign } from './signs';

// A cross-region inference profile: the plain model id isn't served in every region (ap-south-1 included).
export const AGENT_MODEL = process.env.AGENT_MODEL ?? 'global.anthropic.claude-opus-5-5';

export interface ListBaby {
  n: number;              // position on tonight's list
  babyId: string;
  mother: string;         // as the ASHA would say it, plus other spellings
  otherNames: string[];
  village: string;
  ageDays: number;
  weightKg: number;
  openAlert?: { level: number; signs: string[]; lastTempC?: number };
}

export interface BabyHistory {
  readings: { at: string; tempC?: number; observation?: string; signs?: string[] }[];
}

export interface AgentTools {
  tonightList(): Promise<ListBaby[]>;
  babyHistory(babyId: string): Promise<BabyHistory>;
}

export interface Finding {
  babyId: string | null;   // null when the agent could not tell which baby
  signs: DangerSign[];     // heard clearly
  unsureSigns: DangerSign[]; // maybe present: treated as present
  tempC?: number;
  handoverHi: string;
  handoverEn: string;
}

export interface AgentResult {
  findings: Finding[];
  questionHi?: string;
  questionEn?: string;
  error?: string;
  toolCalls: string[];     // for the eval and the logs
}

/** Signs to act on: the clear ones plus the unsure ones (never fewer). */
export const effectiveSigns = (f: Finding): DangerSign[] => [...new Set([...f.signs, ...f.unsureSigns])];

const SYSTEM = `You help ASHA workers (village health workers in India) report on newborn babies during cold weather.
The ASHA speaks a short voice note in Hindi, Hinglish, Tamil or English. You get the speech-to-text transcript, which may contain recognition errors and misspelled names.

Your job:
1. Call get_tonight_list to see which babies she is visiting.
2. Work out which baby or babies the note is about, by the mother's name ("Pooja ka bachcha" = Pooja's baby), the list number ("teesra", "number 2"), the village or the age. If the note is about a baby that is not on the list, or you cannot tell, use baby_id "unknown".
3. Optionally call get_baby_history if earlier readings help you understand the note.
4. Call record_findings once per baby mentioned.
5. If anything important is unclear (which baby, or whether a sign is present), also call ask_followup with ONE short question.

Danger signs (newborn home-visit checklist). Map what she says to these codes:
- NOT_FEEDING: not feeding / not sucking / "doodh nahi pi raha", "doodh chhod diya", "chooste nahi"
- LETHARGY: drowsy, floppy, hard to wake, moves less / "sust hai", "hil nahi raha", "neend se nahi uthta", "dheela"
- FAST_BREATHING: breathing fast / "tezi se saans", "saans phool rahi", "hanf raha"
- CHEST_INDRAWING: chest pulling in, grunting / "chhati andar dhans rahi", "pasli chal rahi", "seene mein khichav", "ghur-ghur"
- CONVULSIONS: fits, jerking, stiffening / "jhatke", "daura", "akad gaya"
- COLD_TO_TOUCH: cold body, hands or feet / "thanda hai", "haath pair thande", "badan thanda"
- HOT_TO_TOUCH: feels hot, fever / "garam hai", "bukhar", "tap raha hai"
- YELLOW_PALMS_SOLES: yellow palms or soles / "hatheli peeli", "talve peele", "bahut peela"
- UMBILICUS_INFECTED: cord stump red, swollen or with pus / "naal laal", "naabhi mein mawad", "naal se paani"

Rules that matter more than anything else:
- A missed danger sign can kill a baby. An extra one only means a nurse visit. When in doubt, include the sign in unsure_signs; unsure signs are treated exactly like present signs.
- Read every clause. A note can sound reassuring and still contain a danger sign: "saans theek hai lekin seene mein khichav hai" = CHEST_INDRAWING (the breathing rate is fine, but there is indrawing). "Doodh pi raha hai par haath pair thande hain" = COLD_TO_TOUCH.
- Only leave a sign out when she clearly says it is absent ("saans theek hai", "doodh achhe se pi raha", "bukhar nahi hai").
- You never decide that a baby is fine and you never close or lower an alert. You only report what was said.
- If she gives a temperature, put it in temperature_c in Celsius (convert Fahrenheit: 97.5 F = 36.4 C). Do not guess a temperature that was not said.
- handover_hi and handover_en: 1-2 short sentences for the nurse: which baby, what the ASHA observed, what she has done (for example skin-to-skin). Use only facts from the note.

Use the tools for every answer. Do not reply with plain text.`;

const signEnum = { type: 'string', enum: [...DANGER_SIGNS] } as const;

const TOOLS: Anthropic.Tool[] = [
  {
    name: 'get_tonight_list',
    description: "Returns tonight's visit list for this ASHA: list number, baby id, mother's name and other spellings, village, age in days, birth weight, and any open alert.",
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_baby_history',
    description: 'Returns the most recent checks of one baby (temperatures, taps, danger signs).',
    input_schema: {
      type: 'object',
      properties: { baby_id: { type: 'string', description: 'Baby id from get_tonight_list' } },
      required: ['baby_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'record_findings',
    description: 'Records what the ASHA reported about ONE baby. Call once per baby mentioned. The system decides the action (warming advice, nurse alert) from these findings.',
    input_schema: {
      type: 'object',
      properties: {
        baby_id: { type: 'string', description: 'Baby id from the list, or "unknown" if you cannot tell which baby' },
        signs: { type: 'array', items: signEnum, description: 'Danger signs she clearly described' },
        unsure_signs: { type: 'array', items: signEnum, description: 'Danger signs that may be present (unclear wording or transcript). Treated as present.' },
        temperature_c: { type: 'number', description: 'Temperature in Celsius if she said one' },
        handover_hi: { type: 'string', description: 'Nurse handover in Hindi (Devanagari), 1-2 sentences' },
        handover_en: { type: 'string', description: 'Nurse handover in English, 1-2 sentences' },
      },
      required: ['baby_id', 'signs', 'unsure_signs', 'handover_hi', 'handover_en'],
      additionalProperties: false,
    },
  },
  {
    name: 'ask_followup',
    description: 'Asks the ASHA one short follow-up question when something important is unclear.',
    input_schema: {
      type: 'object',
      properties: {
        question_hi: { type: 'string' },
        question_en: { type: 'string' },
      },
      required: ['question_hi', 'question_en'],
      additionalProperties: false,
    },
  },
].map((t) => ({ ...t, strict: true }) as Anthropic.Tool);

let client: AnthropicBedrock | undefined;
const getClient = () => (client ??= new AnthropicBedrock({ awsRegion: process.env.BEDROCK_REGION ?? process.env.AWS_REGION }));

// Strict tools and effort make the agent sturdier, but if this Bedrock region
// refuses either, the note must still be read: retry once without them.
let plainRequests = false;
async function create(c: AnthropicBedrock, params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message> {
  if (!plainRequests) {
    try { return await c.messages.create(params); } catch (e) {
      if ((e as { status?: number }).status !== 400) throw e;
      console.error('Bedrock refused strict tools/effort, retrying without', (e as Error).message);
      plainRequests = true;
    }
  }
  const { output_config: _drop, ...rest } = params;
  return c.messages.create({ ...rest, tools: rest.tools?.map((t) => ({ ...t, strict: undefined }) as Anthropic.Tool) });
}

export async function analyzeNote(note: string, tools: AgentTools, opts: { model?: string; client?: AnthropicBedrock } = {}): Promise<AgentResult> {
  const c = opts.client ?? getClient();
  const result: AgentResult = { findings: [], toolCalls: [] };
  let list: ListBaby[] | undefined;
  const messages: Anthropic.MessageParam[] = [
    { role: 'user', content: `Voice note transcript:\n"""\n${note.trim()}\n"""` },
  ];

  for (let turn = 0; turn < 8; turn++) {
    const res = await create(c, {
      model: opts.model ?? AGENT_MODEL,
      max_tokens: 16000,
      system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } }],
      tools: TOOLS,
      output_config: { effort: 'high' },
      messages,
    });

    if (res.stop_reason === 'refusal' || res.stop_reason === 'max_tokens') {
      result.error = `stopped: ${res.stop_reason}`;
      return result;
    }
    messages.push({ role: 'assistant', content: res.content });
    const calls = res.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
    if (!calls.length) break; // end_turn

    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const call of calls) {
      result.toolCalls.push(call.name);
      try {
        const out = await runTool(call, tools, result, () => list, (l) => { list = l; });
        results.push({ type: 'tool_result', tool_use_id: call.id, content: JSON.stringify(out) });
      } catch (e) {
        results.push({ type: 'tool_result', tool_use_id: call.id, content: String((e as Error).message ?? e), is_error: true });
      }
    }
    messages.push({ role: 'user', content: results });
  }

  if (!result.findings.length && !result.questionHi) result.error = 'The agent recorded nothing';
  return result;
}

async function runTool(
  call: Anthropic.ToolUseBlock, tools: AgentTools, result: AgentResult,
  getList: () => ListBaby[] | undefined, setList: (l: ListBaby[]) => void,
): Promise<unknown> {
  const input = call.input as Record<string, unknown>;
  switch (call.name) {
    case 'get_tonight_list': {
      const l = await tools.tonightList();
      setList(l);
      return l;
    }
    case 'get_baby_history':
      return tools.babyHistory(String(input.baby_id));
    case 'record_findings': {
      const list = getList() ?? (await tools.tonightList());
      const id = String(input.baby_id ?? 'unknown');
      const known = list.some((b) => b.babyId === id);
      const signs = asSigns(input.signs);
      const unsure = asSigns(input.unsure_signs).filter((s) => !signs.includes(s));
      const t = typeof input.temperature_c === 'number' && input.temperature_c >= 30 && input.temperature_c <= 43
        ? Math.round(input.temperature_c * 10) / 10 : undefined;
      result.findings.push({
        babyId: known ? id : null,
        signs, unsureSigns: unsure, tempC: t,
        handoverHi: String(input.handover_hi ?? ''), handoverEn: String(input.handover_en ?? ''),
      });
      return { recorded: true, matched_baby: known };
    }
    case 'ask_followup':
      result.questionHi = String(input.question_hi ?? '');
      result.questionEn = String(input.question_en ?? '');
      return { asked: true };
    default:
      throw new Error(`Unknown tool ${call.name}`);
  }
}

const asSigns = (x: unknown): DangerSign[] =>
  Array.isArray(x) ? [...new Set(x.map(String).filter(isDangerSign))] : [];
