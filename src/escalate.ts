/**
 * Steps of the escalation state machine (Step Functions calls this Lambda):
 *
 *   saveToken  → remember the task token of the current wait (so a safe
 *                reading or a nurse's "Resolved" can wake the workflow) and
 *                the deadline shown as a countdown on the board
 *   notify     → level 2: nurse, level 3: health centre (+ tell the ASHA)
 *   close      → alert closed, tell everyone involved
 *   unresolved → final warning to everyone; alert stays open
 */
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { SendTaskSuccessCommand, SFNClient } from '@aws-sdk/client-sfn';
import { db, T } from './shared/db';
import { A } from './shared/i18n-alerts';
import { addEvent, babyLabel, closeAlert, getAlert, loadContext, minutesSince, sendToPeople, waits } from './shared/alerts';
import { notifyLevel } from './shared/escalation';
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
    case 'saveToken': return saveToken(input.alertId, input.level, input.token);
    case 'notify': return notifyLevel(input.alertId, input.level);
    case 'close': return closeAlert(input.alertId);
    case 'unresolved': return unresolved(input.alertId);
  }
}

async function saveToken(alertId: string, level: number, token: string) {
  const deadline = new Date(Date.now() + waits()[level - 1] * 60_000).toISOString();
  await db.send(new UpdateCommand({
    TableName: T.alerts,
    Key: { id: alertId },
    UpdateExpression: 'SET #tok = :t, deadline = :d',
    ExpressionAttributeNames: { '#tok': 'token' },
    ExpressionAttributeValues: { ':t': token, ':d': deadline },
  }));
  // A safe reading or a "Resolved" tap may have arrived while no wait was active: finish now.
  const alert = await getAlert(alertId);
  if (alert?.safeTempC !== undefined || alert?.resolvedBy || alert?.status === 'CLOSED') {
    await sfn.send(new SendTaskSuccessCommand({ taskToken: token, output: JSON.stringify({ safe: true }) }));
  }
}

async function unresolved(alertId: string) {
  const c = await loadContext(alertId);
  if (c.alert.status !== 'OPEN') return;
  await addEvent(alertId, { kind: 'UNRESOLVED' });
  await db.send(new UpdateCommand({
    TableName: T.alerts, Key: { id: alertId },
    UpdateExpression: 'REMOVE deadline',
  }));
  const mins = minutesSince(c.alert.createdAt);
  await sendToPeople([c.asha, c.nurse, c.phc], (lang) => A[lang].unresolved(esc(babyLabel(c.baby, lang)), mins),
    { title: '⛔ Still unresolved', url: `/#alert-${alertId}`, tag: `alert-${alertId}`, urgent: true });
}
