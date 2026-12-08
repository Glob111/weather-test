# aws only: RDS PostgreSQL (PostGIS via the migration's CREATE EXTENSION), ElastiCache Redis (TLS),
# Secrets Manager (RDS-managed master password; Claude API key).

resource "aws_db_subnet_group" "main" {
  count      = local.is_aws ? 1 : 0
  name       = "${var.name_prefix}-db"
  subnet_ids = aws_subnet.private[*].id
}

resource "aws_db_instance" "main" {
  count                       = local.is_aws ? 1 : 0
  identifier                  = "${var.name_prefix}-db"
  engine                      = "postgres"
  engine_version              = var.db_engine_version
  instance_class              = var.db_instance_class
  allocated_storage           = 20
  storage_type                = "gp3"
  storage_encrypted           = true
  db_name                     = "weather"
  username                    = "weather"
  manage_master_user_password = true # password lives in Secrets Manager, never in the state
  db_subnet_group_name        = aws_db_subnet_group.main[0].name
  vpc_security_group_ids      = [aws_security_group.db[0].id]
  publicly_accessible         = false
  backup_retention_period     = 7
  deletion_protection         = var.deletion_protection
  skip_final_snapshot         = !var.deletion_protection
  final_snapshot_identifier   = var.deletion_protection ? "${var.name_prefix}-db-final" : null
  apply_immediately           = true
}

resource "aws_elasticache_subnet_group" "main" {
  count      = local.is_aws ? 1 : 0
  name       = "${var.name_prefix}-redis"
  subnet_ids = aws_subnet.private[*].id
}

resource "aws_elasticache_replication_group" "redis" {
  count                      = local.is_aws ? 1 : 0
  replication_group_id       = "${var.name_prefix}-redis"
  description                = "advice cache"
  engine                     = "redis"
  engine_version             = "7.1"
  node_type                  = var.redis_node_type
  num_cache_clusters         = 1
  port                       = 6379
  subnet_group_name          = aws_elasticache_subnet_group.main[0].name
  security_group_ids         = [aws_security_group.redis[0].id]
  at_rest_encryption_enabled = true
  transit_encryption_enabled = true # REDIS_URL is rediss:// (ioredis enables TLS from the scheme)
  apply_immediately          = true
}

resource "aws_secretsmanager_secret" "anthropic" {
  count                   = local.is_aws ? 1 : 0
  name                    = "${var.name_prefix}/anthropic-api-key"
  description             = "Claude API key for the api Lambda (plain string). Empty/unset = rule-based answers."
  recovery_window_in_days = 0
}

resource "aws_secretsmanager_secret_version" "anthropic" {
  count         = local.is_aws && var.anthropic_api_key != "" ? 1 : 0
  secret_id     = aws_secretsmanager_secret.anthropic[0].id
  secret_string = var.anthropic_api_key
}
