# DEMO RESET
# One function with two schedules. At 00:00 and 12:00 Philippine time it resets the demo. The demo accounts are made
# whole, every other Cognito user is deleted, the table and the media files are wiped, and the seed data is written.
# Every 15 minutes it guards the demo accounts. It sets the shared password again, and a missing or changed account
# starts a full reset. scripts/reset-demo.ps1 runs a reset by hand. A lock item keeps two runs from overlapping, and
# the guard runs at minutes 5, 20, 35 and 50 so it never meets the scheduled reset. The shared password is an SSM
# SecureString made by a local script, never by Terraform.

module "demo_reset" {
  source  = "../../modules/lambda"
  handler = "demo-reset"
  timeout = 120

  environment = {
    TABLE_NAME          = aws_dynamodb_table.main.name
    USER_POOL_ID        = aws_cognito_user_pool.main.id
    MEDIA_BUCKET        = aws_s3_bucket.media.bucket
    DEMO_PASSWORD_PARAM = local.demo_password_param
  }

  policy_statements = [
    {
      # PutItem and DeleteItem take and give back the lock. GetItem lets the guard read each demo profile. Scan and
      # BatchWriteItem do the wipe and write the seed, 25 items at a time.
      Effect   = "Allow"
      Action   = ["dynamodb:PutItem", "dynamodb:DeleteItem", "dynamodb:GetItem", "dynamodb:Scan", "dynamodb:BatchWriteItem"]
      Resource = aws_dynamodb_table.main.arn
    },
    {
      # Find, create and repair the demo accounts, and list and delete every other user.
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
      # The media wipe lists the bucket by prefix, then deletes what is under media/ and incoming/.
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
      # The shared demo password, this one parameter only.
      Effect   = "Allow"
      Action   = ["ssm:GetParameter"]
      Resource = "${local.ssm_param_arn_prefix}${local.demo_password_param}"
    },
  ]
}

locals {
  demo_password_param = "/org-events/dev/demo-password"
}

# SCHEDULES
# EventBridge Scheduler calls the function with this role. The free tier is 14 million calls a month and these two
# schedules use about 2,940.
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
      Resource = module.demo_reset.function_arn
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
    arn      = module.demo_reset.function_arn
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
    arn      = module.demo_reset.function_arn
    role_arn = aws_iam_role.demo_reset_schedule.arn
    input    = jsonencode({ mode = "guard" })
  }

  depends_on = [aws_iam_role_policy.demo_reset_schedule]
}
