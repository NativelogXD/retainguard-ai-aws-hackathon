import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as cdk from 'aws-cdk-lib';
import { Annotations, Match, Template } from 'aws-cdk-lib/assertions';
import { ApiStack } from '../lib/api-stack';
import { DataStack } from '../lib/data-stack';
import { WebStack } from '../lib/web-stack';

describe('RetainGuard AI CDK Stacks', () => {
  const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'retainguard-web-fixture-'));
  fs.writeFileSync(path.join(fixtureDir, 'index.html'), '<!doctype html><html><body>ok</body></html>');

  const lambdaFixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'retainguard-lambda-fixture-'));
  fs.writeFileSync(
    path.join(lambdaFixtureDir, 'handler.py'),
    'def lambda_handler(event, context):\n    return {"statusCode": 200}\n'
  );

  const app = new cdk.App();
  cdk.Tags.of(app).add('Project', 'RetainGuardAI');
  const env = { account: '111122223333', region: 'us-east-2' };

  const dataStack = new DataStack(app, 'TestDataStack', { env });
  const apiStack = new ApiStack(app, 'TestApiStack', {
    env,
    dataStack,
    sagemakerEndpointName: 'retainguard-churn-endpoint',
    bedrockModelId: 'us.amazon.nova-lite-v1:0',
    lambdaCodePath: lambdaFixtureDir,
  });
  const webStack = new WebStack(app, 'TestWebStack', {
    env,
    dataStack,
    frontendDistPath: fixtureDir,
  });

  const dataTemplate = Template.fromStack(dataStack);
  const apiTemplate = Template.fromStack(apiStack);
  const webTemplate = Template.fromStack(webStack);

  afterAll(() => {
    fs.rmSync(fixtureDir, { recursive: true, force: true });
    fs.rmSync(lambdaFixtureDir, { recursive: true, force: true });
  });

  test('DataStack creates private S3 web bucket blocking all public access and allowing CloudFront OAC', () => {
    dataTemplate.hasResourceProperties('AWS::S3::Bucket', {
      BucketName: 'retainguard-web-111122223333-us-east-2',
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
    });

    dataTemplate.hasResourceProperties('AWS::S3::BucketPolicy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Sid: 'AllowCloudFrontOacReadOnly',
            Effect: 'Allow',
            Action: 's3:GetObject',
            Principal: { Service: 'cloudfront.amazonaws.com' },
            Condition: {
              ArnLike: {
                'AWS:SourceArn': 'arn:aws:cloudfront::111122223333:distribution/*',
              },
            },
          }),
        ]),
      },
    });
  });

  test('DataStack creates 3 PAY_PER_REQUEST DynamoDB tables with GSI and TTL', () => {
    dataTemplate.resourceCountIs('AWS::DynamoDB::Table', 3);
    dataTemplate.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'RetainGuardAccounts',
      BillingMode: 'PAY_PER_REQUEST',
    });
    dataTemplate.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'RetainGuardActions',
      BillingMode: 'PAY_PER_REQUEST',
      GlobalSecondaryIndexes: Match.arrayWith([
        Match.objectLike({ IndexName: 'byAccountIndex' }),
      ]),
    });
    dataTemplate.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'RetainGuardCache',
      BillingMode: 'PAY_PER_REQUEST',
      TimeToLiveSpecification: {
        AttributeName: 'expires_at',
        Enabled: true,
      },
    });
  });

  test('ApiStack configures ARM64 Python 3.12 Lambda with least-privilege Bedrock and SageMaker IAM', () => {
    apiTemplate.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'RetainGuardCopilotFn',
      Runtime: 'python3.12',
      Architectures: ['arm64'],
      MemorySize: 1024,
      Timeout: 60,
    });

    apiTemplate.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Sid: 'AllowBedrockNovaLiteInvoke',
            Action: ['bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream'],
          }),
          Match.objectLike({
            Sid: 'AllowSageMakerChurnEndpointInvoke',
            Action: 'sagemaker:InvokeEndpoint',
            Resource:
              'arn:aws:sagemaker:us-east-2:111122223333:endpoint/retainguard-churn-endpoint',
          }),
        ]),
      },
    });
  });

  test('ApiStack exposes all 5 HTTP API routes', () => {
    apiTemplate.resourceCountIs('AWS::ApiGatewayV2::Api', 1);
    apiTemplate.resourceCountIs('AWS::ApiGatewayV2::Route', 5);
  });

  test('WebStack creates CloudFront Distribution with HTTPS redirect, SPA fallbacks, and PriceClass_100', () => {
    webTemplate.resourceCountIs('AWS::CloudFront::Distribution', 1);
    webTemplate.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: {
        DefaultRootObject: 'index.html',
        PriceClass: 'PriceClass_100',
        DefaultCacheBehavior: Match.objectLike({
          ViewerProtocolPolicy: 'redirect-to-https',
        }),
        CustomErrorResponses: Match.arrayWith([
          Match.objectLike({
            ErrorCode: 403,
            ResponseCode: 200,
            ResponsePagePath: '/index.html',
          }),
          Match.objectLike({
            ErrorCode: 404,
            ResponseCode: 200,
            ResponsePagePath: '/index.html',
          }),
        ]),
      },
    });
  });

  test('WebStack uses CloudFront Origin Access Control (OAC) instead of legacy OAI', () => {
    webTemplate.resourceCountIs('AWS::CloudFront::OriginAccessControl', 1);
    webTemplate.resourceCountIs('AWS::CloudFront::CloudFrontOriginAccessIdentity', 0);
    webTemplate.hasResourceProperties('AWS::CloudFront::OriginAccessControl', {
      OriginAccessControlConfig: Match.objectLike({
        OriginAccessControlOriginType: 's3',
        SigningBehavior: 'always',
        SigningProtocol: 'sigv4',
      }),
    });
    webTemplate.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: {
        Origins: Match.arrayWith([
          Match.objectLike({
            OriginAccessControlId: Match.objectLike({
              'Fn::GetAtt': Match.anyValue(),
            }),
            S3OriginConfig: {
              OriginAccessIdentity: '',
            },
          }),
        ]),
      },
    });
  });

  test('WebStack deploys frontend assets via BucketDeployment with CloudFront invalidation and outputs', () => {
    webTemplate.resourceCountIs('Custom::CDKBucketDeployment', 1);
    webTemplate.hasResourceProperties('Custom::CDKBucketDeployment', {
      DistributionPaths: ['/*'],
    });
    webTemplate.hasOutput('WebUrl', {});
    webTemplate.hasOutput('DistributionId', {});
    Annotations.fromStack(webStack).hasNoWarning('*', Match.anyValue());
    Annotations.fromStack(webStack).hasNoError('*', Match.anyValue());
  });
});
