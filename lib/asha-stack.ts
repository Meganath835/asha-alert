import * as path from 'path';
import { CfnOutput, Duration, RemovalPolicy, Stack, StackProps } from 'aws-cdk-lib';
import { AttributeType, BillingMode, Table } from 'aws-cdk-lib/aws-dynamodb';
import { Architecture, FunctionUrlAuthType, Runtime } from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { Rule, Schedule } from 'aws-cdk-lib/aws-events';
import { LambdaFunction } from 'aws-cdk-lib/aws-events-targets';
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

    const tableEnv = {
      PEOPLE_TABLE: people.tableName,
      VILLAGES_TABLE: villages.tableName,
      BABIES_TABLE: babies.tableName,
      READINGS_TABLE: readings.tableName,
      PLANS_TABLE: plans.tableName,
      ALERTS_TABLE: alerts.tableName,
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
    for (const t of [people, villages, babies, readings, plans, alerts]) t.grantReadWriteData(webhook);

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

    new CfnOutput(this, 'EveningFunction', { value: evening.functionName });
    new CfnOutput(this, 'WebhookUrl', { value: url.url });
    new CfnOutput(this, 'PeopleTable', { value: people.tableName });
    new CfnOutput(this, 'VillagesTable', { value: villages.tableName });
    new CfnOutput(this, 'BabiesTable', { value: babies.tableName });
  }
}
