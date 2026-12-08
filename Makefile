# One-command entry points. Run `make` or `make help` for the list.
# Local modes need Docker Desktop; the Claude spy needs Claude Code logged in on this machine.

SPY_PORT ?= 8787
SPY_ENV  := ANTHROPIC_API_KEY=spy-not-a-real-key ANTHROPIC_BASE_URL=http://host.docker.internal:$(SPY_PORT)
SPY_PID  := build/claude-spy.pid

.DEFAULT_GOAL := help
.PHONY: help install up up-spy down logs spy spy-start spy-stop \
        tf-local-up tf-local-up-spy tf-local-down \
        check typecheck test e2e build-lambdas \
        aws-plan aws-apply aws-migrate aws-up aws-destroy

help: ## Show this list
	@awk 'BEGIN {FS = ":.*## "} /^[a-zA-Z0-9_-]+:.*## / {printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2}' $(MAKEFILE_LIST)

install: ## Install dependencies and generate the Prisma client
	npm ci
	npx prisma generate

# --- Local: Docker Compose (backend + web page) ----------------------------------------------

up: ## Start everything locally (page: http://localhost:8080); chat uses the key from .env or the stub
	docker compose up --build -d

up-spy: spy-start ## Same as `up`, but the chat goes to Claude through the local Claude spy
	$(SPY_ENV) docker compose up --build -d

down: spy-stop ## Stop everything and delete local data (any local mode)
	infra/terraform/scripts/local.sh down

logs: ## Follow container logs
	docker compose logs -f

# --- Claude spy ------------------------------------------------------------------------------

spy: ## Run the Claude spy in the foreground (shows a short line per request)
	npm run spy

spy-start: ## Start the Claude spy in the background (its output is discarded)
	@mkdir -p build
	@if [ -f $(SPY_PID) ] && kill -0 "$$(cat $(SPY_PID))" 2>/dev/null; then \
		echo "Claude spy is already running"; \
	elif lsof -nP -iTCP:$(SPY_PORT) -sTCP:LISTEN >/dev/null 2>&1; then \
		echo "Port $(SPY_PORT) is already in use (a spy started elsewhere?)"; \
	else \
		SPY_PORT=$(SPY_PORT) nohup node --import tsx scripts/claude-spy.ts >/dev/null 2>&1 & echo $$! > $(SPY_PID); \
		for i in $$(seq 1 40); do lsof -nP -iTCP:$(SPY_PORT) -sTCP:LISTEN >/dev/null 2>&1 && break; sleep 0.5; done; \
		echo "Claude spy started on port $(SPY_PORT)"; \
	fi

spy-stop: ## Stop the background Claude spy started by `make`
	@if [ -f $(SPY_PID) ]; then kill "$$(cat $(SPY_PID))" 2>/dev/null || true; rm -f -- $(SPY_PID); echo "Claude spy stopped"; fi

# --- Local: Terraform against LocalStack (backend only, no web page) -------------------------

tf-local-up: ## Backend only, deployed by Terraform to LocalStack
	infra/terraform/scripts/local.sh up

tf-local-up-spy: spy-start ## Same as `tf-local-up`, chat through the Claude spy
	$(SPY_ENV) infra/terraform/scripts/local.sh up

tf-local-down: down ## Alias of `down`

# --- Checks ----------------------------------------------------------------------------------

check: typecheck test ## Type check + unit tests

typecheck: ## TypeScript type check
	npm run typecheck

test: ## Unit tests
	npm test

e2e: ## End-to-end check against a running local stack (any local mode)
	npm run e2e

build-lambdas: ## Build Lambda zips into build/lambda/<arch>/ (ARCH=arm64|x86_64, default: host)
	npm run build:lambdas -- $(ARCH)

# --- Real AWS (not verified; uses your AWS credentials and costs money) ----------------------

aws-plan: ## Terraform plan for AWS (OFFLINE=1 to plan without credentials)
	infra/terraform/scripts/aws.sh plan

aws-apply: ## Create or update the AWS stack (asks for confirmation)
	infra/terraform/scripts/aws.sh apply

aws-migrate: ## Run DB migrations and the seed on AWS (after apply)
	infra/terraform/scripts/aws.sh migrate

aws-up: aws-apply aws-migrate ## apply + migrate in one go

aws-destroy: ## Delete the AWS stack
	infra/terraform/scripts/aws.sh destroy
