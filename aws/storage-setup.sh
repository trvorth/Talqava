#!/usr/bin/env bash
# Sets up the one private Amazon S3 bucket that holds Talqava users' cloud data (Files, synced Contacts, backups,
# organization sync records), and the key the Appwrite `support` function signs addresses with.
#
# Run it only with the owner's yes: it creates things in the Talqava AWS account. Nothing costs money until data is stored.
#   AWS_PROFILE=talqava ./aws/storage-setup.sh
# It prints the key once. Put it straight into the Appwrite console (Functions > support > Settings > Variables) as
# AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY, with TALQAVA_S3_BUCKET and TALQAVA_S3_REGION. Do not save it anywhere else.
set -euo pipefail
BUCKET="${TALQAVA_S3_BUCKET:-talqava-user-data}"
REGION="${TALQAVA_S3_REGION:-us-east-2}"
SIGNER="talqava-storage-signer"
HERE="$(cd "$(dirname "$0")" && pwd)"

echo "Creating the private bucket $BUCKET in $REGION"
aws s3api create-bucket --bucket "$BUCKET" --region "$REGION" --create-bucket-configuration "LocationConstraint=$REGION"
aws s3api put-public-access-block --bucket "$BUCKET" --public-access-block-configuration \
  BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
aws s3api put-bucket-ownership-controls --bucket "$BUCKET" --ownership-controls 'Rules=[{ObjectOwnership=BucketOwnerEnforced}]'
# Amazon's own encryption at rest as well; the files are already encrypted on the computer before they arrive.
aws s3api put-bucket-encryption --bucket "$BUCKET" --server-side-encryption-configuration \
  '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"},"BucketKeyEnabled":true}]}'
# Only signed HTTPS requests.
aws s3api put-bucket-policy --bucket "$BUCKET" --policy "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Sid\":\"HttpsOnly\",\"Effect\":\"Deny\",\"Principal\":\"*\",\"Action\":\"s3:*\",\"Resource\":[\"arn:aws:s3:::$BUCKET\",\"arn:aws:s3:::$BUCKET/*\"],\"Condition\":{\"Bool\":{\"aws:SecureTransport\":\"false\"}}}]}"
# Leftovers of uploads that never finished go after a day.
aws s3api put-bucket-lifecycle-configuration --bucket "$BUCKET" --lifecycle-configuration \
  '{"Rules":[{"ID":"unfinished-uploads","Status":"Enabled","Filter":{},"AbortIncompleteMultipartUpload":{"DaysAfterInitiation":1}}]}'
# The web app (later) uploads from the browser.
aws s3api put-bucket-cors --bucket "$BUCKET" --cors-configuration \
  '{"CORSRules":[{"AllowedOrigins":["https://app.talqava.com","https://talqava.com"],"AllowedMethods":["GET","PUT","HEAD"],"AllowedHeaders":["*"],"MaxAgeSeconds":3600}]}'

echo "Creating $SIGNER, which may reach this bucket and nothing else"
aws iam create-user --user-name "$SIGNER" >/dev/null
sed "s/BUCKET/$BUCKET/g" "$HERE/storage-policy.json" > /tmp/talqava-storage-policy.json
aws iam put-user-policy --user-name "$SIGNER" --policy-name talqava-user-data-only --policy-document file:///tmp/talqava-storage-policy.json
rm /tmp/talqava-storage-policy.json

echo "Adding a \$15 a month spending alert"
ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"
EMAIL="${TALQAVA_ALERT_EMAIL:?Set TALQAVA_ALERT_EMAIL to the address for the spending alert}"
aws budgets create-budget --account-id "$ACCOUNT" \
  --budget '{"BudgetName":"talqava-storage","BudgetLimit":{"Amount":"15","Unit":"USD"},"TimeUnit":"MONTHLY","BudgetType":"COST"}' \
  --notifications-with-subscribers "[{\"Notification\":{\"NotificationType\":\"ACTUAL\",\"ComparisonOperator\":\"GREATER_THAN\",\"Threshold\":100,\"ThresholdType\":\"PERCENTAGE\"},\"Subscribers\":[{\"SubscriptionType\":\"EMAIL\",\"Address\":\"$EMAIL\"}]}]"

echo
echo "The signing key, shown once. Paste it into the Appwrite support function's variables, then clear this screen."
aws iam create-access-key --user-name "$SIGNER" --query 'AccessKey.[AccessKeyId,SecretAccessKey]' --output text
echo "Also set TALQAVA_S3_BUCKET=$BUCKET and TALQAVA_S3_REGION=$REGION there."
