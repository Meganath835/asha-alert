# ASHA Newborn Cold-Alert

Cold waves can push healthy newborns into dangerous hypothermia, and the day 14–42 period has no planned home visit. ASHA workers already juggle several apps, so this system adds **no new app**:

1. **Every evening** it checks tomorrow's forecast for each village.
2. It sends each ASHA **one Hindi voice note** on Telegram naming which babies to see first.
3. The ASHA **replies with one number**: the baby's temperature.
4. A reading **below 35.5 °C** escalates automatically: ASHA → nurse (ANM) → health centre. The alert **closes only when a safe reading arrives**.

Built on AWS: EventBridge, Lambda, Step Functions, Polly, DynamoDB.

> **Status:** Phases 1–3 deployed (bot, evening voice alert, temperature replies, escalation). See [docs/PROGRESS.md](docs/PROGRESS.md).

## Architecture

```
EventBridge (6 PM IST) ──► Lambda: evening plan ──► Open-Meteo forecast
                                  │                 Polly (Hindi voice)
                                  ▼
                            Telegram voice note ──► ASHA
                                                      │ replies "35.2"
                                                      ▼
Telegram ──► Lambda function URL: webhook ──► DynamoDB (readings)
                                  │
                         < 35.5 °C? ──► Step Functions escalation
                                         ASHA → Nurse → Health centre
                                         (closes on a safe reading)
```

## Project structure

```
asha-alert/
├── bin/app.ts              CDK entry point (stack name, region)
├── lib/asha-stack.ts       All AWS resources: tables, Lambdas, URL
├── src/
│   ├── webhook.ts          Telegram webhook: /start, /join, /whoami, replies
│   └── shared/
│       ├── db.ts           DynamoDB client + table names
│       └── telegram.ts     Bot token from SSM, sending messages
├── scripts/
│   ├── seed.ts             Test villages, workers and babies
│   └── set-webhook.ts      Points the Telegram bot at the Lambda
└── docs/PROGRESS.md        Phase-by-phase checklist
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
