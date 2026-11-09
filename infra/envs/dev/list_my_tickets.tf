data "archive_file" "list_my_tickets" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/list-my-tickets.mjs"
  output_path = "${path.module}/build/list_my_tickets.zip"
}

resource "aws_iam_role" "list_my_tickets" {
  name = "org-events-list-my-tickets-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "list_my_tickets_logs" {
  role       = aws_iam_role.list_my_tickets.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "list_my_tickets" {
  name = "list-my-tickets-access"
  role = aws_iam_role.list_my_tickets.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # GSI1 holds the caller's tickets (USER#id / TICKET#<event start>).
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "${aws_dynamodb_table.main.arn}/index/GSI1"
      },
      {
        # BatchGet of the event META items of the page (title, place, tier names) and the org META items (org names).
        Effect   = "Allow"
        Action   = ["dynamodb:BatchGetItem"]
        Resource = aws_dynamodb_table.main.arn
      },
    ]
  })
}

resource "aws_lambda_function" "list_my_tickets" {
  function_name    = "org-events-list-my-tickets-dev"
  role             = aws_iam_role.list_my_tickets.arn
  runtime          = "nodejs24.x"
  handler          = "list-my-tickets.handler"
  filename         = data.archive_file.list_my_tickets.output_path
  source_code_hash = data.archive_file.list_my_tickets.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}
