# Step 12a: the "membership ended" sweeper. Every hour it finds the orgs whose membership term has ended (sparse GSI3:
# TERMENDS / term end, set by update-org with the date) and gives everyone who was a member at the end (every approved member
# of a free term, the payers of a paid one) a "membership ended" note in their inbox. Each note is one transaction (mark the member told + check the org still runs that ended term + write the
# note), so a rerun never writes a second one; then the org leaves the index. NOT a reader of the table stream, and no queue.

data "archive_file" "notify_expired_memberships" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/notify-expired-memberships.mjs"
  output_path = "${path.module}/build/notify_expired_memberships.zip"
}

resource "aws_iam_role" "notify_expired_memberships" {
  name = "org-events-notify-expired-memberships-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "notify_expired_memberships_logs" {
  role       = aws_iam_role.notify_expired_memberships.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "notify_expired_memberships" {
  name = "notify-expired-memberships-access"
  role = aws_iam_role.notify_expired_memberships.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # Query: the orgs whose term has ended, through GSI3 (a query on an index needs the index's own ARN).
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "${aws_dynamodb_table.main.arn}/index/GSI3"
      },
      {
        # Query: one org's members (base table). UpdateItem + ConditionCheckItem + PutItem: the three items of a note's
        # transaction (mark the member, check the org, write the note); a transaction has no IAM action of its own. UpdateItem
        # also takes the org off the index when its notes are done.
        Effect   = "Allow"
        Action   = ["dynamodb:Query", "dynamodb:UpdateItem", "dynamodb:ConditionCheckItem", "dynamodb:PutItem"]
        Resource = aws_dynamodb_table.main.arn
      },
    ]
  })
}

resource "aws_lambda_function" "notify_expired_memberships" {
  function_name    = "org-events-notify-expired-memberships-dev"
  role             = aws_iam_role.notify_expired_memberships.arn
  runtime          = "nodejs24.x"
  handler          = "notify-expired-memberships.handler"
  filename         = data.archive_file.notify_expired_memberships.output_path
  source_code_hash = data.archive_file.notify_expired_memberships.output_base64sha256
  timeout          = 60
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}

# EventBridge Scheduler (its free tier is 14 million invocations a month; this uses about 720). The schedule calls the function
# with THIS role.
resource "aws_iam_role" "notify_expired_memberships_schedule" {
  name = "org-events-notify-expired-memberships-schedule-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "scheduler.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy" "notify_expired_memberships_schedule" {
  name = "invoke-notify-expired-memberships"
  role = aws_iam_role.notify_expired_memberships_schedule.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["lambda:InvokeFunction"]
      Resource = aws_lambda_function.notify_expired_memberships.arn
    }]
  })
}

resource "aws_scheduler_schedule" "notify_expired_memberships" {
  name                = "org-events-notify-expired-memberships-dev"
  schedule_expression = "rate(1 hour)"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = aws_lambda_function.notify_expired_memberships.arn
    role_arn = aws_iam_role.notify_expired_memberships_schedule.arn
  }

  depends_on = [aws_iam_role_policy.notify_expired_memberships_schedule]
}
