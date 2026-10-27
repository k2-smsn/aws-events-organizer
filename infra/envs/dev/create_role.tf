data "archive_file" "create_role" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/create-role.mjs"
  output_path = "${path.module}/build/create_role.zip"
}

resource "aws_iam_role" "create_role" {
  name = "org-events-create-role-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "create_role_logs" {
  role       = aws_iam_role.create_role.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# GetItem for the permission check, PutItem for the two items written by the transaction.
resource "aws_iam_role_policy" "create_role" {
  name = "create-role-access"
  role = aws_iam_role.create_role.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem", "dynamodb:PutItem"]
      Resource = aws_dynamodb_table.main.arn
    }]
  })
}

resource "aws_lambda_function" "create_role" {
  function_name    = "org-events-create-role-dev"
  role             = aws_iam_role.create_role.arn
  runtime          = "nodejs24.x"
  handler          = "create-role.handler"
  filename         = data.archive_file.create_role.output_path
  source_code_hash = data.archive_file.create_role.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}