# S3 raw bucket -> parse-queue; SQS queues + DLQs; EventBridge bus, rule and schedules.

resource "aws_s3_bucket" "raw" {
  bucket        = local.bucket
  force_destroy = true
}

resource "aws_s3_bucket_public_access_block" "raw" {
  count                   = local.is_aws ? 1 : 0
  bucket                  = aws_s3_bucket.raw.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_sqs_queue" "dlq" {
  for_each                  = local.queues
  name                      = "${local.prefix}${each.key}-dlq"
  message_retention_seconds = 1209600
  sqs_managed_sse_enabled   = local.is_aws ? true : null
}

resource "aws_sqs_queue" "main" {
  for_each                   = local.queues
  name                       = "${local.prefix}${each.key}-queue"
  visibility_timeout_seconds = local.consumer_timeout
  sqs_managed_sse_enabled    = local.is_aws ? true : null
  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.dlq[each.key].arn
    maxReceiveCount     = 2
  })
}

# S3 may send to parse-queue (required on AWS; LocalStack ignores it)
resource "aws_sqs_queue_policy" "parse_from_s3" {
  queue_url = aws_sqs_queue.main["parse"].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "s3.amazonaws.com" }
      Action    = "sqs:SendMessage"
      Resource  = aws_sqs_queue.main["parse"].arn
      Condition = { ArnEquals = { "aws:SourceArn" = aws_s3_bucket.raw.arn } }
    }]
  })
}

resource "aws_s3_bucket_notification" "raw_to_parse" {
  bucket = aws_s3_bucket.raw.id
  queue {
    id            = "raw-to-parse"
    queue_arn     = aws_sqs_queue.main["parse"].arn
    events        = ["s3:ObjectCreated:*"]
    filter_prefix = "raw/"
  }
  depends_on = [aws_sqs_queue_policy.parse_from_s3]
}

resource "aws_cloudwatch_event_bus" "weather" {
  name = local.bus
}

locals {
  # Terraform writes each target once and does not rewrite an unchanged one, which also avoids the
  # LocalStack 4.14 duplicate-timer issue that deploy.ts works around for repeated PutTargets.
  rules = {
    forecast-ready = {
      fn       = "dispatcher"
      bus      = aws_cloudwatch_event_bus.weather.name
      pattern  = jsonencode({ source = ["weather.parse"], "detail-type" = ["ForecastReady"] })
      schedule = null
      input    = null
    }
    fetch-schedule = {
      fn = "fetch", bus = null, pattern = null, schedule = "rate(30 minutes)", input = null
    }
    scheduler-schedule = {
      fn = "scheduler", bus = null, pattern = null, schedule = "rate(5 minutes)", input = jsonencode({ type = "scheduled" })
    }
  }
}

resource "aws_cloudwatch_event_rule" "rule" {
  for_each            = local.rules
  name                = "${local.prefix}${each.key}"
  event_bus_name      = each.value.bus
  event_pattern       = each.value.pattern
  schedule_expression = each.value.schedule
  state               = "ENABLED"
}

resource "aws_cloudwatch_event_target" "rule" {
  for_each       = local.rules
  rule           = aws_cloudwatch_event_rule.rule[each.key].name
  event_bus_name = each.value.bus
  target_id      = local.fn_name[each.value.fn]
  arn            = aws_lambda_function.fn[each.value.fn].arn
  input          = each.value.input
}

resource "aws_lambda_permission" "events" {
  for_each      = local.rules
  statement_id  = "events-${each.key}"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.fn[each.value.fn].function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.rule[each.key].arn
}
