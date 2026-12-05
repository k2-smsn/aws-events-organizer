data "archive_file" "create_org" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/create-org.mjs"
  output_path = "${path.module}/build/create_org.zip"
}

resource "aws_iam_role" "create_org" {
  name = "org-events-create-org-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "create_org_logs" {
  role       = aws_iam_role.create_org.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "create_org" {
  name = "create-org-access"
  role = aws_iam_role.create_org.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      # PutItem: the org, its name guard and the first activity log entry (one transaction). GetItem: the admin
      # name for that entry (Step 12b, best effort).
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem", "dynamodb:PutItem"]
      Resource = aws_dynamodb_table.main.arn
    }]
  })
}

resource "aws_lambda_function" "create_org" {
  function_name    = "org-events-create-org-dev"
  role             = aws_iam_role.create_org.arn
  runtime          = "nodejs24.x"
  handler          = "create-org.handler"
  filename         = data.archive_file.create_org.output_path
  source_code_hash = data.archive_file.create_org.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}