terraform {
  required_version = ">= 1.9"
  required_providers {
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
    aws = {
      source = "hashicorp/aws"
      # pinned: later 6.x wait for a REST API status that LocalStack 4.14 does not return (6.60+ fail)
      version = "~> 6.50.0"
    }
  }
}

provider "aws" {
  region = var.region

  # LocalStack (and an offline `plan` for aws): fake credentials, no AWS account calls.
  access_key                  = local.fake_creds ? "test" : null
  secret_key                  = local.fake_creds ? "test" : null
  skip_credentials_validation = local.fake_creds
  skip_requesting_account_id  = local.fake_creds
  skip_metadata_api_check     = local.fake_creds
  s3_use_path_style           = local.is_local

  dynamic "endpoints" {
    for_each = local.is_local ? [var.localstack_endpoint] : []
    content {
      apigateway = endpoints.value
      events     = endpoints.value
      iam        = endpoints.value
      lambda     = endpoints.value
      logs       = endpoints.value
      s3         = endpoints.value
      sqs        = endpoints.value
      sts        = endpoints.value
    }
  }

  default_tags {
    tags = { project = "weather", target = var.target }
  }
}
