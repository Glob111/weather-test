#!/usr/bin/env bash
# Terraform against the compose LocalStack (no deployer, no web).
#   local.sh up    infra containers + migrations/seed + build zips + terraform apply + invoke fetch
#   local.sh down  terraform state for LocalStack is dropped together with the containers/volumes
set -euo pipefail
cd "$(dirname "$0")/../../.."
TF="terraform -chdir=infra/terraform"
ARCH=$([ "$(uname -m)" = arm64 ] || [ "$(uname -m)" = aarch64 ] && echo arm64 || echo x86_64)

# same optional variables as compose passes to the deployer; the shell wins over .env, like in compose
if [ -f .env ]; then
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in ''|\#*) continue ;; esac
    key=${line%%=*}
    [ -z "${!key+x}" ] && export "$line"
  done < .env
fi
export TF_VAR_anthropic_api_key="${ANTHROPIC_API_KEY:-}" TF_VAR_claude_model="${CLAUDE_MODEL:-}" \
  TF_VAR_anthropic_base_url="${ANTHROPIC_BASE_URL:-}"

case "${1:-}" in
  up)
    docker compose up -d --wait localstack postgres redis
    docker compose run --rm --build migrate
    npx tsx infra/build-lambdas.ts "$ARCH"
    $TF init -input=false >/dev/null
    $TF workspace select -or-create localstack >/dev/null
    $TF apply -input=false -auto-approve -var target=localstack -var lambda_architecture="$ARCH"
    AWS_ENDPOINT_URL=http://localhost:4566 AWS_REGION=us-east-1 AWS_ACCESS_KEY_ID=test AWS_SECRET_ACCESS_KEY=test \
      npx tsx infra/invoke.ts fetch
    echo "API: $($TF output -raw api_url)/api/locations"
    ;;
  down)
    docker compose down -v
    # LocalStack keeps no state across restarts, so the local workspace state is stale now
    rm -f infra/terraform/terraform.tfstate.d/localstack/terraform.tfstate \
      infra/terraform/terraform.tfstate.d/localstack/terraform.tfstate.backup
    ;;
  *) echo "usage: $0 up|down" >&2; exit 2 ;;
esac
