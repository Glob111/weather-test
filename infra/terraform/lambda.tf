# Lambdas (zips from infra/build-lambdas.ts), log groups, SQS event source mappings.

locals {
  zip = { for k in keys(local.all_functions) : k => "${var.build_dir}/${var.lambda_architecture}/${k}.zip" }
}

resource "aws_cloudwatch_log_group" "fn" {
  for_each          = local.all_functions
  name              = "/aws/lambda/${local.fn_name[each.key]}"
  retention_in_days = 14
}

resource "aws_lambda_function" "fn" {
  for_each         = local.all_functions
  function_name    = local.fn_name[each.key]
  role             = aws_iam_role.fn[each.key].arn
  runtime          = "nodejs22.x"
  handler          = "index.handler"
  architectures    = [var.lambda_architecture]
  filename         = local.zip[each.key]
  source_code_hash = filebase64sha256(local.zip[each.key])
  timeout          = each.key == "api" ? 29 : (each.key == "migrate" ? 300 : local.consumer_timeout)
  memory_size      = 512

  environment {
    variables = local.lambda_env[each.key]
  }

  # aws: every function runs in the private subnets (NAT for Claude/AWS APIs, SGs for RDS/Redis)
  dynamic "vpc_config" {
    for_each = local.is_aws ? [1] : []
    content {
      subnet_ids         = aws_subnet.private[*].id
      security_group_ids = [aws_security_group.lambda[0].id]
    }
  }

  depends_on = [aws_cloudwatch_log_group.fn, aws_iam_role_policy.fn, aws_iam_role_policy_attachment.basic]
}

resource "aws_lambda_event_source_mapping" "sqs" {
  for_each                = local.mappings
  event_source_arn        = aws_sqs_queue.main[each.value.queue].arn
  function_name           = aws_lambda_function.fn[each.value.fn].arn
  batch_size              = 10
  function_response_types = ["ReportBatchItemFailures"]
}
