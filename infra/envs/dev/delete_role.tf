data "archive_file" "delete_role" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/delete-role.mjs"
  output_path = "${path.module}/build/delete_role.zip"
}

resource "aws_iam_role" "delete_role" {
  name = "org-events-delete-role-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "delete_role_logs" {
  role       = aws_iam_role.delete_role.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# GetItem for the permission check and role read, Query to count holders, DeleteItem for the transaction.
resource "aws_iam_role_policy" "delete_role" {
  name = "delete-role-access"
  role = aws_iam_role.delete_role.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      # PutItem: the activity log entry (Step 12b), an extra item of the change's own transaction.
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:DeleteItem", "dynamodb:PutItem"]
      Resource = aws_dynamodb_table.main.arn
    }]
  })
}

resource "aws_lambda_function" "delete_role" {
  function_name    = "org-events-delete-role-dev"
  role             = aws_iam_role.delete_role.arn
  runtime          = "nodejs24.x"
  handler          = "delete-role.handler"
  filename         = data.archive_file.delete_role.output_path
  source_code_hash = data.archive_file.delete_role.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}