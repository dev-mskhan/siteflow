terraform {
  required_providers {
    aws    = { source = "hashicorp/aws", version = "~> 6.0" }
    random = { source = "hashicorp/random", version = "~> 3.0" }
  }
}
provider "aws" { region = "ap-southeast-2" }

variable "github_repo" { type = string } # "username/repo"

data "aws_caller_identity" "me" {}
data "aws_vpc" "default" { default = true }
data "aws_subnets" "all" {
  filter {
    name   = "vpc-id"
    values = [data.aws_vpc.default.id]
  }
}
data "aws_subnet" "app" {
  vpc_id            = data.aws_vpc.default.id
  availability_zone = "ap-southeast-2a"
  default_for_az    = true
}
locals { account = data.aws_caller_identity.me.account_id }

# ---- Storage ----
resource "aws_s3_bucket" "b" {
  for_each = toset(["web", "documents", "audio", "ops"])
  bucket   = "siteflow-${each.key}-${local.account}"
}
resource "aws_iam_user" "storage" { name = "siteflow-storage" }
resource "aws_iam_access_key" "storage" { user = aws_iam_user.storage.name }
resource "aws_iam_user_policy" "storage" {
  user = aws_iam_user.storage.name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
        Resource = [for k in ["documents", "audio"] : "${aws_s3_bucket.b[k].arn}/*"] },
      { Effect = "Allow", Action = ["s3:ListBucket", "s3:GetBucketLocation"],
        Resource = [for k in ["documents", "audio"] : aws_s3_bucket.b[k].arn] }
    ]
  })
}
resource "aws_ecr_repository" "app" { name = "siteflow-server" }

# ---- Firewalls: only the app can reach DB and Redis ----
data "aws_ec2_managed_prefix_list" "cf" {
  name = "com.amazonaws.global.cloudfront.origin-facing"
}
resource "aws_security_group" "app" {
  name   = "siteflow-app"
  vpc_id = data.aws_vpc.default.id
  ingress {
    from_port       = 80
    to_port         = 80
    protocol        = "tcp"
    prefix_list_ids = [data.aws_ec2_managed_prefix_list.cf.id]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}
resource "aws_security_group" "data" {
  name   = "siteflow-data"
  vpc_id = data.aws_vpc.default.id
  dynamic "ingress" {
    for_each = [5432, 6379]
    content {
      from_port       = ingress.value
      to_port         = ingress.value
      protocol        = "tcp"
      security_groups = [aws_security_group.app.id]
    }
  }
}

# ---- Passwords made by Terraform ----
resource "random_password" "p" {
  for_each = toset(["db", "jwt", "cookie"])
  length   = 40
  special  = false
}

# ---- Database ----
resource "aws_db_instance" "db" {
  identifier                = "siteflow"
  engine                    = "postgres"
  engine_version            = "17"
  instance_class            = "db.t4g.micro"
  allocated_storage         = 20
  storage_type              = "gp3"
  storage_encrypted         = true
  db_name                   = "siteflow"
  username                  = "siteflow"
  password                  = random_password.p["db"].result
  vpc_security_group_ids    = [aws_security_group.data.id]
  publicly_accessible       = false
  backup_retention_period   = 1
  deletion_protection       = true
  final_snapshot_identifier = "siteflow-final"
}

# ---- Redis (Valkey) ----
resource "aws_elasticache_subnet_group" "r" {
  name       = "siteflow"
  subnet_ids = data.aws_subnets.all.ids
}
resource "aws_elasticache_parameter_group" "r" {
  name   = "siteflow-valkey8"
  family = "valkey8"
  parameter { # job queues must never have keys silently deleted
    name  = "maxmemory-policy"
    value = "noeviction"
  }
}
resource "aws_elasticache_replication_group" "r" {
  replication_group_id       = "siteflow"
  description                = "siteflow cache and queues"
  engine                     = "valkey"
  engine_version             = "8.0"
  node_type                  = "cache.t4g.micro"
  num_cache_clusters         = 1
  parameter_group_name       = aws_elasticache_parameter_group.r.name
  subnet_group_name          = aws_elasticache_subnet_group.r.name
  security_group_ids         = [aws_security_group.data.id]
  at_rest_encryption_enabled = true
  transit_encryption_enabled = true
}

# ---- Server ----
resource "aws_iam_role" "app" {
  name = "siteflow-ec2"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = "sts:AssumeRole",
      Principal = { Service = "ec2.amazonaws.com" } }]
  })
}
resource "aws_iam_role_policy_attachment" "a" {
  for_each   = toset(["AmazonSSMManagedInstanceCore", "AmazonEC2ContainerRegistryReadOnly"])
  role       = aws_iam_role.app.name
  policy_arn = "arn:aws:iam::aws:policy/${each.key}"
}
resource "aws_iam_role_policy" "app" {
  role = aws_iam_role.app.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
        Resource = [for k in ["documents", "audio"] : "${aws_s3_bucket.b[k].arn}/*"] },
      { Effect = "Allow", Action = "s3:GetObject", Resource = "${aws_s3_bucket.b["ops"].arn}/release/*" },
      { Effect = "Allow", Action = "s3:ListBucket",
        Resource = [for k in ["documents", "audio", "ops"] : aws_s3_bucket.b[k].arn] },
      { Effect = "Allow", Action = "ssm:GetParametersByPath",
        Resource = "arn:aws:ssm:ap-southeast-2:${local.account}:parameter/siteflow/prod*" }
    ]
  })
}
resource "aws_iam_instance_profile" "app" {
  name = "siteflow-ec2"
  role = aws_iam_role.app.name
}
data "aws_ssm_parameter" "ami" {
  name = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64"
}
resource "aws_instance" "app" {
  ami                         = data.aws_ssm_parameter.ami.value
  instance_type               = "t3.small"
  subnet_id                   = data.aws_subnet.app.id
  associate_public_ip_address = true
  vpc_security_group_ids      = [aws_security_group.app.id]
  iam_instance_profile        = aws_iam_instance_profile.app.name
  root_block_device {
    volume_size = 30
    volume_type = "gp3"
    encrypted   = true
  }
  metadata_options {
    http_tokens                 = "required"
    http_put_response_hop_limit = 2
  }
  user_data = <<-EOF
    #!/bin/bash
    dnf install -y docker
    systemctl enable --now docker
    mkdir -p /usr/local/lib/docker/cli-plugins
    curl -sSL https://github.com/docker/compose/releases/download/v2.29.7/docker-compose-linux-x86_64 \
      -o /usr/local/lib/docker/cli-plugins/docker-compose
    chmod +x /usr/local/lib/docker/cli-plugins/docker-compose
    fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
    echo '/swapfile none swap sw 0 0' >> /etc/fstab
  EOF
  lifecycle { ignore_changes = [ami] }
  tags = { Name = "siteflow" }
}

# ---- CloudFront ----
resource "aws_cloudfront_vpc_origin" "api" {
  vpc_origin_endpoint_config {
    name                   = "siteflow-api"
    arn                    = aws_instance.app.arn
    http_port              = 80
    https_port             = 443
    origin_protocol_policy = "http-only"
    origin_ssl_protocols {
      items    = ["TLSv1.2"]
      quantity = 1
    }
  }
}
resource "aws_cloudfront_origin_access_control" "web" {
  name                              = "siteflow-web"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}
data "aws_cloudfront_cache_policy" "static" { name = "Managed-CachingOptimized" }
data "aws_cloudfront_cache_policy" "none" { name = "Managed-CachingDisabled" }
data "aws_cloudfront_origin_request_policy" "all" { name = "Managed-AllViewer" }
resource "aws_cloudfront_function" "spa" {
  name    = "siteflow-spa"
  runtime = "cloudfront-js-2.0"
  code    = <<-EOF
    function handler(event) {
      var r = event.request;
      if (!r.uri.includes('.')) r.uri = '/index.html';
      return r;
    }
  EOF
}
resource "aws_cloudfront_distribution" "site" {
  enabled             = true
  default_root_object = "index.html"
  origin {
    origin_id                = "web"
    domain_name              = aws_s3_bucket.b["web"].bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.web.id
  }
  origin {
    origin_id   = "api"
    domain_name = aws_instance.app.private_dns
    vpc_origin_config { vpc_origin_id = aws_cloudfront_vpc_origin.api.id }
  }
  default_cache_behavior {
    target_origin_id       = "web"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    cache_policy_id        = data.aws_cloudfront_cache_policy.static.id
    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.spa.arn
    }
  }
  ordered_cache_behavior {
    path_pattern             = "/api/*"
    target_origin_id         = "api"
    viewer_protocol_policy   = "https-only"
    allowed_methods          = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods           = ["GET", "HEAD"]
    cache_policy_id          = data.aws_cloudfront_cache_policy.none.id
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all.id
  }
  restrictions {
    geo_restriction { restriction_type = "none" }
  }
  viewer_certificate { cloudfront_default_certificate = true }
}
resource "aws_s3_bucket_policy" "web" {
  bucket = aws_s3_bucket.b["web"].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = "s3:GetObject",
      Principal = { Service = "cloudfront.amazonaws.com" },
      Resource  = "${aws_s3_bucket.b["web"].arn}/*",
      Condition = { StringEquals = { "AWS:SourceArn" = aws_cloudfront_distribution.site.arn } } }]
  })
}
resource "aws_s3_bucket_cors_configuration" "files" {
  for_each = toset(["documents", "audio"])
  bucket   = aws_s3_bucket.b[each.key].id
  cors_rule {
    allowed_origins = ["https://${aws_cloudfront_distribution.site.domain_name}"]
    allowed_methods = ["GET", "PUT", "POST"]
    allowed_headers = ["*"]
  }
}

# ---- Settings Terraform can fill in for you ----
locals {
  url = "https://${aws_cloudfront_distribution.site.domain_name}"
  params = {
    NODE_ENV               = "production"
    PORT                   = "3000"
    HOST                   = "0.0.0.0"
    AWS_REGION             = "ap-southeast-2"
    DATABASE_URL           = "postgres://siteflow:${random_password.p["db"].result}@${aws_db_instance.db.address}:5432/siteflow?sslmode=verify-full"
    REDIS_URL              = "rediss://${aws_elasticache_replication_group.r.primary_endpoint_address}:6379"
    JWT_SECRET             = random_password.p["jwt"].result
    COOKIE_SECRET          = random_password.p["cookie"].result
    FRONTEND_URL           = local.url
    CORS_ORIGIN            = local.url
    GOOGLE_CALLBACK_URL    = "${local.url}/api/v1/auth/google/callback"
    MINIO_BUCKET_DOCUMENTS = aws_s3_bucket.b["documents"].bucket
    MINIO_ENDPOINT         = "s3.ap-southeast-2.amazonaws.com"
    MINIO_PORT             = "443"
    MINIO_USE_SSL          = "true"
    MINIO_ACCESS_KEY       = aws_iam_access_key.storage.id
    MINIO_SECRET_KEY       = aws_iam_access_key.storage.secret
    OTEL_SDK_DISABLED      = "true"
  }
}
resource "aws_ssm_parameter" "p" {
  for_each = toset(keys(local.params))
  name     = "/siteflow/prod/${each.key}"
  type     = "SecureString"
  value    = local.params[each.key]
}
output "url" { value = local.url }