data "archive_file" "create_event" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/create-event.mjs"
  output_path = "${path.module}/build/create_event.zip"
}

resource "aws_iam_role" "create_event" {
  name = "org-events-create-event-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "create_event_logs" {
  role       = aws_iam_role.create_event.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# GetItem for the permission check, PutItem for the event and tier items written by the transaction.
resource "aws_iam_role_policy" "create_event" {
  name = "create-event-access"
  role = aws_iam_role.create_event.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem", "dynamodb:PutItem"]
      Resource = aws_dynamodb_table.main.arn
    }]
  })
}

resource "aws_lambda_function" "create_event" {
  function_name    = "org-events-create-event-dev"
  role             = aws_iam_role.create_event.arn
  runtime          = "nodejs24.x"
  handler          = "create-event.handler"
  filename         = data.archive_file.create_event.output_path
  source_code_hash = data.archive_file.create_event.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}