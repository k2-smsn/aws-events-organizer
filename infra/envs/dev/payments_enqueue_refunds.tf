# REFUND SWEEPER
# Every 2 minutes it puts the payments waiting for a refund on the refund queue. It is the safety net behind every way a
# payment gets flagged, such as a student's cancel, a recall, or a late or wrong amount payment, so a refund is never
# lost because one message could not be sent. It is not a reader of the table stream, which already has its two readers.

module "enqueue_refunds" {
  source  = "../../modules/lambda"
  handler = "enqueue-refunds"
  timeout = 30

  environment = {
    TABLE_NAME       = aws_dynamodb_table.main.name
    REFUND_QUEUE_URL = aws_sqs_queue.refunds.url
  }

  policy_statements = [
    {
      # Query reads the waiting payments through GSI1. A query on an index needs the index's own ARN.
      Effect   = "Allow"
      Action   = ["dynamodb:Query"]
      Resource = "${aws_dynamodb_table.main.arn}/index/GSI1"
    },
    {
      # UpdateItem stamps queuedAt on a payment before it is queued.
      Effect   = "Allow"
      Action   = ["dynamodb:UpdateItem"]
      Resource = aws_dynamodb_table.main.arn
    },
    {
      Effect   = "Allow"
      Action   = ["sqs:SendMessage"]
      Resource = aws_sqs_queue.refunds.arn
    },
  ]
}

# SCHEDULE
# EventBridge Scheduler calls the function with this role. The free tier is 14 million calls a month and this uses about 21,600.
resource "aws_iam_role" "enqueue_refunds_schedule" {
  name = "org-events-enqueue-refunds-schedule-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "scheduler.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy" "enqueue_refunds_schedule" {
  name = "invoke-enqueue-refunds"
  role = aws_iam_role.enqueue_refunds_schedule.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["lambda:InvokeFunction"]
      Resource = module.enqueue_refunds.function_arn
    }]
  })
}

resource "aws_scheduler_schedule" "enqueue_refunds" {
  name                = "org-events-enqueue-refunds-dev"
  schedule_expression = "rate(2 minutes)"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = module.enqueue_refunds.function_arn
    role_arn = aws_iam_role.enqueue_refunds_schedule.arn
  }

  depends_on = [aws_iam_role_policy.enqueue_refunds_schedule]
}
