data "archive_file" "claim_ticket" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/claim-ticket.mjs"
  output_path = "${path.module}/build/claim_ticket.zip"
}

resource "aws_iam_role" "claim_ticket" {
  name = "org-events-claim-ticket-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "claim_ticket_logs" {
  role       = aws_iam_role.claim_ticket.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# GetItem: event, tier and membership reads. Query: re-read the tiers for the sold-out flag.
# PutItem, UpdateItem and ConditionCheckItem: the three items of the claim transaction
# (new ticket, tier counters, event check); UpdateItem is also used for the soldOut flag.
resource "aws_iam_role_policy" "claim_ticket" {
  name = "claim-ticket-access"
  role = aws_iam_role.claim_ticket.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Action = [
        "dynamodb:GetItem",
        "dynamodb:Query",
        "dynamodb:PutItem",
        "dynamodb:UpdateItem",
        "dynamodb:ConditionCheckItem",
      ]
      Resource = aws_dynamodb_table.main.arn
    }]
  })
}

resource "aws_lambda_function" "claim_ticket" {
  function_name    = "org-events-claim-ticket-dev"
  role             = aws_iam_role.claim_ticket.arn
  runtime          = "nodejs24.x"
  handler          = "claim-ticket.handler"
  filename         = data.archive_file.claim_ticket.output_path
  source_code_hash = data.archive_file.claim_ticket.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}