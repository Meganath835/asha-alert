/**
 * Steps of the escalation state machine (Step Functions calls this Lambda):
 *
 *   saveToken  → remember the task token of the current wait, so a safe
 *                reading can wake the workflow (SendTaskSuccess)
 *   notify     → level 2: nurse, level 3: health centre (+ tell the ASHA)
 *   close      → alert closed, tell everyone involved
 *   unresolved → final warning to everyone; alert stays open
 */
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { SendTaskSuccessCommand, SFNClient } from '@aws-sdk/client-sfn';
import { db, T } from './shared/db';
import { local } from './shared/i18n';
import { A } from './shared/i18n-alerts';
import {
  alertInfo, babyLabel, closeAlert, getAlert, langOf, loadContext, minutesSince, sendToPeople,
} from './shared/alerts';
import { esc } from './shared/telegram';

const sfn = new SFNClient({});

type Input =
  | { action: 'saveToken'; alertId: string; level: number; token: string }
  | { action: 'notify'; alertId: string; level: 2 | 3 }
  | { action: 'close'; alertId: string }
  | { action: 'unresolved'; alertId: string };

export async function handler(input: Input) {
  console.log(JSON.stringify({ action: input.action, alertId: input.alertId }));
  switch (input.action) {
    case 'saveToken': return saveToken(input.alertId, input.token);
    case 'notify': return notify(input.alertId, input.level);
    case 'close': return closeAlert(input.alertId);
    case 'unresolved': return unresolved(input.alertId);
  }
}

async function saveToken(alertId: string, token: string) {
  await db.send(new UpdateCommand({
    TableName: T.alerts,
    Key: { id: alertId },
    UpdateExpression: 'SET #tok = :t',
    ExpressionAttributeNames: { '#tok': 'token' },
    ExpressionAttributeValues: { ':t': token },
  }));
  // A safe reading may have arrived while no wait was active: finish right away.
  const alert = await getAlert(alertId);
  if (alert?.safeTempC !== undefined || alert?.status === 'CLOSED') {
    await sfn.send(new SendTaskSuccessCommand({ taskToken: token, output: JSON.stringify({ safe: true }) }));
  }
}

async function notify(alertId: string, level: 2 | 3) {
  const c = await loadContext(alertId);
  if (c.alert.status !== 'OPEN') return;

  const target = level === 2 ? c.nurse : c.phc;
  if (!target) throw new Error(`No ${level === 2 ? 'nurse' : 'health centre'} for ${c.alert.ashaId}`);

  await db.send(new UpdateCommand({
    TableName: T.alerts,
    Key: { id: alertId },
    UpdateExpression: 'SET #lvl = :l, notified = list_append(if_not_exists(notified, :empty), :who)',
    ExpressionAttributeNames: { '#lvl': 'level' },
    ExpressionAttributeValues: { ':l': level, ':who': [target.id], ':empty': [] },
  }));

  // The nurse / health centre, in their own language.
  const tLang = langOf(target);
  if (target.chatId) {
    await sendToPeople([target], () => level === 2 ? A[tLang].alertNurse(alertInfo(c, tLang)) : A[tLang].alertPhc(alertInfo(c, tLang)));
  } else {
    console.warn(`${target.id} has not joined Telegram; cannot alert them`);
  }

  // Tell the ASHA help is on the way.
  const aLang = langOf(c.asha);
  await sendToPeople([c.asha], () =>
    A[aLang].escalated(level, esc(local(target, 'name', aLang)), esc(babyLabel(c.baby, aLang))));
}

async function unresolved(alertId: string) {
  const c = await loadContext(alertId);
  if (c.alert.status !== 'OPEN') return;
  const mins = minutesSince(c.alert.createdAt);
  await sendToPeople([c.asha, c.nurse, c.phc], (lang) => A[lang].unresolved(esc(babyLabel(c.baby, lang)), mins));
}
