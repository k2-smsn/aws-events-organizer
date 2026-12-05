data "archive_file" "replace_tier" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/replace-tier.mjs"
  output_path = "${path.module}/build/replace_tier.zip"
}

resource "aws_iam_role" "replace_tier" {
  name = "org-events-replace-tier-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "replace_tier_logs" {
  role       = aws_iam_role.replace_tier.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# GetItem: permission check and event read. UpdateItem: both items of the transaction (tier and event).
resource "aws_iam_role_policy" "replace_tier" {
  name = "replace-tier-access"
  role = aws_iam_role.replace_tier.id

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

resource "aws_lambda_function" "replace_tier" {
  function_name    = "org-events-replace-tier-dev"
  role             = aws_iam_role.replace_tier.arn
  runtime          = "nodejs24.x"
  handler          = "replace-tier.handler"
  filename         = data.archive_file.replace_tier.output_path
  source_code_hash = data.archive_file.replace_tier.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}