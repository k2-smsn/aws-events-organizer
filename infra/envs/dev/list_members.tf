data "archive_file" "list_members" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/list-members.mjs"
  output_path = "${path.module}/build/list_members.zip"
}

resource "aws_iam_role" "list_members" {
  name = "org-events-list-members-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "list_members_logs" {
  role       = aws_iam_role.list_members.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# GetItem for the permission check, Query for the member list.
resource "aws_iam_role_policy" "list_members" {
  name = "list-members-access"
  role = aws_iam_role.list_members.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem", "dynamodb:Query"]
      Resource = aws_dynamodb_table.main.arn
    }]
  })
}

resource "aws_lambda_function" "list_members" {
  function_name    = "org-events-list-members-dev"
  role             = aws_iam_role.list_members.arn
  runtime          = "nodejs24.x"
  handler          = "list-members.handler"
  filename         = data.archive_file.list_members.output_path
  source_code_hash = data.archive_file.list_members.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}