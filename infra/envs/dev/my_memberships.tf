data "archive_file" "my_memberships" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/my-memberships.mjs"
  output_path = "${path.module}/build/my_memberships.zip"
}

resource "aws_iam_role" "my_memberships" {
  name = "org-events-my-memberships-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "my_memberships_logs" {
  role       = aws_iam_role.my_memberships.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "my_memberships" {
  name = "my-memberships-access"
  role = aws_iam_role.my_memberships.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # List the caller's memberships through GSI1.
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "${aws_dynamodb_table.main.arn}/index/GSI1"
      },
      {
        # Read each org's META item and each custom role item from the base table.
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = aws_dynamodb_table.main.arn
      }
    ]
  })
}

resource "aws_lambda_function" "my_memberships" {
  function_name    = "org-events-my-memberships-dev"
  role             = aws_iam_role.my_memberships.arn
  runtime          = "nodejs24.x"
  handler          = "my-memberships.handler"
  filename         = data.archive_file.my_memberships.output_path
  source_code_hash = data.archive_file.my_memberships.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}