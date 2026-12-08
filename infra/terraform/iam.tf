# One role per Lambda with only what that function does (see src/lambdas/*).

locals {
  consume = ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:GetQueueAttributes", "sqs:ChangeMessageVisibility"]
  # function ARN by name (built as a string: referencing aws_lambda_function would be a cycle)
  fn_arn = { for k, n in local.fn_name : k => "arn:aws:lambda:${var.region}:*:function:${n}" }

  db_secret_arn  = local.is_aws ? [aws_db_instance.main[0].master_user_secret[0].secret_arn] : []
  api_secret_arn = local.is_aws ? [aws_secretsmanager_secret.anthropic[0].arn] : []

  statements = {
    fetch = [
      { Action = ["s3:PutObject"], Resource = ["${aws_s3_bucket.raw.arn}/raw/*"] },
    ]
    parse = [
      { Action = local.consume, Resource = [aws_sqs_queue.main["parse"].arn] },
      { Action = ["s3:GetObject"], Resource = ["${aws_s3_bucket.raw.arn}/raw/*"] },
      { Action = ["events:PutEvents"], Resource = [aws_cloudwatch_event_bus.weather.arn] },
    ]
    dispatcher = [
      { Action = ["sqs:SendMessage"], Resource = [aws_sqs_queue.main["cells"].arn] },
    ]
    advice = [
      { Action = local.consume, Resource = [aws_sqs_queue.main["cells"].arn] },
      { Action = ["lambda:InvokeFunction"], Resource = [local.fn_arn["scheduler"]] },
    ]
    scheduler = [
      { Action = ["sqs:SendMessage"], Resource = [aws_sqs_queue.main["push"].arn, aws_sqs_queue.main["urgent"].arn] },
    ]
    push = [
      { Action = local.consume, Resource = [aws_sqs_queue.main["push"].arn, aws_sqs_queue.main["urgent"].arn] },
    ]
    api = concat(
      [{ Action = ["lambda:InvokeFunction"], Resource = [local.fn_arn["fetch"]] }],
      local.is_aws ? [{ Action = ["secretsmanager:GetSecretValue"], Resource = local.api_secret_arn }] : [],
    )
    migrate = []
  }

  policies = {
    for k, f in local.all_functions : k => concat(
      local.statements[k],
      f.db && local.is_aws ? [{ Action = ["secretsmanager:GetSecretValue"], Resource = local.db_secret_arn }] : [],
    )
  }
}

resource "aws_iam_role" "fn" {
  for_each = local.all_functions
  name     = "${local.prefix}lambda-${each.key}"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

# logs; on aws also the ENI permissions a Lambda in a VPC needs
resource "aws_iam_role_policy_attachment" "basic" {
  for_each   = local.all_functions
  role       = aws_iam_role.fn[each.key].name
  policy_arn = "arn:aws:iam::aws:policy/service-role/${local.is_aws ? "AWSLambdaVPCAccessExecutionRole" : "AWSLambdaBasicExecutionRole"}"
}

resource "aws_iam_role_policy" "fn" {
  for_each = { for k, s in local.policies : k => s if length(s) > 0 }
  name     = "access"
  role     = aws_iam_role.fn[each.key].id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [for s in each.value : merge({ Effect = "Allow" }, s)]
  })
}
