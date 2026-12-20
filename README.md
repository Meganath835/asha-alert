# ASHA Newborn Cold-Alert

Cold waves can push healthy newborns into dangerous hypothermia, and the day 14–42 period has no planned home visit. ASHA workers already juggle several apps, so this system adds **no new app**:

1. **Every evening** it checks tomorrow's forecast for each village.
2. It sends each ASHA **one voice note** on Telegram naming which babies to see first (Hindi, English or Tamil).
3. The ASHA **replies with one number**: the baby's temperature.
4. A reading **below 35.5 °C** escalates automatically: ASHA → nurse (ANM) → health centre. The alert **closes only when a safe reading arrives**.

Built on AWS: EventBridge, Lambda, Step Functions, Polly, DynamoDB.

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

npm run deploy        # creates everything, writes cdk-outputs.json
npm run seed          # loads test data
npm run set-webhook   # connects the Telegram bot
```

Then open the bot in Telegram and send `/start`, then `/join ASHA-1`.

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

- Anyone who knows a code can `/join` as that worker. A real deployment needs verified phone numbers.
- Telegram is used for the prototype; WhatsApp (via AWS End User Messaging Social) is the target for real use.
