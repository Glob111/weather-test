#!/usr/bin/env bash
# Terraform against a real AWS account (credentials from the usual AWS env/profile).
#   aws.sh plan            build arm64 zips + terraform plan (add OFFLINE=1 to plan without credentials)
#   aws.sh apply           build arm64 zips + terraform apply (asks for confirmation)
#   aws.sh migrate         invoke the migrate Lambda: SQL migrations + seed (idempotent)
#   aws.sh destroy         terraform destroy (asks for confirmation)
# Extra terraform args after the command, e.g. aws.sh plan -var region=eu-central-1
set -euo pipefail
cd "$(dirname "$0")/../../.."
TF="terraform -chdir=infra/terraform"
ARCH=arm64
cmd="${1:-}"; shift || true
unset AWS_ENDPOINT_URL

tf_init() {
  $TF init -input=false >/dev/null
  $TF workspace select -or-create aws >/dev/null
}
vars=(-var target=aws -var lambda_architecture="$ARCH")
[ "${OFFLINE:-}" = 1 ] && vars+=(-var offline_plan=true)

case "$cmd" in
  plan)    npx tsx infra/build-lambdas.ts "$ARCH"; tf_init; $TF plan -input=false "${vars[@]}" "$@" ;;
  apply)   [ "${OFFLINE:-}" = 1 ] && { echo "OFFLINE=1 is for plan only" >&2; exit 2; }
           npx tsx infra/build-lambdas.ts "$ARCH"; tf_init; $TF apply -input=false "${vars[@]}" "$@" ;;
  migrate) tf_init
           AWS_REGION="${AWS_REGION:-$($TF output -raw region 2>/dev/null || echo us-east-1)}" \
             npx tsx infra/invoke.ts "$($TF output -raw migrate_function)" ;;
  destroy) tf_init; $TF destroy -input=false "${vars[@]}" "$@" ;;
  *) echo "usage: $0 plan|apply|migrate|destroy [terraform args]" >&2; exit 2 ;;
esac
