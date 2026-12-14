import * as path from 'path';
import * as cdk from 'aws-cdk-lib';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import { Construct } from 'constructs';
import { DataStack } from './data-stack';

export interface ApiStackProps extends cdk.StackProps {
  readonly dataStack: DataStack;
  readonly sagemakerEndpointName: string;
  readonly bedrockModelId: string;
  readonly lambdaCodePath?: string;
}

/**
 * Serverless API & AI Agent layer for RetainGuard AI (Clases 4 & 7 + Tokyo L6/L7/L8).
 *
 * - AWS Lambda ARM64 (Python 3.12, 1024 MB) inside Always Free tier.
 * - API Gateway HTTP API v2 (lower latency and cost than classic REST API) with CORS.
 * - Strict least-privilege IAM:
 *     * RetainGuardAccounts: READ-ONLY
 *     * RetainGuardActions & RetainGuardCache: Read/Write
 *     * Bedrock: bedrock:InvokeModel scoped to Nova Lite ARNs only
 *     * SageMaker: sagemaker:InvokeEndpoint scoped to exact endpoint ARN only
 */
export class ApiStack extends cdk.Stack {
  public readonly httpApi: apigwv2.HttpApi;
  public readonly copilotFunction: lambda.Function;

  constructor(scope: Construct, id: string, props: ApiStackProps) {
    super(scope, id, props);

    const logGroup = new logs.LogGroup(this, 'RetainGuardApiLogGroup', {
      logGroupName: '/aws/lambda/RetainGuardCopilotFn',
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const lambdaCodePath =
      props.lambdaCodePath ?? path.join(__dirname, '..', '..', 'backend', 'dist_lambda');

    this.copilotFunction = new lambda.Function(this, 'RetainGuardCopilotFn', {
      functionName: 'RetainGuardCopilotFn',
      runtime: lambda.Runtime.PYTHON_3_12,
      architecture: lambda.Architecture.ARM_64,
      handler: 'src.handlers.lambda_handler',
      code: lambda.Code.fromAsset(lambdaCodePath),
      memorySize: 1024,
      timeout: cdk.Duration.seconds(60),
      logGroup,
      environment: {
        BEDROCK_MODEL_ID: props.bedrockModelId,
        SAGEMAKER_ENDPOINT_NAME: props.sagemakerEndpointName,
        ACCOUNTS_TABLE: props.dataStack.accountsTable.tableName,
        ACTIONS_TABLE: props.dataStack.actionsTable.tableName,
        CACHE_TABLE: props.dataStack.cacheTable.tableName,
        BEDROCK_MAX_TOKENS: '600',
        BEDROCK_TEMPERATURE: '0.2',
      },
    });

    // Least-privilege DynamoDB grants (accounts table is strictly read-only).
    props.dataStack.accountsTable.grantReadData(this.copilotFunction);
    props.dataStack.actionsTable.grantReadWriteData(this.copilotFunction);
    props.dataStack.cacheTable.grantReadWriteData(this.copilotFunction);

    // Scoped Bedrock InvokeModel permission for Amazon Nova Lite + US inference profile.
    this.copilotFunction.addToRolePolicy(
      new iam.PolicyStatement({
        sid: 'AllowBedrockNovaLiteInvoke',
        effect: iam.Effect.ALLOW,
        actions: ['bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream'],
        resources: [
          `arn:aws:bedrock:*::foundation-model/amazon.nova-lite-v1:0`,
          `arn:aws:bedrock:${this.region}:${this.account}:inference-profile/us.amazon.nova-lite-v1:0`,
        ],
      })
    );

    // Scoped SageMaker Serverless Endpoint invocation permission (no wildcard).
    this.copilotFunction.addToRolePolicy(
      new iam.PolicyStatement({
        sid: 'AllowSageMakerChurnEndpointInvoke',
        effect: iam.Effect.ALLOW,
        actions: ['sagemaker:InvokeEndpoint'],
        resources: [
          `arn:aws:sagemaker:${this.region}:${this.account}:endpoint/${props.sagemakerEndpointName}`,
        ],
      })
    );

    const lambdaIntegration = new HttpLambdaIntegration(
      'CopilotLambdaIntegration',
      this.copilotFunction,
      { timeout: cdk.Duration.seconds(29) }
    );

    this.httpApi = new apigwv2.HttpApi(this, 'RetainGuardHttpApi', {
      apiName: 'RetainGuardHttpApi',
      corsPreflight: {
        allowHeaders: ['Content-Type'],
        allowMethods: [
          apigwv2.CorsHttpMethod.GET,
          apigwv2.CorsHttpMethod.POST,
          apigwv2.CorsHttpMethod.OPTIONS,
        ],
        allowOrigins: ['*'],
      },
    });

    this.httpApi.addRoutes({
      path: '/health',
      methods: [apigwv2.HttpMethod.GET],
      integration: lambdaIntegration,
    });
    this.httpApi.addRoutes({
      path: '/accounts',
      methods: [apigwv2.HttpMethod.GET],
      integration: lambdaIntegration,
    });
    this.httpApi.addRoutes({
      path: '/accounts/{account_id}/actions',
      methods: [apigwv2.HttpMethod.GET],
      integration: lambdaIntegration,
    });
    this.httpApi.addRoutes({
      path: '/copilot',
      methods: [apigwv2.HttpMethod.POST],
      integration: lambdaIntegration,
    });
    this.httpApi.addRoutes({
      path: '/approve',
      methods: [apigwv2.HttpMethod.POST],
      integration: lambdaIntegration,
    });

    // Also expose a Function URL (15-min timeout) as a long-running cold-start fallback if needed.
    const fnUrl = this.copilotFunction.addFunctionUrl({
      authType: lambda.FunctionUrlAuthType.NONE,
      cors: {
        allowedOrigins: ['*'],
        allowedMethods: [lambda.HttpMethod.ALL],
        allowedHeaders: ['Content-Type'],
      },
    });

    new cdk.CfnOutput(this, 'HttpApiUrl', { value: this.httpApi.apiEndpoint });
    new cdk.CfnOutput(this, 'FunctionUrl', { value: fnUrl.url });
  }
}
