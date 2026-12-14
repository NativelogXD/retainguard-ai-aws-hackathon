import * as cdk from 'aws-cdk-lib';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';

/**
 * Stateful storage layer for RetainGuard AI (Clase 5 + Clase 6 preparation).
 *
 * Design principles:
 * - All DynamoDB tables use PAY_PER_REQUEST (Always Free 25 GB tier, USD 0 when idle).
 * - Explicit AWS_MANAGED encryption and DESTROY removalPolicy for clean post-hackathon teardown.
 * - Imports the existing ML bucket created in Step 1.3 as a typed IBucket reference so
 *   downstream stacks never hardcode bucket names.
 */
export class DataStack extends cdk.Stack {
  public readonly mlBucket: s3.IBucket;
  public readonly webBucket: s3.Bucket;
  //tablas para DynamoDB
  public readonly accountsTable: dynamodb.Table;
  public readonly actionsTable: dynamodb.Table;
  public readonly cacheTable: dynamodb.Table;

  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // Reference to the private ML bucket created visually in S3 Console (Step 1.3).
    this.mlBucket = s3.Bucket.fromBucketName(
      this,
      'RetainGuardMlBucket',
      `retainguard-ml-${this.account}-${this.region}`
    );

    // Private S3 bucket for the SPA frontend (served exclusively via CloudFront OAC in Fase 4).
    this.webBucket = new s3.Bucket(this, 'RetainGuardWebBucket', {
      bucketName: `retainguard-web-${this.account}-${this.region}`,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // Declarative account-scoped CloudFront OAC read policy avoids a DataStack <-> WebStack cycle.
    this.webBucket.addToResourcePolicy(
      new iam.PolicyStatement({
        sid: 'AllowCloudFrontOacReadOnly',
        effect: iam.Effect.ALLOW,
        principals: [new iam.ServicePrincipal('cloudfront.amazonaws.com')],
        actions: ['s3:GetObject'],
        resources: [this.webBucket.arnForObjects('*')],
        conditions: {
          ArnLike: {
            'AWS:SourceArn': `arn:aws:cloudfront::${this.account}:distribution/*`,
          },
        },
      })
    );

    // 1. B2B synthetic accounts catalog (read-only for copilot query tools).
    this.accountsTable = new dynamodb.Table(this, 'RetainGuardAccountsTable', {
      tableName: 'RetainGuardAccounts',
      partitionKey: { name: 'account_id', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      encryption: dynamodb.TableEncryption.AWS_MANAGED,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    // 2. HITL retention actions log (PENDING_APPROVAL -> APPROVED / REJECTED / UNSURE).
    this.actionsTable = new dynamodb.Table(this, 'RetainGuardActionsTable', {
      tableName: 'RetainGuardActions',
      partitionKey: { name: 'action_id', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'created_at', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      encryption: dynamodb.TableEncryption.AWS_MANAGED,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    // GSI enables O(1) Query of HITL action history per B2B account without table Scans.
    this.actionsTable.addGlobalSecondaryIndex({
      indexName: 'byAccountIndex',
      partitionKey: { name: 'account_id', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'created_at', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });

    // 3. FinOps response cache with automatic TTL expiration (repeat queries = USD 0.00).
    this.cacheTable = new dynamodb.Table(this, 'RetainGuardCacheTable', {
      tableName: 'RetainGuardCache',
      partitionKey: { name: 'cache_key', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      encryption: dynamodb.TableEncryption.AWS_MANAGED,
      timeToLiveAttribute: 'expires_at',
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    new cdk.CfnOutput(this, 'MlBucketName', { value: this.mlBucket.bucketName });
    new cdk.CfnOutput(this, 'WebBucketName', { value: this.webBucket.bucketName });
    new cdk.CfnOutput(this, 'AccountsTableName', { value: this.accountsTable.tableName });
    new cdk.CfnOutput(this, 'ActionsTableName', { value: this.actionsTable.tableName });
    new cdk.CfnOutput(this, 'CacheTableName', { value: this.cacheTable.tableName });
  }
}
