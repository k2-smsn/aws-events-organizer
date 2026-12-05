data "archive_file" "delete_tier" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/delete-tier.mjs"
  output_path = "${path.module}/build/delete_tier.zip"
}

resource "aws_iam_role" "delete_tier" {
  name = "org-events-delete-tier-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "delete_tier_logs" {
  role       = aws_iam_role.delete_tier.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# GetItem: permission check and event read. DeleteItem + UpdateItem: the two items of the transaction (tier delete, event update).
resource "aws_iam_role_policy" "delete_tier" {
  name = "delete-tier-access"
  role = aws_iam_role.delete_tier.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      # PutItem: the activity log entry (Step 12b), an extra item of the change's own transaction.
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem", "dynamodb:DeleteItem", "dynamodb:UpdateItem", "dynamodb:PutItem"]
      Resource = aws_dynamodb_table.main.arn
    }]
  })
}

resource "aws_lambda_function" "delete_tier" {
  function_name    = "org-events-delete-tier-dev"
  role             = aws_iam_role.delete_tier.arn
  runtime          = "nodejs24.x"
  handler          = "delete-tier.handler"
  filename         = data.archive_file.delete_tier.output_path
  source_code_hash = data.archive_file.delete_tier.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}