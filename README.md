# Godh (गोद)

**The coldest babies rise to the top. Silence counts as a report.**

*Godh* means "lap" in Hindi: skin-to-skin in the mother's lap is the first treatment for a cold newborn.

Cold waves can push healthy newborns into dangerous hypothermia, and the day 14–42 period has no planned home visit. ASHA workers already juggle several apps, so this system adds **no app to install**:

1. **Every evening at 6 PM** it checks tomorrow's forecast for each village and ranks each ASHA's newborns, smallest and youngest first.
2. The ASHA gets a **phone notification** (Web Push from her personal link: no app store, no Telegram, no WhatsApp approval needed) that opens tonight's list, with a Hindi voice note.
3. For each baby she taps **one button**: ✅ Warm · ⚠️ Cold to touch · 🚨 Very cold (works without a thermometer), or types a temperature.
4. Or she **speaks a voice note** in her own words. A Claude agent on Amazon Bedrock picks out the newborn danger signs, matches the baby, and writes the nurse's handover. **It can only raise risk, never lower it or close an alert.**
5. **Very cold or any danger sign → the nurse is alerted at once.** Cold to touch → warming steps and a recheck timer; the nurse is alerted only if the baby is still cold. No answer → health centre.
6. The nurse sees a **live board** with countdowns and taps **I'm going** / **Resolved**. An alert closes **only on a safe reading or the nurse's tap**.
7. **Silence counts as a report.** At the visit deadline (12:00) any top-3 baby with no report gets the ASHA a nudge and shows as **UNCHECKED** on the nurse's board with **I'll call her**. Still nothing at 13:00 → a normal alert starting at the nurse. Most alert systems wait for someone to say a baby is cold; Godh also notices when nobody says anything.
8. **Tonight's cold map.** The nurse's board opens with her villages, coldest first, and how many top-ranked babies in each have been checked, so she can plan before anything goes wrong.

Built on AWS: EventBridge, Lambda, Step Functions, DynamoDB, Polly, Transcribe, Claude in Amazon Bedrock, S3. Telegram still works as an extra channel.

> **Status:** Built, deployed and tested (phases 1–5). See [docs/PROGRESS.md](docs/PROGRESS.md).

## Architecture

![Architecture diagram](docs/architecture.png)

*Editable source: [docs/architecture.svg](docs/architecture.svg).*

## Build phases

The project was built in 7 phases over 4 days (17–20 Dec 2026). Each phase ends with something you can try on a phone. The full checklist is in [docs/PROGRESS.md](docs/PROGRESS.md).

| # | Phase | What it delivers | Main AWS pieces | Status |
|---|---|---|---|---|
| 0 | **Setup** | AWS account (IAM user, MFA, $5 budget alert), AWS CLI, Telegram bot from @BotFather, token stored safely | IAM, Budgets, SSM Parameter Store | ✅ |
| 1 | **Foundation** | The bot answers from AWS: `/start`, `/join ASHA-1`, `/whoami`. Database with test villages, workers and babies | CDK, DynamoDB, Lambda + function URL | ✅ |
| 2 | **Evening voice alert** | Every day at 6 PM: tomorrow's forecast per village → babies ranked by risk → voice note + numbered list to each ASHA. Hindi, Tamil and English (`/lang`) | EventBridge, Lambda, Polly, Open-Meteo | ✅ |
| 3 | **Replies & escalation** | ASHA replies with a temperature (°C or °F, `2 36.5`, Hindi/Tamil digits). Below 35.5 °C: warming steps now, then nurse → health centre if no safe reading. A safe reading closes it | Step Functions (task tokens), Lambda | ✅ |
| 4 | **Polish** | Duplicate-message guard, error handling, logs, `/alerts`, cost check ($0.06 so far) | DynamoDB TTL, CloudWatch Logs | ✅ |
| 5 | **Testing** | Automated tests against the live bot: every escalation level, two cold babies at once, 35.5 °C boundary, fake requests, weather API down. One bug found and fixed | `npm run simulate -- --test-…` | ✅ |
| 6 | **Demo** | Architecture diagram, recorded demo, final cost check | — | 🟡 In progress |

### How each phase builds on the last

```
Phase 1  Bot ⇄ Lambda ⇄ DynamoDB              "the pipes work"
Phase 2  + EventBridge → forecast → Polly      "the system talks first"
Phase 3  + replies → Step Functions            "the system acts on answers"
Phase 4  + guards, logs, commands              "safe to leave running"
Phase 5  + automated tests on live AWS         "proven to work"
Phase 6  + diagram, demo                       "ready to present"
```

## Project structure

```
asha-alert/
├── bin/app.ts                 CDK entry point (stack name, region)
├── lib/asha-stack.ts          All AWS resources: tables, Lambdas, schedule, state machine
├── src/
│   ├── webhook.ts             Telegram webhook: commands, routing, duplicate guard   (Phase 1)
│   ├── evening.ts             6 PM job: forecast → rank → voice note + list           (Phase 2)
│   ├── readings.ts            Temperature replies: which baby, advice, start/close    (Phase 3)
│   ├── escalate.ts            Step Functions steps: notify, save token, close         (Phase 3)
│   └── shared/
│       ├── db.ts              DynamoDB client + table names
│       ├── telegram.ts        Bot token from SSM, send text / voice
│       ├── forecast.ts        Open-Meteo forecast + cold levels                       (Phase 2)
│       ├── ranking.ts         Risk score per baby                                     (Phase 2)
│       ├── message.ts         Builds the voice script and text list                   (Phase 2)
│       ├── voice.ts           Amazon Polly (Kajal, Hindi / Indian English)            (Phase 2)
│       ├── i18n.ts            All bot wording: Hindi, Tamil, English                  (Phase 2)
│       ├── i18n-alerts.ts     Reply + alert wording in all 3 languages                (Phase 3)
│       ├── thermo.ts          Temperature thresholds + reply parser                   (Phase 3)
│       └── alerts.ts          Alert storage, context, closing logic                   (Phase 3)
├── scripts/
│   ├── seed.ts                Test villages, workers and babies
│   ├── set-webhook.ts         Points the Telegram bot at the Lambda
│   ├── run-evening.ts         Run the evening alert now (`npm run evening`)
│   └── simulate.ts            Send messages as a user + automated tests                (Phase 5)
└── docs/
    ├── PROGRESS.md            Phase-by-phase checklist
    ├── architecture.png       Diagram for slides
    └── architecture.svg       Diagram source (editable)
```

## Web page, notifications and the voice agent

One Lambda function URL (`WebUrl` in `cdk-outputs.json`) serves the page and its API. Everyone signs in with their mobile number and PIN (see "Signing in and the demo"). The page shows:

| Who | Screen |
|---|---|
| ASHA | Tomorrow's list (top 3 babies, rest folded), voice note button, three tap buttons per baby, temperature box. A baby with an open alert shows warming steps and a countdown to the next escalation. A 🎙 button records a voice note (or she can type it). |
| Nurse / health centre | Open alerts, most serious first, with danger signs, the agent's handover, countdown, timeline, and **I'm going** / **Resolved**. Closed alerts from the last 24 hours below. |

**Escalation rules** (one place: [`src/shared/escalation.ts`](src/shared/escalation.ts), thresholds in [`src/shared/signs.ts`](src/shared/signs.ts)):

| Report | Severity | What happens |
|---|---|---|
| Below 35.5 °C, above 37.5 °C, 🚨 Very cold, or any danger sign | URGENT | Nurse alerted at once (IMNCI: urgent referral) + warming steps for the ASHA |
| 35.5–36.4 °C, ⚠️ Cold to touch | WATCH | Warming steps + recheck timer; nurse alerted if still cold when it runs out |
| 36.5–37.5 °C, no danger sign | Safe | Closes an open alert |
| Nurse taps **Resolved** | | Closes the alert |

**The voice agent** ([`src/shared/agent.ts`](src/shared/agent.ts)): Chrome's speech recognition on the phone turns the note into text as she speaks (Amazon Transcribe is the fallback for browsers without it); Claude (default `global.anthropic.claude-opus-5-5` on Amazon Bedrock) calls `get_tonight_list`, `get_baby_history`, `record_findings` and `ask_followup`. Safety rules enforced in code, not only in the prompt:
- signs it is unsure about count as present;
- it can never close or lower an alert (`canClose: false`);
- if it can't tell which baby, the signs are kept and the ASHA picks the baby with one tap.

**Agent test set:** [`data/agent-eval.json`](data/agent-eval.json) has 40 labelled Hindi / Hinglish / English notes covering all nine danger signs, negations ("saans theek hai"), danger signs hidden in reassurance ("saans theek hai lekin seene mein khichav hai"), misspelled transcripts, list numbers, two babies in one note and babies not on the list. Run it with `npm run eval-agent`; it reports recall per danger sign and fails if any sign is missed or any alert would be lowered.

## Signing in and the demo

Nobody gets a link or a QR code. Everyone opens the Godh web address once and signs in with their **mobile number and a 4-digit PIN** (set by their supervisor). The first time, Godh asks for two things: **Turn on alerts**, and **Add Godh to this phone**, which puts its icon on the home screen. After that they just tap the icon. Five wrong PINs lock a number for 15 minutes; PINs are stored only as hashes.

Demo accounts (fictional numbers, never called or messaged), created by `npm run seed`:

| Person | Mobile | PIN |
|---|---|---|
| Sunita (ASHA) | 9000000001 | 1111 |
| Rekha (ASHA) | 9000000002 | 2222 |
| Lakshmi (ASHA, Tamil) | 9000000003 | 3333 |
| Meena Devi (nurse) | 9000000004 | 4444 |
| PHC Mahmudabad (health centre) | 9000000005 | 5555 |

The whole demo runs on the phones. The nurse's board starts with **Send tonight's list** and **Check who hasn't reported** (both also run by themselves at 6 PM and noon), and **Raise alerts for them** when babies are still unchecked. Tap the name at the top right to sign out and switch person.

Between takes, `npm run setup-demo` prints a private `/demo` link with one **Reset** button that clears alerts and checks; `npm run setup-demo -- off` turns it off.

## Tests

```powershell
npm test          # ranking, severity rules, agent safety rules (fake model), test-set checks: no AWS needed
npm run build     # type-check
npm run eval-agent   # the 40-note agent test on Bedrock (needs AWS credentials, costs cents)
```

## Prerequisites

- Node.js 20+ and the AWS CLI, configured with `aws configure` (region `ap-south-1`)
- A Telegram bot token from [@BotFather](https://t.me/BotFather)

## Setup & deploy

```powershell
npm install

# One-time per AWS account/region
npx cdk bootstrap

# Store the bot token in AWS (it is never committed to code)
aws ssm put-parameter --name /asha/telegram-token --type SecureString --value (Read-Host "Paste bot token")

npm run setup-push    # once: creates the phone-notification keys in SSM
npm run deploy        # creates everything, writes cdk-outputs.json
npm run seed          # loads test data and creates everyone's personal link
# Sign in on the phones with the demo numbers and PINs below
npm run setup-demo    # optional: prints a private link to a Reset page for between takes
npm run setup-demo -- off   # turns that page off
npm run checkin       # demo: run the 12:00 "not checked" nudge now
npm run checkin -- escalate   # demo: run the 13:00 step (still silent → nurse alert)
npm run set-webhook   # optional: connects the Telegram bot too
```

Open the ASHA-1 link on an Android phone in Chrome, tap **Turn on** for notifications, then `npm run evening` to get tonight's list. Open the NURSE-1 link on a second phone (or another Chrome profile).

**Voice agent model access:** in the Amazon Bedrock console, enable Claude Opus 5.5 for your account. If it isn't available to you, deploy with an open model: `npx cdk deploy -c agentModel=global.anthropic.claude-sonnet-5-5`. On the AWS free plan, Amazon Transcribe is blocked; the page uses the phone's own speech recognition instead.

### Test codes

| Code | Role | Name |
|---|---|---|
| `ASHA-1` | ASHA | Sunita (villages Rampur, Sonpur) |
| `ASHA-2` | ASHA | Rekha (village Bhagwanpur) |
| `ASHA-3` | ASHA (Tamil) | Lakshmi (village Thalaikundha, Nilgiris) |
| `NURSE-1` | Nurse (ANM) | Meena Devi |
| `PHC-1` | Health centre | PHC Mahmudabad |

## Bot commands

| Command | What it does |
|---|---|
| `/start`, `/help` | Instructions (in your language) |
| `/join <CODE>` | Link your Telegram to a worker code |
| `/whoami` | Show which role(s) you're linked to |
| `/tonight` | (ASHA) Get tomorrow's voice note + list right now |
| `/lang hi` · `/lang ta` · `/lang en` | Switch language (Hindi, Tamil, English) |
| `/alerts` | Open cold-baby alerts (ASHA: hers; nurse/health centre: all) |

### Temperature replies

| Reply | Meaning |
|---|---|
| `36.5` | Next baby on the list (or the baby with an open alert) |
| `2 36.5` | Baby number 2 on the list |
| `Pooja 35.0` | Baby whose mother is Pooja |
| `97.5` / `97.5F` | Fahrenheit, converted to °C |

| Temperature | Result |
|---|---|
| ≥ 36.5 °C | ✅ Normal (also **closes** an open alert) |
| 35.5–36.4 °C | ⚠️ Slightly cold: warming advice, recheck in 1 hour |
| < 35.5 °C | 🚨 Hypothermia: warming steps now + **escalation** |
| > 37.5 °C | 🌡️ Fever: tell the ANM |

Thresholds are in [`src/shared/thermo.ts`](src/shared/thermo.ts).

### Escalation (Step Functions)

```
WaitAsha (2 min) ──safe──► Close
   │ no safe reading
AlertNurse → WaitNurse (3 min) ──safe──► Close
                │
AlertHealthCentre → WaitHealthCentre (5 min) ──safe──► Close
                        │
                    Unresolved (final warning to all)
```

Wait times are short for testing. For real use: `npx cdk deploy -c waits=30,60,240`.

Test it without a phone: `npm run simulate -- --test-escalation` (sends messages as your linked chat).

### Languages

| Language | Text | Voice note |
|---|---|---|
| Hindi | Hindi | Hindi (Polly *Kajal*) |
| English | English | Indian English (Polly *Kajal*) |
| Tamil | Tamil | Indian English (Amazon Polly has no Tamil voice yet) |

All wording lives in [`src/shared/i18n.ts`](src/shared/i18n.ts). Names of people, villages and mothers have `name` / `nameHi` / `nameTa` fields.

The evening alert also runs automatically at **6:00 PM IST**. To run it from your computer: `npm run evening` (or `npm run evening -- --dry` to only print the ranking and Hindi script).

## Cost

A small pilot fits within the AWS free tier: on-demand DynamoDB, ARM Lambdas, a free function URL (no API Gateway). Polly is the main cost, a few dollars a month at most.

## Remove everything

```powershell
npm run destroy
aws ssm delete-parameter --name /asha/telegram-token
```

## Known limitations (prototype)

- Anyone holding a personal link can act as that person. A real deployment needs verified phone numbers (OTP) before a link is issued.
- Web Push works on Android Chrome without installing anything. On iPhone the page must first be added to the Home Screen. Battery savers can delay notifications.
- Anyone who knows a code can `/join` the Telegram bot as that worker.
- WhatsApp (via AWS End User Messaging Social) and voice calls need Meta business verification and Indian number documents; the system behind them stays the same.
- The agent's accuracy is measured on 40 written test notes, not on real ASHAs' recordings yet. Its findings never close or lower an alert.
