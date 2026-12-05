data "archive_file" "update_event" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/update-event.mjs"
  output_path = "${path.module}/build/update_event.zip"
}

resource "aws_iam_role" "update_event" {
  name = "org-events-update-event-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "update_event_logs" {
  role       = aws_iam_role.update_event.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# GetItem for the permission check and the event read, UpdateItem for the edit.
resource "aws_iam_role_policy" "update_event" {
  name = "update-event-access"
  role = aws_iam_role.update_event.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      # PutItem: the activity log entry (Step 12b), an extra item of the change's own transaction.
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:PutItem"]
      Resource = aws_dynamodb_table.main.arn
    }]
  })
}

resource "aws_lambda_function" "update_event" {
  function_name    = "org-events-update-event-dev"
  role             = aws_iam_role.update_event.arn
  runtime          = "nodejs24.x"
  handler          = "update-event.handler"
  filename         = data.archive_file.update_event.output_path
  source_code_hash = data.archive_file.update_event.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}