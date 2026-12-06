# Step 8b: the refund worker. One message = one payment, refunded in full through PayMongo (see lib/refund-run.ts).
# Triggered by the refund queue (no API route).

data "archive_file" "process_refund" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/process-refund.mjs"
  output_path = "${path.module}/build/process_refund.zip"
}

resource "aws_iam_role" "process_refund" {
  name = "org-events-process-refund-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "process_refund_logs" {
  role       = aws_iam_role.process_refund.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "process_refund" {
  name = "process-refund-access"
  role = aws_iam_role.process_refund.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # The event source mapping reads the queue with THIS role.
        Effect = "Allow"
        Action = [
          "sqs:ReceiveMessage",
          "sqs:DeleteMessage",
          "sqs:GetQueueAttributes",
        ]
        Resource = aws_sqs_queue.refunds.arn
      },
      {
        # Base table. GetItem: the payment, and the event's title (or for a fee the org's name, 12e) for the student's note. UpdateItem + ConditionCheckItem:
        # claim and record the refund (the finalize transaction updates the payment, the ticket and the tier). PutItem: the
        # fourth item of that transaction, the student's "refund sent" note (Step 10b). 12k: GetItem the student's name; the
        # same transaction Puts the org's ledger line (ORGMONEY#) and UpdateItems its TOTALS. Query: re-read the tiers for
        # the sold-out badge.
        Effect = "Allow"
        Action = [
          "dynamodb:GetItem",
          "dynamodb:Query",
          "dynamodb:PutItem",
          "dynamodb:UpdateItem",
          "dynamodb:ConditionCheckItem",
        ]
        Resource = aws_dynamodb_table.main.arn
      },
      {
        # Only the PayMongo SECRET KEY (decrypted with the AWS-managed SSM key).
        Effect   = "Allow"
        Action   = ["ssm:GetParameter"]
        Resource = "${local.ssm_param_arn_prefix}${local.paymongo_secret_key_param}"
      },
    ]
  })
}

resource "aws_lambda_function" "process_refund" {
  function_name    = "org-events-process-refund-dev"
  role             = aws_iam_role.process_refund.arn
  runtime          = "nodejs24.x"
  handler          = "process-refund.handler"
  filename         = data.archive_file.process_refund.output_path
  source_code_hash = data.archive_file.process_refund.output_base64sha256
  # 15 s: usually two quick calls to PayMongo (list the payment's refunds, then create one; 8 s limit each inside the code) plus
  # a few DynamoDB calls. A try that times out stays claimed and the sweeper retries it (12h). The queue's visibility timeout is 6x this.
  timeout     = 15
  memory_size = 256

  environment {
    variables = {
      TABLE_NAME                = aws_dynamodb_table.main.name
      PAYMONGO_SECRET_KEY_PARAM = local.paymongo_secret_key_param
    }
  }
}

resource "aws_lambda_event_source_mapping" "process_refund" {
  event_source_arn = aws_sqs_queue.refunds.arn
  function_name    = aws_lambda_function.process_refund.arn
  # One payment at a time, at most 2 running together: refunds are rare and PayMongo's API should not be hammered.
  batch_size              = 1
  function_response_types = ["ReportBatchItemFailures"]

  scaling_config {
    maximum_concurrency = 2
  }

  depends_on = [aws_iam_role_policy.process_refund]
}
