data "archive_file" "cancel_ticket" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/cancel-ticket.mjs"
  output_path = "${path.module}/build/cancel_ticket.zip"
}

resource "aws_iam_role" "cancel_ticket" {
  name = "org-events-cancel-ticket-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "cancel_ticket_logs" {
  role       = aws_iam_role.cancel_ticket.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "cancel_ticket" {
  name = "cancel-ticket-access"
  role = aws_iam_role.cancel_ticket.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # GetItem: the caller's ticket and the event. Query: re-read the tiers for the sold-out flag.
        # UpdateItem, DeleteItem and ConditionCheckItem are the items inside the two transactions (cancel a free ticket:
        # ticket + tier updates + event check + note; release a hold: ticket delete + tier update); UpdateItem is also the flag.
        # PutItem: the student's "ticket cancelled" note, an item of the cancel and refund-request transactions (Step 10b).
        Effect = "Allow"
        Action = [
          "dynamodb:GetItem",
          "dynamodb:Query",
          "dynamodb:PutItem",
          "dynamodb:UpdateItem",
          "dynamodb:DeleteItem",
          "dynamodb:ConditionCheckItem",
        ]
        Resource = aws_dynamodb_table.main.arn
      },
      {
        # A student's refund request is queued at once (the sweeper is the fallback if this send fails).
        Effect   = "Allow"
        Action   = ["sqs:SendMessage"]
        Resource = aws_sqs_queue.refunds.arn
      },
    ]
  })
}

resource "aws_lambda_function" "cancel_ticket" {
  function_name    = "org-events-cancel-ticket-dev"
  role             = aws_iam_role.cancel_ticket.arn
  runtime          = "nodejs24.x"
  handler          = "cancel-ticket.handler"
  filename         = data.archive_file.cancel_ticket.output_path
  source_code_hash = data.archive_file.cancel_ticket.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME       = aws_dynamodb_table.main.name
      REFUND_QUEUE_URL = aws_sqs_queue.refunds.url
    }
  }
}
