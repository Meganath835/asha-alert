import * as path from 'path';
import { CfnOutput, Duration, RemovalPolicy, Stack, StackProps } from 'aws-cdk-lib';
import { AttributeType, BillingMode, Table } from 'aws-cdk-lib/aws-dynamodb';
import { Architecture, FunctionUrlAuthType, Runtime } from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { Rule, Schedule } from 'aws-cdk-lib/aws-events';
import { LambdaFunction } from 'aws-cdk-lib/aws-events-targets';
import {
  DefinitionBody, IntegrationPattern, JsonPath, LogLevel, StateMachine, TaskInput, Timeout,
} from 'aws-cdk-lib/aws-stepfunctions';
import { LambdaInvoke } from 'aws-cdk-lib/aws-stepfunctions-tasks';
import { Construct } from 'constructs';

/** SSM SecureString holding the Telegram bot token. You create it yourself (see README). */
export const TOKEN_PARAM = '/asha/telegram-token';

export class AshaStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    // ---------- Database (on-demand billing: free tier covers a pilot) ----------
    const table = (name: string, pk: string, sk?: string) =>
      new Table(this, name, {
        partitionKey: { name: pk, type: AttributeType.STRING },
        sortKey: sk ? { name: sk, type: AttributeType.STRING } : undefined,
        billingMode: BillingMode.PAY_PER_REQUEST,
        removalPolicy: RemovalPolicy.DESTROY, // `npm run destroy` removes everything
      });

    // ASHAs, nurses, health centres. chatId is filled in when they send /join.
    const people = table('People', 'id');
    people.addGlobalSecondaryIndex({
      indexName: 'byChat',
      partitionKey: { name: 'chatId', type: AttributeType.STRING },
    });

    const villages = table('Villages', 'id');

    const babies = table('Babies', 'id');
    babies.addGlobalSecondaryIndex({
      indexName: 'byAsha',
      partitionKey: { name: 'ashaId', type: AttributeType.STRING },
    });

    // Temperature readings, newest last.
    const readings = table('Readings', 'babyId', 'ts');

    // Each evening's ordered visit list per ASHA (date = YYYY-MM-DD, IST).
    const plans = table('Plans', 'ashaId', 'date');

    // Escalations for cold babies.
    const alerts = table('Alerts', 'id');
    alerts.addGlobalSecondaryIndex({
      indexName: 'byBaby',
      partitionKey: { name: 'babyId', type: AttributeType.STRING },
      sortKey: { name: 'createdAt', type: AttributeType.STRING },
    });
    alerts.addGlobalSecondaryIndex({
      indexName: 'byStatus', // for /alerts: all OPEN alerts
      partitionKey: { name: 'status', type: AttributeType.STRING },
      sortKey: { name: 'createdAt', type: AttributeType.STRING },
    });

    // Telegram update ids already handled. Telegram re-sends a message if we
    // answer slowly; this makes sure a reading is never saved twice.
    // Rows delete themselves after a day (DynamoDB TTL, free).
    const seen = new Table(this, 'Seen', {
      partitionKey: { name: 'id', type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      removalPolicy: RemovalPolicy.DESTROY,
      timeToLiveAttribute: 'expiresAt',
    });

    // Minutes to wait for a safe reading at each level: ASHA, nurse, health centre.
    // Short for testing/demo; for real use deploy with: npx cdk deploy -c waits=30,60,240
    const waitMinutes: number[] = String(this.node.tryGetContext('waits') ?? '2,3,5').split(',').map(Number);

    const tableEnv = {
      WAIT_MINUTES: waitMinutes.join(','),
      PEOPLE_TABLE: people.tableName,
      VILLAGES_TABLE: villages.tableName,
      BABIES_TABLE: babies.tableName,
      READINGS_TABLE: readings.tableName,
      PLANS_TABLE: plans.tableName,
      ALERTS_TABLE: alerts.tableName,
      SEEN_TABLE: seen.tableName,
      TOKEN_PARAM,
    };

    const readToken = new PolicyStatement({
      actions: ['ssm:GetParameter'],
      resources: [`arn:aws:ssm:${this.region}:${this.account}:parameter${TOKEN_PARAM}`],
    });

    const fn = (name: string, entry: string, extra: Partial<ConstructorParameters<typeof NodejsFunction>[2]> = {}) =>
      new NodejsFunction(this, name, {
        entry: path.join(__dirname, '..', 'src', entry),
        runtime: Runtime.NODEJS_22_X,
        architecture: Architecture.ARM_64, // cheaper than x86
        memorySize: 256,
        timeout: Duration.seconds(20),
        logGroup: new LogGroup(this, `${name}Logs`, {
          retention: RetentionDays.TWO_WEEKS,
          removalPolicy: RemovalPolicy.DESTROY,
        }),
        environment: tableEnv,
        bundling: { minify: true, sourceMap: false },
        ...extra,
      });

    // ---------- Telegram webhook: every message to the bot lands here ----------
    const webhook = fn('Webhook', 'webhook.ts');
    webhook.addToRolePolicy(readToken);
    for (const t of [people, villages, babies, readings, plans, alerts, seen]) t.grantReadWriteData(webhook);

    // A Lambda function URL is free (no API Gateway needed). Telegram's
    // secret-token header is checked inside the function instead of IAM auth.
    const url = webhook.addFunctionUrl({ authType: FunctionUrlAuthType.NONE });

    // ---------- Evening alert: forecast → rank → Hindi voice note ----------
    const evening = fn('Evening', 'evening.ts', { timeout: Duration.minutes(2), memorySize: 512 });
    evening.addToRolePolicy(readToken);
    evening.addToRolePolicy(new PolicyStatement({ actions: ['polly:SynthesizeSpeech'], resources: ['*'] }));
    for (const t of [people, villages, babies, readings]) t.grantReadData(evening);
    plans.grantReadWriteData(evening);

    // 6:00 PM IST = 12:30 UTC, every day.
    new Rule(this, 'EveningSchedule', {
      schedule: Schedule.cron({ minute: '30', hour: '12' }),
      targets: [new LambdaFunction(evening)],
    });

    // `/tonight` in Telegram triggers the evening alert for that ASHA right away.
    webhook.addEnvironment('EVENING_FUNCTION', evening.functionName);
    evening.grantInvoke(webhook);

    // ---------- Escalation: Step Functions ----------
    //
    //   WaitAsha ──safe──► Close
    //      │ timeout
    //   AlertNurse → WaitNurse ──safe──► Close
    //                   │ timeout
    //   AlertHealthCentre → WaitHealthCentre ──safe──► Close
    //                           │ timeout
    //                       Unresolved (final warning to all)
    //
    // Each "Wait" pauses on a task token. A safe reading from the ASHA calls
    // SendTaskSuccess on that token; otherwise the wait times out and escalates.
    const escalate = fn('Escalate', 'escalate.ts');
    escalate.addToRolePolicy(readToken);
    for (const t of [people, villages, babies, alerts]) t.grantReadWriteData(escalate);
    escalate.addToRolePolicy(new PolicyStatement({ actions: ['states:SendTaskSuccess'], resources: ['*'] }));

    const alertId = JsonPath.stringAt('$.alertId');
    const step = (id: string, payload: Record<string, unknown>) =>
      new LambdaInvoke(this, id, {
        lambdaFunction: escalate,
        payload: TaskInput.fromObject({ ...payload, alertId }),
        resultPath: JsonPath.DISCARD,
      });
    const waitFor = (id: string, level: number, minutes: number) =>
      new LambdaInvoke(this, id, {
        lambdaFunction: escalate,
        integrationPattern: IntegrationPattern.WAIT_FOR_TASK_TOKEN,
        payload: TaskInput.fromObject({ action: 'saveToken', level, alertId, token: JsonPath.taskToken }),
        taskTimeout: Timeout.duration(Duration.minutes(minutes)),
        resultPath: JsonPath.DISCARD,
      });
    const onTimeout = { errors: ['States.Timeout'], resultPath: JsonPath.DISCARD };

    const close = step('Close', { action: 'close' });
    const unresolvedStep = step('Unresolved', { action: 'unresolved' });
    const waitAsha = waitFor('WaitAsha', 1, waitMinutes[0]);
    const alertNurse = step('AlertNurse', { action: 'notify', level: 2 });
    const waitNurse = waitFor('WaitNurse', 2, waitMinutes[1]);
    const alertPhc = step('AlertHealthCentre', { action: 'notify', level: 3 });
    const waitPhc = waitFor('WaitHealthCentre', 3, waitMinutes[2]);

    waitAsha.addCatch(alertNurse, onTimeout).next(close);
    alertNurse.next(waitNurse);
    waitNurse.addCatch(alertPhc, onTimeout).next(close);
    alertPhc.next(waitPhc);
    waitPhc.addCatch(unresolvedStep, onTimeout).next(close);

    const machine = new StateMachine(this, 'Escalation', {
      definitionBody: DefinitionBody.fromChainable(waitAsha),
      timeout: Duration.days(1),
      logs: {
        destination: new LogGroup(this, 'EscalationLogs', { retention: RetentionDays.TWO_WEEKS, removalPolicy: RemovalPolicy.DESTROY }),
        level: LogLevel.ERROR,
      },
    });

    // The webhook starts escalations and wakes them on a safe reading.
    webhook.addEnvironment('STATE_MACHINE_ARN', machine.stateMachineArn);
    machine.grantStartExecution(webhook);
    machine.grantTaskResponse(webhook);
    webhook.addToRolePolicy(new PolicyStatement({
      actions: ['states:DescribeExecution'],
      resources: [`arn:aws:states:${this.region}:${this.account}:execution:${machine.stateMachineName}:*`],
    }));

    new CfnOutput(this, 'StateMachine', { value: machine.stateMachineArn });
    new CfnOutput(this, 'EveningFunction', { value: evening.functionName });
    new CfnOutput(this, 'WebhookUrl', { value: url.url });
    new CfnOutput(this, 'PeopleTable', { value: people.tableName });
    new CfnOutput(this, 'VillagesTable', { value: villages.tableName });
    new CfnOutput(this, 'BabiesTable', { value: babies.tableName });
  }
}
