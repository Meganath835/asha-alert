# ASHA Newborn Cold-Alert System: Progress Tracker

**Deadline:** Sun 20 Dec · **Build:** Thu 17 – Fri 18 · **Test & demo:** Sat 19 – Sun 20
Tick a box (`[x]`) when it's done. **(You)** = your task, everything else = Claude's.

---

## Phase 0: Setup (Thu 17, morning), before we start
- [x] Node.js, npm, Git installed
- [x] **(You)** Install the AWS CLI: `winget install Amazon.AWSCLI`, then reopen the terminal
- [ ] **(You)** AWS root login has MFA turned on
- [ ] **(You)** Budget alert set up (~$5, your email)
- [x] **(You)** IAM user + access key created
- [ ] **(You)** ⚠️ Give the IAM user `aws-user` the **AdministratorAccess** policy (it currently has no permissions)
- [x] **(You)** Run `aws configure` (region `ap-south-1`) and paste the key **there**, not in chat
- [ ] **(You)** Telegram bot created with @BotFather (keep the token private)
- [ ] **(You)** A second Telegram account (or a friend) to act as the "nurse"
- [ ] **(You)** Open this app on a permanent project folder, e.g. `Documents\asha-alert`

✅ **Done when:** `aws sts get-caller-identity` prints your account number.

---

## Phase 1: Foundation (Thu 17)
- [x] CDK project created (one command deploys everything, one command deletes it)
- [x] DynamoDB tables written: people, villages, babies, readings, plans, alerts *(not deployed yet)*
- [x] Sample data script: 3 villages, 2 ASHAs, 1 nurse, 1 health centre, 8 test babies *(not loaded yet)*
- [x] Webhook Lambda written: `/start`, `/join ASHA-1`, `/whoami`, `/help` *(not deployed yet)*
- [ ] Deploy to AWS (needs the permission fix above)
- [ ] **(You)** Store the bot token in AWS (Parameter Store)
- [ ] Connect the Telegram bot to the Lambda, load sample data
- [ ] Bot replies to `/start` and `/join` on your phone

✅ **Done when:** you message the bot and it answers from AWS.

## Phase 2: Evening voice alert (Thu 17)
- [ ] Get tomorrow's minimum temperature per village (Open-Meteo)
- [ ] Rank babies: colder village + younger/low-weight + day 14–42 gap first
- [ ] Write the Hindi message text (names, order, what to check)
- [ ] Turn it into a voice note with Polly (Hindi voice)
- [ ] Send the voice note + a short text list to each ASHA on Telegram
- [ ] EventBridge schedule: every evening (e.g. 6 PM IST), plus a manual "run now" for testing

✅ **Done when:** you trigger it and get a Hindi voice note naming babies in priority order.

---

## Phase 3: Temperature replies & escalation (Fri 18)
- [ ] ASHA replies with a number, saved as a reading for that baby
- [ ] Handle formats: `36.2`, `36,2`, `97.5` (°F gets converted), "baby name + number"
- [ ] Polite re-ask if the reply isn't a temperature
- [ ] Reading **< 35.5 °C** starts the Step Functions escalation
- [ ] Level 1: tell the ASHA what to do now (skin-to-skin, cover the head, recheck in 30 min)
- [ ] Level 2: no safe reading in time → alert the **nurse**
- [ ] Level 3: still not safe → alert the **health centre**
- [ ] A safe reading (≥ 35.5 °C, ideally 36.5+) at any level closes the alert and tells everyone
- [ ] Short wait times in test mode (minutes instead of hours)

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
