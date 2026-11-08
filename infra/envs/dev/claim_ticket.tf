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

resource "aws_iam_role_policy" "claim_ticket" {
  name = "claim-ticket-access"
  role = aws_iam_role.claim_ticket.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # Base table. GetItem: event, tier, membership and the student's own ticket. Query: re-read the tiers
        # for the sold-out flag. PutItem, UpdateItem, DeleteItem and ConditionCheckItem are the items inside
        # the claim transaction (new ticket, tier counters, event check) and inside the hold-release
        # transaction (delete the expired held ticket, give the slot back); UpdateItem is also the soldOut flag.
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
        # Lazy release: list the event's expired holds on the sparse GSI3 
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "${aws_dynamodb_table.main.arn}/index/GSI3"
      },
    ]
  })
}

resource "aws_lambda_function" "claim_ticket" {
  function_name    = "org-events-claim-ticket-dev"
  role             = aws_iam_role.claim_ticket.arn
  runtime          = "nodejs24.x"
  handler          = "claim-ticket.handler"
  filename         = data.archive_file.claim_ticket.output_path
  source_code_hash = data.archive_file.claim_ticket.output_base64sha256
  # 10 s (was 5): releasing up to 25 expired holds, one transaction each, can take a moment.
  timeout     = 10
  memory_size = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}
