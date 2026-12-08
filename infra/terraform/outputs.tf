output "api_url" {
  description = "Base URL; the app routes live under /api"
  value       = local.is_local ? "${var.localstack_endpoint}/restapis/${aws_api_gateway_rest_api.api.id}/${local.stage}/_user_request_" : aws_api_gateway_stage.api.invoke_url
}

output "functions" {
  value = { for k, f in aws_lambda_function.fn : k => f.function_name }
}

output "migrate_function" {
  value = local.is_aws ? aws_lambda_function.fn["migrate"].function_name : null
}

output "raw_bucket" {
  value = aws_s3_bucket.raw.id
}

output "queue_urls" {
  value = { for k, q in aws_sqs_queue.main : k => q.url }
}

output "db_endpoint" {
  value = local.is_aws ? aws_db_instance.main[0].endpoint : null
}

output "db_secret_arn" {
  value = local.is_aws ? aws_db_instance.main[0].master_user_secret[0].secret_arn : null
}

output "redis_endpoint" {
  value = local.is_aws ? aws_elasticache_replication_group.redis[0].primary_endpoint_address : null
}

output "anthropic_secret_arn" {
  description = "Put the key: aws secretsmanager put-secret-value --secret-id <arn> --secret-string <key>"
  value       = local.is_aws ? aws_secretsmanager_secret.anthropic[0].arn : null
}

output "region" {
  value = var.region
}
