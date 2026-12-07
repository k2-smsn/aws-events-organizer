# EVENT REMINDERS
# Every hour it finds the published events that start within the next 24 hours through GSI2, and gives every student
# with a confirmed, unused ticket not yet reminded an event reminder note. Each reminder is one transaction that marks
# the ticket reminded and writes the note, so a rerun never writes a second one. It is not a reader of the table stream
# and uses no queue.

module "send_event_reminders" {
  source  = "../../modules/lambda"
  handler = "send-event-reminders"
  timeout = 60

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
  }

  policy_statements = [
    {
      # Query reads the events that start soon through GSI2. A query on an index needs the index's own ARN.
      Effect   = "Allow"
      Action   = ["dynamodb:Query"]
      Resource = "${aws_dynamodb_table.main.arn}/index/GSI2"
    },
    {
      # Query reads one event's tickets. UpdateItem and PutItem are the two items of a reminder's transaction, marking the
      # ticket reminded and writing the student's note.
      Effect   = "Allow"
      Action   = ["dynamodb:Query", "dynamodb:UpdateItem", "dynamodb:PutItem"]
      Resource = aws_dynamodb_table.main.arn
    },
  ]
}

# SCHEDULE
# EventBridge Scheduler calls the function with this role. The free tier is 14 million calls a month and this uses about 720.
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
      Resource = module.send_event_reminders.function_arn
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
    arn      = module.send_event_reminders.function_arn
    role_arn = aws_iam_role.send_event_reminders_schedule.arn
  }

  depends_on = [aws_iam_role_policy.send_event_reminders_schedule]
}
