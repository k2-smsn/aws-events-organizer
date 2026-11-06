data "archive_file" "add_tier" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/add-tier.mjs"
  output_path = "${path.module}/build/add_tier.zip"
}

resource "aws_iam_role" "add_tier" {
  name = "org-events-add-tier-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "add_tier_logs" {
  role       = aws_iam_role.add_tier.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# GetItem: permission check and event read. PutItem + UpdateItem: the two items of the transaction (new tier, event update).
resource "aws_iam_role_policy" "add_tier" {
  name = "add-tier-access"
  role = aws_iam_role.add_tier.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem"]
      Resource = aws_dynamodb_table.main.arn
    }]
  })
}

resource "aws_lambda_function" "add_tier" {
  function_name    = "org-events-add-tier-dev"
  role             = aws_iam_role.add_tier.arn
  runtime          = "nodejs24.x"
  handler          = "add-tier.handler"
  filename         = data.archive_file.add_tier.output_path
  source_code_hash = data.archive_file.add_tier.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}