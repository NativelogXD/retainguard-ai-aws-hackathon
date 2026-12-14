#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { ApiStack } from '../lib/api-stack';
import { DataStack } from '../lib/data-stack';
import { WebStack } from '../lib/web-stack';

const app = new cdk.App();

// Resolve target AWS account and region from active CLI/CDK environment.
const awsEnv: cdk.Environment = {
  account: process.env.CDK_DEFAULT_ACCOUNT ?? process.env.AWS_ACCOUNT_ID,
  region: process.env.CDK_DEFAULT_REGION ?? process.env.AWS_REGION ?? 'us-east-2',
};

// FinOps tags applied automatically to every resource across all stacks.
cdk.Tags.of(app).add('Project', 'RetainGuardAI');
cdk.Tags.of(app).add('Environment', 'hackathon');
cdk.Tags.of(app).add('ManagedBy', 'AWS-CDK');

const dataStack = new DataStack(app, 'DataStack', {
  env: awsEnv,
  description: 'RetainGuard AI storage layer: private Web S3 bucket and 3 DynamoDB tables.',
});

new ApiStack(app, 'ApiStack', {
  env: awsEnv,
  dataStack,
  sagemakerEndpointName: 'retainguard-churn-endpoint',
  bedrockModelId: 'us.amazon.nova-lite-v1:0',
  description: 'RetainGuard AI serverless API: Lambda ARM64 + HTTP API + least-privilege IAM.',
});

new WebStack(app, 'WebStack', {
  env: awsEnv,
  dataStack,
  description: 'RetainGuard AI web hosting: CloudFront OAC + private S3 SPA deployment.',
});
