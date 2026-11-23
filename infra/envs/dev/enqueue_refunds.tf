# Step 8b: the refund sweeper. Every 2 minutes it puts the payments that are waiting for a refund (the sparse GSI1 partition
# PAYMENTS#needs_refund) on the refund queue. It is the safety net behind every way a payment gets flagged (a student's
# cancel, a recall, a late or wrong-amount payment): a refund is never lost because one message could not be sent.
# NOT a third reader of the table stream (the stream already has its two safe readers).

data "archive_file" "enqueue_refunds" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/enqueue-refunds.mjs"
  output_path = "${path.module}/build/enqueue_refunds.zip"
}

resource "aws_iam_role" "enqueue_refunds" {
  name = "org-events-enqueue-refunds-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "enqueue_refunds_logs" {
  role       = aws_iam_role.enqueue_refunds.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "enqueue_refunds" {
  name = "enqueue-refunds-access"
  role = aws_iam_role.enqueue_refunds.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # Query: the waiting payments, through GSI1 (a query on an index needs the index's own ARN).
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "${aws_dynamodb_table.main.arn}/index/GSI1"
      },
      {
        # UpdateItem: stamps queuedAt on a payment before it is queued.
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
  })
}

resource "aws_lambda_function" "enqueue_refunds" {
  function_name    = "org-events-enqueue-refunds-dev"
  role             = aws_iam_role.enqueue_refunds.arn
  runtime          = "nodejs24.x"
  handler          = "enqueue-refunds.handler"
  filename         = data.archive_file.enqueue_refunds.output_path
  source_code_hash = data.archive_file.enqueue_refunds.output_base64sha256
  timeout          = 30
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME       = aws_dynamodb_table.main.name
      REFUND_QUEUE_URL = aws_sqs_queue.refunds.url
    }
  }
}

# EventBridge Scheduler (its free tier is 14 million invocations a month; this uses about 21,600). The schedule calls the
# function with THIS role.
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
      Resource = aws_lambda_function.enqueue_refunds.arn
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
    arn      = aws_lambda_function.enqueue_refunds.arn
    role_arn = aws_iam_role.enqueue_refunds_schedule.arn
  }

  depends_on = [aws_iam_role_policy.enqueue_refunds_schedule]
}
