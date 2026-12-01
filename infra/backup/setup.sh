#!/usr/bin/env bash
# Sets up Talqava's backups in AWS, one step at a time. Safe to run again.
#   ./setup.sh check | main | vault | replication | export | run-export | alert | mirror
# Read README.md first. The vault's lock cannot be turned off once it is made.
set -euo pipefail
cd "$(dirname "$0")"

export AWS_PROFILE="${AWS_PROFILE:-talqava}" AWS_PAGER=""
REGION=us-east-2
VAULT_REGION="${VAULT_REGION:-us-east-2}"
MAIN=talqava-user-data
VAULT=talqava-user-data-vault
SECRET=talqava/appwrite-export-key
FUNCTION=talqava-appwrite-export
APPWRITE_PROJECT=6b0c9eb9003662dc21cf
APPWRITE_ENDPOINT=https://nyc.cloud.appwrite.io/v1
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT

main_s3()  { local op=$1; shift; aws s3api "$op" --region $REGION --bucket $MAIN --expected-bucket-owner "$ACCOUNT" "$@"; }
vault_s3() { local op=$1; shift; aws s3api "$op" --region "$VAULT_REGION" --bucket $VAULT --expected-bucket-owner "$ACCOUNT" "$@"; }
fill() { sed -e "s/__ACCOUNT__/$ACCOUNT/g" -e "s/__VAULT__/$VAULT/g" "$1"; }

# put_role NAME SERVICE POLICY_JSON
# Create or update a role only one AWS service in this project can use.
put_role() {
  local trust
  trust='{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"'$2'"},"Action":"sts:AssumeRole","Condition":{"StringEquals":{"aws:SourceAccount":"'$ACCOUNT'"}}}]}'
  # Lambda does not send aws:SourceAccount when it assumes an execution role.
  [ "$2" = lambda.amazonaws.com ] &&
    trust='{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
  if aws iam get-role --role-name "$1" >/dev/null 2>&1; then
    aws iam update-assume-role-policy --role-name "$1" --policy-document "$trust"
  else
    aws iam create-role --role-name "$1" --assume-role-policy-document "$trust" >/dev/null
    sleep 10 # a new role takes a moment before other services can use it
  fi
  aws iam put-role-policy --role-name "$1" --policy-name "$1" --policy-document "$3"
}

need_vault() {
  vault_s3 head-bucket >/dev/null || { echo "The vault is not there, or not ours. Run './setup.sh vault' first." >&2; exit 1; }
}

step_check() {
  echo "Project account: $ACCOUNT"
  main_s3 get-bucket-location
  main_s3 get-bucket-versioning
  main_s3 get-bucket-lifecycle-configuration || true
  main_s3 get-bucket-replication || true
}

# Versioning and the 30-day rule on the main bucket. Other rules are kept.
step_main() {
  main_s3 get-bucket-lifecycle-configuration >"$WORK/now.json" 2>"$WORK/err" || {
    grep -q NoSuchLifecycleConfiguration "$WORK/err" || { cat "$WORK/err" >&2; exit 1; }
    echo '{"Rules":[]}' >"$WORK/now.json"
  }
  python3 - "$WORK/now.json" lifecycle-main.json >"$WORK/merged.json" <<'PY'
import json, sys
now, ours = (json.load(open(p))["Rules"] for p in sys.argv[1:])
ids = {r["ID"] for r in ours}
print(json.dumps({"Rules": [r for r in now if r.get("ID") not in ids] + ours}))
PY
  main_s3 put-bucket-versioning --versioning-configuration Status=Enabled
  main_s3 put-bucket-lifecycle-configuration --lifecycle-configuration "file://$WORK/merged.json" >/dev/null
  step_check
}

# The locked second copy. Object Lock cannot be turned off afterwards.
step_vault() {
  if ! vault_s3 head-bucket >/dev/null 2>&1; then
    aws s3api create-bucket --region "$VAULT_REGION" --bucket $VAULT \
      --object-lock-enabled-for-bucket --object-ownership BucketOwnerEnforced \
      --create-bucket-configuration LocationConstraint="$VAULT_REGION" >/dev/null
    aws s3api wait bucket-exists --region "$VAULT_REGION" --bucket $VAULT
  fi
  vault_s3 put-public-access-block --public-access-block-configuration \
    BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
  vault_s3 put-bucket-encryption --server-side-encryption-configuration \
    '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"},"BucketKeyEnabled":true,"BlockedEncryptionTypes":{"EncryptionType":["SSE-C"]}}]}'
  vault_s3 put-bucket-policy --policy '{"Version":"2012-10-17","Statement":[{"Sid":"HttpsOnly","Effect":"Deny","Principal":"*","Action":"s3:*","Resource":["arn:aws:s3:::'$VAULT'","arn:aws:s3:::'$VAULT'/*"],"Condition":{"Bool":{"aws:SecureTransport":"false"}}}]}'
  vault_s3 put-object-lock-configuration --object-lock-configuration file://object-lock.json >/dev/null
  vault_s3 put-bucket-lifecycle-configuration --lifecycle-configuration file://lifecycle-vault.json >/dev/null
}

# Copy every new object in the main bucket to the vault.
step_replication() {
  need_vault
  if main_s3 get-bucket-replication >"$WORK/rep.json" 2>/dev/null &&
    ! grep -q '"copy-to-vault"' "$WORK/rep.json"; then
    echo "Another replication setup exists. Merge by hand." >&2; exit 1
  fi
  put_role talqava-backup-replication s3.amazonaws.com '{"Version":"2012-10-17","Statement":[
    {"Effect":"Allow","Action":["s3:GetReplicationConfiguration","s3:ListBucket"],"Resource":"arn:aws:s3:::'$MAIN'"},
    {"Effect":"Allow","Action":["s3:GetObjectVersionForReplication","s3:GetObjectVersionAcl","s3:GetObjectVersionTagging"],"Resource":"arn:aws:s3:::'$MAIN'/*"},
    {"Effect":"Allow","Action":["s3:ReplicateObject","s3:ReplicateDelete","s3:ReplicateTags"],"Resource":"arn:aws:s3:::'$VAULT'/*"}]}'
  fill replication.json >"$WORK/replication.json"
  main_s3 put-bucket-replication --replication-configuration "file://$WORK/replication.json"
}

# The nightly Appwrite copy: secret, function, schedule.
step_export() {
  need_vault
  aws secretsmanager describe-secret --region $REGION --secret-id $SECRET >/dev/null 2>&1 ||
    aws secretsmanager create-secret --region $REGION --name $SECRET --secret-string PLACEHOLDER >/dev/null
  local secret_arn logs fn_arn vars
  secret_arn=$(aws secretsmanager describe-secret --region $REGION --secret-id $SECRET --query ARN --output text)
  logs=/aws/lambda/$FUNCTION
  fn_arn=arn:aws:lambda:$REGION:$ACCOUNT:function:$FUNCTION

  aws logs create-log-group --region $REGION --log-group-name $logs 2>/dev/null || true
  aws logs put-retention-policy --region $REGION --log-group-name $logs --retention-in-days 30
  put_role $FUNCTION lambda.amazonaws.com '{"Version":"2012-10-17","Statement":[
    {"Effect":"Allow","Action":"s3:PutObject","Resource":["arn:aws:s3:::'$VAULT'/appwrite-exports/daily/*","arn:aws:s3:::'$VAULT'/appwrite-exports/monthly/*"]},
    {"Effect":"Allow","Action":"secretsmanager:GetSecretValue","Resource":"'$secret_arn'"},
    {"Effect":"Allow","Action":["logs:CreateLogStream","logs:PutLogEvents"],"Resource":"arn:aws:logs:'$REGION:$ACCOUNT':log-group:'$logs':*"}]}'

  (cd lambda && zip -qX "$WORK/function.zip" appwrite_export.py)
  vars="Variables={SECRET_ID=$SECRET,VAULT=$VAULT,VAULT_REGION=$VAULT_REGION,VAULT_OWNER=$ACCOUNT,APPWRITE_PROJECT=$APPWRITE_PROJECT,APPWRITE_ENDPOINT=$APPWRITE_ENDPOINT}"
  if aws lambda get-function --region $REGION --function-name $FUNCTION >/dev/null 2>&1; then
    aws lambda update-function-code --region $REGION --function-name $FUNCTION --zip-file "fileb://$WORK/function.zip" >/dev/null
    aws lambda wait function-updated --region $REGION --function-name $FUNCTION
    aws lambda update-function-configuration --region $REGION --function-name $FUNCTION --environment "$vars" >/dev/null
  else
    aws lambda create-function --region $REGION --function-name $FUNCTION --runtime python3.13 --architectures arm64 \
      --handler appwrite_export.handler --timeout 900 --memory-size 512 \
      --role "arn:aws:iam::$ACCOUNT:role/$FUNCTION" --environment "$vars" --zip-file "fileb://$WORK/function.zip" >/dev/null
  fi

  put_role talqava-backup-schedule scheduler.amazonaws.com '{"Version":"2012-10-17","Statement":[
    {"Effect":"Allow","Action":"lambda:InvokeFunction","Resource":"'$fn_arn'"}]}'
  local verb=create-schedule
  aws scheduler get-schedule --region $REGION --name talqava-appwrite-export-nightly >/dev/null 2>&1 && verb=update-schedule
  aws scheduler $verb --region $REGION --name talqava-appwrite-export-nightly \
    --schedule-expression 'cron(0 3 * * ? *)' --schedule-expression-timezone America/New_York \
    --flexible-time-window Mode=OFF \
    --target '{"Arn":"'$fn_arn'","RoleArn":"arn:aws:iam::'$ACCOUNT':role/talqava-backup-schedule"}' >/dev/null
}

step_run_export() {
  aws lambda invoke --region $REGION --function-name $FUNCTION --cli-read-timeout 900 "$WORK/out.json"
  cat "$WORK/out.json"; echo
}

# An email when the nightly export fails. AWS sends one message first, which must be confirmed.
step_alert() {
  local topic email="${ALERT_EMAIL:-ricky@talqava.com}"
  topic=$(aws sns create-topic --region $REGION --name talqava-backup-alerts --query TopicArn --output text)
  aws sns list-subscriptions-by-topic --region $REGION --topic-arn "$topic" --query 'Subscriptions[].Endpoint' --output text | grep -qx "$email" ||
    aws sns subscribe --region $REGION --topic-arn "$topic" --protocol email --notification-endpoint "$email" >/dev/null
  aws cloudwatch put-metric-alarm --region $REGION --alarm-name talqava-appwrite-export-failed \
    --alarm-description "The nightly Appwrite export failed. See RESTORE.md." \
    --namespace AWS/Lambda --metric-name Errors --dimensions Name=FunctionName,Value=$FUNCTION \
    --statistic Sum --period 3600 --evaluation-periods 1 --threshold 1 \
    --comparison-operator GreaterThanOrEqualToThreshold --treat-missing-data notBreaching \
    --alarm-actions "$topic"
  # And when the schedule never starts it: no run at all in a day.
  aws cloudwatch put-metric-alarm --region $REGION --alarm-name talqava-appwrite-export-missing \
    --alarm-description "The nightly Appwrite export did not run in the last day. See RESTORE.md." \
    --namespace AWS/Lambda --metric-name Invocations --dimensions Name=FunctionName,Value=$FUNCTION \
    --statistic Sum --period 86400 --evaluation-periods 1 --threshold 1 \
    --comparison-operator LessThanThreshold --treat-missing-data breaching \
    --alarm-actions "$topic"
  echo "Alert set. Confirm the email AWS sent to $email."
}

# Lets the nightly GitHub job (backup-mirror.yml) write code bundles and release files into the vault, and nothing
# else. GitHub signs in with a short-lived token for the main branch of Talqava/Talqava only: no AWS key is stored.
step_mirror() {
  need_vault
  local gh=token.actions.githubusercontent.com oidc=arn:aws:iam::$ACCOUNT:oidc-provider/token.actions.githubusercontent.com
  aws iam get-open-id-connect-provider --open-id-connect-provider-arn "$oidc" >/dev/null 2>&1 ||
    aws iam create-open-id-connect-provider --url https://$gh --client-id-list sts.amazonaws.com >/dev/null
  # GitHub names this repository with its permanent ID numbers, so a renamed or re-created one cannot take its place.
  # See: gh api repos/Talqava/Talqava/actions/oidc/customization/sub
  local trust='{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Federated":"'$oidc'"},"Action":"sts:AssumeRoleWithWebIdentity","Condition":{"StringEquals":{"'$gh':aud":"sts.amazonaws.com","'$gh':sub":"repo:Talqava@360004059/Talqava@1468023753:ref:refs/heads/main"}}}]}'
  if aws iam get-role --role-name talqava-backup-mirror >/dev/null 2>&1; then
    aws iam update-assume-role-policy --role-name talqava-backup-mirror --policy-document "$trust"
  else
    aws iam create-role --role-name talqava-backup-mirror --assume-role-policy-document "$trust" >/dev/null
  fi
  aws iam put-role-policy --role-name talqava-backup-mirror --policy-name talqava-backup-mirror --policy-document '{"Version":"2012-10-17","Statement":[
    {"Effect":"Allow","Action":"s3:PutObject","Resource":["arn:aws:s3:::'$VAULT'/code-mirror/*","arn:aws:s3:::'$VAULT'/releases/*"]},
    {"Effect":"Allow","Action":"s3:ListBucket","Resource":"arn:aws:s3:::'$VAULT'","Condition":{"StringLike":{"s3:prefix":["releases/*"]}}}]}'
  vault_s3 put-bucket-lifecycle-configuration --lifecycle-configuration file://lifecycle-vault.json >/dev/null
  echo "Role ready. Give GitHub its name (no key involved):"
  echo "  gh secret set AWS_BACKUP_ROLE_ARN --repo Talqava/Talqava --body arn:aws:iam::$ACCOUNT:role/talqava-backup-mirror"
}

case "${1:-}" in
  check | main | vault | replication | export | alert | mirror) "step_$1" ;;
  run-export) step_run_export ;;
  *) sed -n '2,4p' "$0"; exit 2 ;;
esac
