data "archive_file" "set_visibility" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/set-visibility.mjs"
  output_path = "${path.module}/build/set_visibility.zip"
}

resource "aws_iam_role" "set_visibility" {
  name = "org-events-set-visibility-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "set_visibility_logs" {
  role       = aws_iam_role.set_visibility.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# GetItem: permission check and event read. UpdateItem: the event item and every tier item of the transaction.
resource "aws_iam_role_policy" "set_visibility" {
  name = "set-visibility-access"
  role = aws_iam_role.set_visibility.id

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

resource "aws_lambda_function" "set_visibility" {
  function_name    = "org-events-set-visibility-dev"
  role             = aws_iam_role.set_visibility.arn
  runtime          = "nodejs24.x"
  handler          = "set-visibility.handler"
  filename         = data.archive_file.set_visibility.output_path
  source_code_hash = data.archive_file.set_visibility.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}