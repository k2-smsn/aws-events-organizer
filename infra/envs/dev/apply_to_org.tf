data "archive_file" "apply_to_org" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/apply-to-org.mjs"
  output_path = "${path.module}/build/apply_to_org.zip"
}

resource "aws_iam_role" "apply_to_org" {
  name = "org-events-apply-to-org-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "apply_to_org_logs" {
  role       = aws_iam_role.apply_to_org.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "apply_to_org" {
  name = "apply-to-org-access"
  role = aws_iam_role.apply_to_org.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      # GetItem: the org, the caller's profile and their current membership (an application after a rejection or a removal
      # replaces it and keeps its fee link, Step 12c). PutItem: the pending application.
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem", "dynamodb:PutItem"]
      Resource = aws_dynamodb_table.main.arn
    }]
  })
}

resource "aws_lambda_function" "apply_to_org" {
  function_name    = "org-events-apply-to-org-dev"
  role             = aws_iam_role.apply_to_org.arn
  runtime          = "nodejs24.x"
  handler          = "apply-to-org.handler"
  filename         = data.archive_file.apply_to_org.output_path
  source_code_hash = data.archive_file.apply_to_org.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}