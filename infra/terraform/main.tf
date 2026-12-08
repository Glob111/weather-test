locals {
  is_local   = var.target == "localstack"
  is_aws     = !local.is_local
  fake_creds = local.is_local || var.offline_plan

  # LocalStack keeps the plain names infra/deploy.ts uses (the e2e relies on them); aws gets a prefix.
  prefix = local.is_local ? "" : "${var.name_prefix}-"
  bucket = local.is_local ? "weather-raw" : coalesce(var.raw_bucket_name, "${var.name_prefix}-raw-${random_id.bucket[0].hex}")
  bus    = "${local.prefix}weather-bus"
  stage  = coalesce(var.stage_name, local.is_local ? "local" : "prod")

  # a queue's visibility timeout cannot be shorter than the consumer Lambda timeout
  consumer_timeout = 20
  queues           = toset(["parse", "cells", "push", "urgent"])
  mappings = {
    parse  = { queue = "parse", fn = "parse" }
    cells  = { queue = "cells", fn = "advice" }
    push   = { queue = "push", fn = "push" }
    urgent = { queue = "urgent", fn = "push" }
  }

  # what each function touches (drives env, IAM and VPC attachment)
  functions = {
    fetch      = { db = false, redis = false }
    parse      = { db = true, redis = false }
    dispatcher = { db = false, redis = false }
    advice     = { db = true, redis = true }
    scheduler  = { db = true, redis = true }
    push       = { db = true, redis = false }
    api        = { db = true, redis = true }
  }
  # the migrate Lambda exists on aws only (locally: docker compose run --rm migrate)
  all_functions = merge(local.functions, local.is_aws ? { migrate = { db = true, redis = false } } : {})

  fn_name = { for k in keys(local.all_functions) : k => "${local.prefix}${k}" }

  # LocalStack: queue URLs as infra/deploy.ts sets them (the endpoint seen from Lambda containers)
  queue_url = {
    for q in local.queues : q => local.is_local
    ? "http://localstack:4566/000000000000/${q}-queue"
    : aws_sqs_queue.main[q].url
  }

  redis_url = local.is_local ? var.local_redis_url : "rediss://${aws_elasticache_replication_group.redis[0].primary_endpoint_address}:6379"

  common_env = {
    RAW_BUCKET         = local.bucket
    EVENT_BUS          = local.bus
    PARSE_QUEUE_URL    = local.queue_url["parse"]
    CELLS_QUEUE_URL    = local.queue_url["cells"]
    PUSH_QUEUE_URL     = local.queue_url["push"]
    URGENT_QUEUE_URL   = local.queue_url["urgent"]
    SCHEDULER_FUNCTION = local.fn_name["scheduler"]
    FETCH_FUNCTION     = local.fn_name["fetch"]
  }
  # LocalStack: every Lambda gets DATABASE_URL/REDIS_URL (as deploy.ts). aws: the secret ARN + host,
  # resolved by src/shared/secrets.ts at cold start.
  db_env = local.is_local ? { DATABASE_URL = var.local_database_url } : {
    DATABASE_SECRET_ARN = aws_db_instance.main[0].master_user_secret[0].secret_arn
    DB_HOST             = aws_db_instance.main[0].address
    DB_PORT             = tostring(aws_db_instance.main[0].port)
    DB_NAME             = aws_db_instance.main[0].db_name
  }
  api_env = merge(
    local.is_local && var.anthropic_api_key != "" ? { ANTHROPIC_API_KEY = var.anthropic_api_key } : {},
    local.is_aws ? { ANTHROPIC_SECRET_ARN = aws_secretsmanager_secret.anthropic[0].arn } : {},
    var.claude_model != "" ? { CLAUDE_MODEL = var.claude_model } : {},
    local.is_local && var.anthropic_base_url != "" ? { ANTHROPIC_BASE_URL = var.anthropic_base_url } : {},
  )
  lambda_env = {
    for k, f in local.all_functions : k => merge(
      local.common_env,
      local.is_local || f.db ? local.db_env : {},
      local.is_local || f.redis ? { REDIS_URL = local.redis_url } : {},
      k == "api" ? local.api_env : {},
    )
  }
}

resource "random_id" "bucket" {
  count       = local.is_aws && var.raw_bucket_name == null ? 1 : 0
  byte_length = 4
}
