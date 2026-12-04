data "archive_file" "update_org" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/update-org.mjs"
  output_path = "${path.module}/build/update_org.zip"
}

resource "aws_iam_role" "update_org" {
  name = "org-events-update-org-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "update_org_logs" {
  role       = aws_iam_role.update_org.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# GetItem: permission check reads + org read. UpdateItem/PutItem/DeleteItem: the rename transaction.
resource "aws_iam_role_policy" "update_org" {
  name = "update-org-access"
  role = aws_iam_role.update_org.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:PutItem", "dynamodb:DeleteItem"]
      Resource = aws_dynamodb_table.main.arn
    }]
  })
}

resource "aws_lambda_function" "update_org" {
  function_name    = "org-events-update-org-dev"
  role             = aws_iam_role.update_org.arn
  runtime          = "nodejs24.x"
  handler          = "update-org.handler"
  filename         = data.archive_file.update_org.output_path
  source_code_hash = data.archive_file.update_org.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
      MEDIA_URL  = local.media_url # logoUrl in the response (media.tf)
    }
  }
} 