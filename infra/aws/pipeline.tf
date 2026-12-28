resource "aws_codestarconnections_connection" "gh" {
  name          = "siteflow-github"
  provider_type = "GitHub"
}
resource "aws_iam_role" "ci" {
  for_each = { build = "codebuild", pipe = "codepipeline" }
  name     = "siteflow-${each.key}"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = "sts:AssumeRole",
      Principal = { Service = "${each.value}.amazonaws.com" } }]
  })
}
resource "aws_iam_role_policy" "build" {
  role = aws_iam_role.ci["build"].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"], Resource = "*" },
      { Effect = "Allow", Action = "ecr:GetAuthorizationToken", Resource = "*" },
      { Effect = "Allow", Action = ["ecr:BatchCheckLayerAvailability", "ecr:InitiateLayerUpload",
        "ecr:UploadLayerPart", "ecr:CompleteLayerUpload", "ecr:PutImage", "ecr:BatchGetImage",
        "ecr:GetDownloadUrlForLayer"], Resource = aws_ecr_repository.app.arn },
      { Effect = "Allow", Action = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:ListBucket"],
        Resource = flatten([for k in ["web", "ops"] : [aws_s3_bucket.b[k].arn, "${aws_s3_bucket.b[k].arn}/*"]]) },
      { Effect = "Allow", Action = "cloudfront:CreateInvalidation", Resource = aws_cloudfront_distribution.site.arn },
      { Effect = "Allow", Action = "ssm:SendCommand",
        Resource = [aws_instance.app.arn, "arn:aws:ssm:ap-southeast-2::document/AWS-RunShellScript"] },
      { Effect = "Allow", Action = "ssm:GetCommandInvocation", Resource = "*" }
    ]
  })
}
resource "aws_iam_role_policy" "pipe" {
  role = aws_iam_role.ci["pipe"].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["codestar-connections:UseConnection", "codeconnections:UseConnection"],
        Resource = aws_codestarconnections_connection.gh.arn },
      { Effect = "Allow", Action = ["s3:GetObject", "s3:PutObject", "s3:GetBucketVersioning"],
        Resource = [aws_s3_bucket.b["ops"].arn, "${aws_s3_bucket.b["ops"].arn}/*"] },
      { Effect = "Allow", Action = ["codebuild:StartBuild", "codebuild:BatchGetBuilds"],
        Resource = aws_codebuild_project.app.arn }
    ]
  })
}
resource "aws_codebuild_project" "app" {
  name         = "siteflow"
  service_role = aws_iam_role.ci["build"].arn
  artifacts { type = "CODEPIPELINE" }
  source {
    type      = "CODEPIPELINE"
    buildspec = "deploy/buildspec.yml"
  }
  environment {
    compute_type    = "BUILD_GENERAL1_SMALL"
    image           = "aws/codebuild/standard:7.0"
    type            = "LINUX_CONTAINER"
    privileged_mode = true # needed to run docker build

    dynamic "environment_variable" {
      for_each = {
        ECR         = aws_ecr_repository.app.repository_url
        WEB_BUCKET  = aws_s3_bucket.b["web"].bucket
        OPS_BUCKET  = aws_s3_bucket.b["ops"].bucket
        CDN_ID      = aws_cloudfront_distribution.site.id
        INSTANCE_ID = aws_instance.app.id
      }
      content {
        name  = environment_variable.key
        value = environment_variable.value
      }
    }
  }
}
resource "aws_codepipeline" "app" {
  name           = "siteflow"
  role_arn       = aws_iam_role.ci["pipe"].arn
  pipeline_type  = "V2"
  execution_mode = "QUEUED"

  artifact_store {
    location = aws_s3_bucket.b["ops"].bucket
    type     = "S3"
  }

  trigger {
    provider_type = "CodeStarSourceConnection"
    git_configuration {
      source_action_name = "GitHub"
      push {
        branches { includes = ["main"] }
      }
    }
  }

  stage {
    name = "Source"
    action {
      name             = "GitHub"
      category         = "Source"
      owner            = "AWS"
      provider         = "CodeStarSourceConnection"
      version          = "1"
      output_artifacts = ["src"]
      configuration = {
        ConnectionArn    = aws_codestarconnections_connection.gh.arn
        FullRepositoryId = var.github_repo
        BranchName       = "main"
        DetectChanges    = "true"
      }
    }
  }

  stage {
    name = "Deploy"
    action {
      name            = "BuildAndDeploy"
      category        = "Build"
      owner           = "AWS"
      provider        = "CodeBuild"
      version         = "1"
      input_artifacts = ["src"]
      configuration   = { ProjectName = aws_codebuild_project.app.name }
    }
  }
}