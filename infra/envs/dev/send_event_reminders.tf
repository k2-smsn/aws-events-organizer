# Step 10d: the event reminder sweeper. Every hour it finds the published events that start within the next 24 hours (GSI2:
# EVENTS / startsAt) and gives every student with a confirmed, unused, not yet reminded ticket an "event reminder" note in their
# inbox. Each reminder is one transaction (mark the ticket reminded + write the note), so a rerun never writes a second one.
# NOT a reader of the table stream, and no queue: the note is written directly.

data "archive_file" "send_event_reminders" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/send-event-reminders.mjs"
  output_path = "${path.module}/build/send_event_reminders.zip"
}

resource "aws_iam_role" "send_event_reminders" {
  name = "org-events-send-event-reminders-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "send_event_reminders_logs" {
  role       = aws_iam_role.send_event_reminders.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "send_event_reminders" {
  name = "send-event-reminders-access"
  role = aws_iam_role.send_event_reminders.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # Query: the events that start soon, through GSI2 (a query on an index needs the index's own ARN).
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "${aws_dynamodb_table.main.arn}/index/GSI2"
      },
      {
        # Query: one event's tickets (base table). UpdateItem + PutItem: the two items of a reminder's transaction (mark the
        # ticket reminded, write the student's note); a transaction has no IAM action of its own.
        Effect   = "Allow"
        Action   = ["dynamodb:Query", "dynamodb:UpdateItem", "dynamodb:PutItem"]
        Resource = aws_dynamodb_table.main.arn
      },
    ]
  })
}

resource "aws_lambda_function" "send_event_reminders" {
  function_name    = "org-events-send-event-reminders-dev"
  role             = aws_iam_role.send_event_reminders.arn
  runtime          = "nodejs24.x"
  handler          = "send-event-reminders.handler"
  filename         = data.archive_file.send_event_reminders.output_path
  source_code_hash = data.archive_file.send_event_reminders.output_base64sha256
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
resource "aws_iam_role" "send_event_reminders_schedule" {
  name = "org-events-send-event-reminders-schedule-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "scheduler.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy" "send_event_reminders_schedule" {
  name = "invoke-send-event-reminders"
  role = aws_iam_role.send_event_reminders_schedule.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["lambda:InvokeFunction"]
      Resource = aws_lambda_function.send_event_reminders.arn
    }]
  })
}

resource "aws_scheduler_schedule" "send_event_reminders" {
  name                = "org-events-send-event-reminders-dev"
  schedule_expression = "rate(1 hour)"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = aws_lambda_function.send_event_reminders.arn
    role_arn = aws_iam_role.send_event_reminders_schedule.arn
  }

  depends_on = [aws_iam_role_policy.send_event_reminders_schedule]
}
