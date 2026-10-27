data "archive_file" "list_roles" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/list-roles.mjs"
  output_path = "${path.module}/build/list_roles.zip"
}

resource "aws_iam_role" "list_roles" {
  name = "org-events-list-roles-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "list_roles_logs" {
  role       = aws_iam_role.list_roles.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# GetItem for the permission check, Query for the role list.
resource "aws_iam_role_policy" "list_roles" {
  name = "list-roles-access"
  role = aws_iam_role.list_roles.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem", "dynamodb:Query"]
      Resource = aws_dynamodb_table.main.arn
    }]
  })
}

resource "aws_lambda_function" "list_roles" {
  function_name    = "org-events-list-roles-dev"
  role             = aws_iam_role.list_roles.arn
  runtime          = "nodejs24.x"
  handler          = "list-roles.handler"
  filename         = data.archive_file.list_roles.output_path
  source_code_hash = data.archive_file.list_roles.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}