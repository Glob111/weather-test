# aws only: VPC with public subnets (NAT) and private subnets (Lambdas, RDS, Redis).

resource "aws_vpc" "main" {
  count                = local.is_aws ? 1 : 0
  cidr_block           = var.vpc_cidr
  enable_dns_support   = true
  enable_dns_hostnames = true
  tags                 = { Name = "${var.name_prefix}-vpc" }
}

resource "aws_internet_gateway" "main" {
  count  = local.is_aws ? 1 : 0
  vpc_id = aws_vpc.main[0].id
}

resource "aws_subnet" "public" {
  count                   = local.is_aws ? length(var.availability_zones) : 0
  vpc_id                  = aws_vpc.main[0].id
  availability_zone       = var.availability_zones[count.index]
  cidr_block              = cidrsubnet(var.vpc_cidr, 8, count.index)
  map_public_ip_on_launch = false
  tags                    = { Name = "${var.name_prefix}-public-${count.index}" }
}

resource "aws_subnet" "private" {
  count             = local.is_aws ? length(var.availability_zones) : 0
  vpc_id            = aws_vpc.main[0].id
  availability_zone = var.availability_zones[count.index]
  cidr_block        = cidrsubnet(var.vpc_cidr, 8, 100 + count.index)
  tags              = { Name = "${var.name_prefix}-private-${count.index}" }
}

# one NAT gateway (cost over AZ redundancy): Lambdas reach Claude, SQS, Lambda, EventBridge, Secrets Manager
resource "aws_eip" "nat" {
  count  = local.is_aws ? 1 : 0
  domain = "vpc"
}

resource "aws_nat_gateway" "main" {
  count         = local.is_aws ? 1 : 0
  allocation_id = aws_eip.nat[0].id
  subnet_id     = aws_subnet.public[0].id
  depends_on    = [aws_internet_gateway.main]
}

resource "aws_route_table" "public" {
  count  = local.is_aws ? 1 : 0
  vpc_id = aws_vpc.main[0].id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.main[0].id
  }
}

resource "aws_route_table" "private" {
  count  = local.is_aws ? 1 : 0
  vpc_id = aws_vpc.main[0].id
  route {
    cidr_block     = "0.0.0.0/0"
    nat_gateway_id = aws_nat_gateway.main[0].id
  }
}

resource "aws_route_table_association" "public" {
  count          = local.is_aws ? length(var.availability_zones) : 0
  subnet_id      = aws_subnet.public[count.index].id
  route_table_id = aws_route_table.public[0].id
}

resource "aws_route_table_association" "private" {
  count          = local.is_aws ? length(var.availability_zones) : 0
  subnet_id      = aws_subnet.private[count.index].id
  route_table_id = aws_route_table.private[0].id
}

# free gateway endpoint: S3 traffic skips the NAT
resource "aws_vpc_endpoint" "s3" {
  count             = local.is_aws ? 1 : 0
  vpc_id            = aws_vpc.main[0].id
  service_name      = "com.amazonaws.${var.region}.s3"
  vpc_endpoint_type = "Gateway"
  route_table_ids   = [aws_route_table.private[0].id]
}

resource "aws_security_group" "lambda" {
  count       = local.is_aws ? 1 : 0
  name        = "${var.name_prefix}-lambda"
  description = "Lambdas: outbound only"
  vpc_id      = aws_vpc.main[0].id
  egress {
    description = "HTTPS to AWS APIs and Claude, plus RDS/Redis"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_security_group" "db" {
  count       = local.is_aws ? 1 : 0
  name        = "${var.name_prefix}-db"
  description = "PostgreSQL from the Lambdas"
  vpc_id      = aws_vpc.main[0].id
  ingress {
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.lambda[0].id]
  }
}

resource "aws_security_group" "redis" {
  count       = local.is_aws ? 1 : 0
  name        = "${var.name_prefix}-redis"
  description = "Redis from the Lambdas"
  vpc_id      = aws_vpc.main[0].id
  ingress {
    from_port       = 6379
    to_port         = 6379
    protocol        = "tcp"
    security_groups = [aws_security_group.lambda[0].id]
  }
}
