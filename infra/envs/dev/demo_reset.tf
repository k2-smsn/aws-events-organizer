# Step 12j: the demo reset. One Lambda, two schedules: at 00:00 and 12:00 Philippine time it RESETS the demo (the demo accounts
# are made whole, every other Cognito user is deleted, the table and the media files are wiped, the seed is written); every 15
# minutes it GUARDS the demo accounts (puts the shared password back; a missing or changed account triggers a full reset).
# scripts/reset-demo.ps1 runs a reset by hand. No route. A lock item keeps two runs from overlapping; the guard runs at minutes
# 5, 20, 35 and 50, so it never meets the scheduled reset. The shared password is an SSM SecureString created by a local
# script (C:\webDev\set-demo-password.ps1), never by Terraform.

locals {
  demo_password_param = "/org-events/dev/demo-password"
}

data "archive_file" "demo_reset" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/demo-reset.mjs"
  output_path = "${path.module}/build/demo_reset.zip"
}

resource "aws_iam_role" "demo_reset" {
  name = "org-events-demo-reset-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "demo_reset_logs" {
  role       = aws_iam_role.demo_reset.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "demo_reset" {
  name = "demo-reset-access"
  role = aws_iam_role.demo_reset.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # PutItem + DeleteItem: take and give back the lock. GetItem: the guard reads each demo account's profile. Scan +
        # BatchWriteItem: the wipe (every key, deleted 25 at a time) and the seed (written 25 at a time).
        Effect   = "Allow"
        Action   = ["dynamodb:PutItem", "dynamodb:DeleteItem", "dynamodb:GetItem", "dynamodb:Scan", "dynamodb:BatchWriteItem"]
        Resource = aws_dynamodb_table.main.arn
      },
      {
        # The demo accounts: find, create, set the shared password, add to their groups; list and delete every other user.
        Effect = "Allow"
        Action = [
          "cognito-idp:AdminGetUser",
          "cognito-idp:AdminCreateUser",
          "cognito-idp:AdminSetUserPassword",
          "cognito-idp:AdminAddUserToGroup",
          "cognito-idp:ListUsers",
          "cognito-idp:AdminDeleteUser",
        ]
        Resource = aws_cognito_user_pool.main.arn
      },
      {
        # The media wipe: list the bucket (by prefix), then delete what is under media/ and incoming/.
        Effect   = "Allow"
        Action   = ["s3:ListBucket"]
        Resource = aws_s3_bucket.media.arn
      },
      {
        Effect   = "Allow"
        Action   = ["s3:DeleteObject"]
        Resource = ["${aws_s3_bucket.media.arn}/media/*", "${aws_s3_bucket.media.arn}/incoming/*"]
      },
      {
        # The shared demo password (this one parameter only).
        Effect   = "Allow"
        Action   = ["ssm:GetParameter"]
        Resource = "${local.ssm_param_arn_prefix}${local.demo_password_param}"
      },
    ]
  })
}

resource "aws_lambda_function" "demo_reset" {
  function_name    = "org-events-demo-reset-dev"
  role             = aws_iam_role.demo_reset.arn
  runtime          = "nodejs24.x"
  handler          = "demo-reset.handler"
  filename         = data.archive_file.demo_reset.output_path
  source_code_hash = data.archive_file.demo_reset.output_base64sha256
  timeout          = 120
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME          = aws_dynamodb_table.main.name
      USER_POOL_ID        = aws_cognito_user_pool.main.id
      MEDIA_BUCKET        = aws_s3_bucket.media.bucket
      DEMO_PASSWORD_PARAM = local.demo_password_param
    }
  }
}

# EventBridge Scheduler (free tier 14 million invocations a month; these two use about 2,940). Both schedules call the function
# with THIS role.
resource "aws_iam_role" "demo_reset_schedule" {
  name = "org-events-demo-reset-schedule-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "scheduler.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy" "demo_reset_schedule" {
  name = "invoke-demo-reset"
  role = aws_iam_role.demo_reset_schedule.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["lambda:InvokeFunction"]
      Resource = aws_lambda_function.demo_reset.arn
    }]
  })
}

resource "aws_scheduler_schedule" "demo_reset" {
  name                         = "org-events-demo-reset-dev"
  schedule_expression          = "cron(0 0,12 * * ? *)"
  schedule_expression_timezone = "Asia/Manila"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = aws_lambda_function.demo_reset.arn
    role_arn = aws_iam_role.demo_reset_schedule.arn
    input    = jsonencode({ mode = "reset" })
  }

  depends_on = [aws_iam_role_policy.demo_reset_schedule]
}

resource "aws_scheduler_schedule" "demo_guard" {
  name                = "org-events-demo-guard-dev"
  schedule_expression = "cron(5/15 * * * ? *)"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = aws_lambda_function.demo_reset.arn
    role_arn = aws_iam_role.demo_reset_schedule.arn
    input    = jsonencode({ mode = "guard" })
  }

  depends_on = [aws_iam_role_policy.demo_reset_schedule]
}
