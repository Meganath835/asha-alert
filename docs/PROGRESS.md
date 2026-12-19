# ASHA Newborn Cold-Alert System: Progress Tracker

**Deadline:** Sun 20 Dec · **Build:** Thu 17 – Fri 18 (Phases 1–3 on Fri) · **Test:** Sat 19 · **Demo:** Sun 20
Tick a box (`[x]`) when it's done. **(You)** = your task, everything else = Claude's.

---

## Phase 0: Setup ✅
- [x] Node.js, npm, Git installed
- [x] **(You)** AWS CLI installed and configured (`ap-south-1`)
- [x] **(You)** IAM user `aws-user` with AdministratorAccess
- [x] **(You)** Telegram bot created: [@shishu_suraksha_bot](https://t.me/shishu_suraksha_bot)
- [x] **(You)** Bot token stored in AWS Parameter Store (`/asha/telegram-token`)
- [x] Project in a permanent folder (`Desktop\asha-alert`), on GitHub
- [ ] **(You)** AWS root login has MFA turned on
- [ ] **(You)** Budget alert set up (~$5, your email)
- [ ] **(You, Sunday)** A second phone for the "nurse" in the demo video (optional, one account works too)

---

## Phase 1: Foundation (moved to Fri 18) ✅
- [x] CDK project (one command deploys everything, one command deletes it)
- [x] DynamoDB tables deployed: people, villages, babies, readings, plans, alerts
- [x] Sample data loaded: 3 villages, 2 ASHAs, 1 nurse, 1 health centre, 8 babies
- [x] Webhook Lambda deployed: `/start`, `/join`, `/whoami`, `/help`, `/tonight`
- [x] Telegram bot connected to the Lambda (secret-checked)
- [ ] **(You)** Bot replies to `/start` and `/join ASHA-1` on your phone

✅ **Done when:** you message the bot and it answers from AWS.

## Phase 2: Evening voice alert (Fri 18) ✅
- [x] Tomorrow's minimum temperature per village (Open-Meteo, with a fallback if it's down)
- [x] Ranking: first week, low birth weight, day 14–42 gap, cold village, last reading cold
- [x] Hindi script: weather per village, top 5 babies in order with reasons, care advice
- [x] Voice note with Polly (neural voice **Kajal**, Hindi)
- [x] Voice note + numbered text list sent on Telegram; plan saved for replies
- [x] Schedule: every day at **6:00 PM IST**; manual: `/tonight` in Telegram or `npm run evening`
- [x] Dry run with real forecast (Dec 19: 7.1–7.9 °C, "cold" in all villages)
- [x] **Languages:** Hindi, Tamil, English. Each person picks with `/lang hi|ta|en`
  - Hindi → Hindi text + Hindi voice; English → English text + Indian-English voice
  - Tamil → Tamil text + Indian-English voice (**Polly has no Tamil voice**)
- [x] Tamil test ASHA added: `ASHA-3` Lakshmi, Thalaikundha (Nilgiris, real frost area)
- [ ] **(You)** Send `/tonight` and listen: is the Hindi clear?

✅ **Done when:** you trigger it and get a Hindi voice note naming babies in priority order.

---

## Phase 3: Temperature replies & escalation (moved to Sat 19)
- [x] ASHA replies with a number, saved as a reading for that baby
- [x] Formats: `36.2`, `36,2`, `365`, `97.5`/`97.5F` (°F converted), `2 36.5`, `Pooja 35.0`, Hindi/Tamil digits
- [x] A bare number goes to the baby with an open alert, else the next baby on the list
- [x] Polite re-ask if the reply isn't a temperature or is out of range
- [x] Advice by result: normal ✅ · slightly cold (35.5–36.4) ⚠️ · fever (>37.5) 🌡️
- [x] Reading **< 35.5 °C** → immediate warming steps for the ASHA + Step Functions escalation
- [x] Level 2: no safe reading in time → **nurse** alerted (tap-to-chat link to the ASHA)
- [x] Level 3: still not safe → **health centre** alerted (referral / transport)
- [x] After level 3: "still unresolved" warning to everyone
- [x] A safe reading (**≥ 36.5 °C**) at any level closes the alert and tells everyone involved
- [x] Wait times: **2 / 3 / 5 min** for testing; real use: `npx cdk deploy -c waits=30,60,240`
- [x] `/alerts` command: open alerts (ASHA sees hers, nurse/health centre see all)
- [x] All messages in Hindi, Tamil and English (each person's own language)
- [x] Test tool: `npm run simulate -- --test-escalation`

✅ **Done when:** you send `35.0`, the nurse gets alerted, you send `36.6`, and it closes.

## Phase 4: Polish (Fri 18)
- [ ] Error handling + logs that are easy to read
- [ ] Simple commands: `/list` (today's babies), `/help`
- [ ] Never alert twice for the same baby/day
- [ ] Short README: how it works, how to deploy, how to delete
- [ ] Cost check in AWS Billing

✅ **Done when:** everything is deployed and the README explains it.

---

## Phase 5: Testing (Sat 19)
- [ ] Happy path: evening alert → safe readings → no escalation
- [ ] Cold reading → full escalation → closes on a safe reading
- [ ] Cold reading → safe reading before the nurse step (no nurse alert)
- [ ] Edge cases: exactly 35.5, °F replies, text replies, unknown sender, two cold babies at once
- [ ] Forecast API down, so the alert still sends with a fallback
- [ ] Listen to the voice note: is the Hindi clear and are the names pronounced OK?
- [ ] Fix bugs found

✅ **Done when:** every test above passes twice in a row.

## Phase 6: Demo & wrap-up (Sun 20)
- [ ] Final fixes
- [ ] Demo script (2–3 min): problem → evening voice note → cold reading → escalation → closed
- [ ] **(You)** Screen-record the demo (phone + AWS console)
- [ ] Architecture diagram for the presentation
- [ ] Final cost check; decide whether to keep it running or delete everything

✅ **Done when:** the demo is recorded and the costs are confirmed.
