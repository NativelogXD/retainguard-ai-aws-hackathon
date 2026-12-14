import * as path from 'path';
import * as cdk from 'aws-cdk-lib';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import { Construct } from 'constructs';
import { DataStack } from './data-stack';

export interface WebStackProps extends cdk.StackProps {
  readonly dataStack: DataStack;
  readonly frontendDistPath?: string;
}

/**
 * Static SPA hosting layer for RetainGuard AI.
 *
 * - Serves the private S3 webBucket from DataStack exclusively via CloudFront Origin Access Control (OAC).
 * - Enforces HTTPS redirection (REDIRECT_TO_HTTPS) and PriceClass_100 for FinOps / AWS Free Plan alignment.
 * - Configures SPA fallback error responses (403/404 -> /index.html with HTTP 200) for client-side routing.
 * - Automates asset uploads and CloudFront cache invalidation (/*) via BucketDeployment.
 */
export class WebStack extends cdk.Stack {
  public readonly distribution: cloudfront.Distribution;

  constructor(scope: Construct, id: string, props: WebStackProps) {
    super(scope, id, props);

    const frontendDistPath =
      props.frontendDistPath ?? path.join(__dirname, '..', '..', 'frontend', 'dist');

    // Reference the DataStack S3 bucket via attributes so S3BucketOrigin.withOriginAccessControl()
    // provisions an AWS::CloudFront::OriginAccessControl in WebStack without mutating DataStack's
    // bucket policy (which would introduce a DataStack <-> WebStack circular dependency).
    // DataStack declaratively grants account-scoped CloudFront OAC read access to this bucket.
    const originBucket = s3.Bucket.fromBucketAttributes(this, 'RetainGuardWebOriginBucket', {
      bucketName: props.dataStack.webBucket.bucketName,
      bucketRegionalDomainName: props.dataStack.webBucket.bucketRegionalDomainName,
    });

    this.distribution = new cloudfront.Distribution(this, 'RetainGuardWebDistribution', {
      comment: 'RetainGuard AI SPA distribution (private S3 origin via OAC)',
      defaultRootObject: 'index.html',
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(originBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        compress: true,
      },
      errorResponses: [
        {
          httpStatus: 403,
          responseHttpStatus: 200,
          responsePagePath: '/index.html',
          ttl: cdk.Duration.seconds(60),
        },
        {
          httpStatus: 404,
          responseHttpStatus: 200,
          responsePagePath: '/index.html',
          ttl: cdk.Duration.seconds(60),
        },
      ],
    });

    cdk.Annotations.of(this.distribution).acknowledgeWarning(
      '@aws-cdk/aws-cloudfront-origins:updateImportedBucketPolicyOac',
      'CloudFront OAC read-only bucket policy is managed declaratively on DataStack.webBucket to avoid a cross-stack circular dependency.'
    );

    new s3deploy.BucketDeployment(this, 'DeployRetainGuardFrontend', {
      sources: [s3deploy.Source.asset(frontendDistPath)],
      destinationBucket: props.dataStack.webBucket,
      distribution: this.distribution,
      distributionPaths: ['/*'],
    });

    new cdk.CfnOutput(this, 'WebUrl', {
      value: `https://${this.distribution.distributionDomainName}`,
      description: 'Public HTTPS CloudFront URL for RetainGuard AI',
    });

    new cdk.CfnOutput(this, 'DistributionId', {
      value: this.distribution.distributionId,
      description: 'CloudFront Distribution ID for cache invalidation and verification',
    });
  }
}
