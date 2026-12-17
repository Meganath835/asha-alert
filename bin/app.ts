import { App } from 'aws-cdk-lib';
import { AshaStack } from '../lib/asha-stack';

const app = new App();
new AshaStack(app, 'AshaAlert', {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION ?? 'ap-south-1',
  },
  description: 'Cold-wave newborn alerts for ASHA workers',
});
