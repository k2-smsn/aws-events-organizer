data "archive_file" "update_role" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/update-role.mjs"
  output_path = "${path.module}/build/update_role.zip"
}

resource "aws_iam_role" "update_role" {
  name = "org-events-update-role-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "update_role_logs" {
  role       = aws_iam_role.update_role.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# GetItem for the permission check and role read; UpdateItem, PutItem and DeleteItem
# for the three kinds of operation the transaction can contain.
resource "aws_iam_role_policy" "update_role" {
  name = "update-role-access"
  role = aws_iam_role.update_role.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:PutItem", "dynamodb:DeleteItem"]
      Resource = aws_dynamodb_table.main.arn
    }]
  })
}

resource "aws_lambda_function" "update_role" {
  function_name    = "org-events-update-role-dev"
  role             = aws_iam_role.update_role.arn
  runtime          = "nodejs24.x"
  handler          = "update-role.handler"
  filename         = data.archive_file.update_role.output_path
  source_code_hash = data.archive_file.update_role.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}