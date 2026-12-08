variable "target" {
  description = "localstack (compose stack on localhost:4566) or aws (real account)"
  type        = string
  default     = "localstack"
  validation {
    condition     = contains(["localstack", "aws"], var.target)
    error_message = "target must be localstack or aws"
  }
}

variable "region" {
  type    = string
  default = "us-east-1"
}

variable "offline_plan" {
  description = "aws target only: fake credentials so `terraform plan` works without an AWS account (never apply with it)"
  type        = bool
  default     = false
}

variable "localstack_endpoint" {
  type    = string
  default = "http://localhost:4566"
}

variable "lambda_architecture" {
  description = "Must match the zips in build/lambda/<arch> (Prisma engine). LocalStack: host arch; aws: arm64 recommended"
  type        = string
  default     = "arm64"
  validation {
    condition     = contains(["arm64", "x86_64"], var.lambda_architecture)
    error_message = "lambda_architecture must be arm64 or x86_64"
  }
}

variable "build_dir" {
  description = "Directory with build/lambda (relative to this module)"
  type        = string
  default     = "../../build/lambda"
}

variable "stage_name" {
  description = "API Gateway stage; null = local for localstack (as the e2e expects), prod for aws"
  type        = string
  default     = null
}

# ---- LocalStack target: plain values, like infra/deploy.ts ----
variable "local_database_url" {
  type    = string
  default = "postgresql://weather:weather@postgres:5432/weather"
}

variable "local_redis_url" {
  type    = string
  default = "redis://redis:6379"
}

variable "anthropic_api_key" {
  description = "localstack: passed as ANTHROPIC_API_KEY to api. aws: if set, stored as the Secrets Manager value (it then lands in the state; prefer setting the secret out of band)"
  type        = string
  default     = ""
  sensitive   = true
}

variable "claude_model" {
  type    = string
  default = ""
}

variable "anthropic_base_url" {
  description = "Only for the local Claude spy (npm run spy)"
  type        = string
  default     = ""
}

# ---- aws target ----
variable "name_prefix" {
  type    = string
  default = "weather"
}

variable "raw_bucket_name" {
  description = "aws: globally unique bucket name (localstack always uses weather-raw)"
  type        = string
  default     = null
}

variable "availability_zones" {
  description = "Two AZs (no data source, so plan works offline)"
  type        = list(string)
  default     = ["us-east-1a", "us-east-1b"]
}

variable "vpc_cidr" {
  type    = string
  default = "10.40.0.0/16"
}

variable "db_engine_version" {
  description = "RDS PostgreSQL major version; RDS ships the postgis extension for it (CREATE EXTENSION in the migration)"
  type        = string
  default     = "17"
}

variable "db_instance_class" {
  type    = string
  default = "db.t4g.micro"
}

variable "redis_node_type" {
  type    = string
  default = "cache.t4g.micro"
}

variable "deletion_protection" {
  type    = bool
  default = false
}
