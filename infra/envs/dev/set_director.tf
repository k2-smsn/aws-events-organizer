data "archive_file" "set_director" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/set-director.mjs"
  output_path = "${path.module}/build/set_director.zip"
}

resource "aws_iam_role" "set_director" {
  name = "org-events-set-director-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "set_director_logs" {
  role       = aws_iam_role.set_director.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# Two statements: table access (the transaction needs UpdateItem; the reads need GetItem)
# and the Cognito user lookup, which is scoped to our one user pool.
resource "aws_iam_role_policy" "set_director" {
  name = "set-director-access"
  role = aws_iam_role.set_director.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # PutItem: the activity log entry (Step 12b), an extra item of the change's own transaction.
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:PutItem"]
        Resource = aws_dynamodb_table.main.arn
      },
      {
        Effect   = "Allow"
        Action   = "cognito-idp:AdminGetUser"
        Resource = aws_cognito_user_pool.main.arn
      }
    ]
  })
}

resource "aws_lambda_function" "set_director" {
  function_name    = "org-events-set-director-dev"
  role             = aws_iam_role.set_director.arn
  runtime          = "nodejs24.x"
  handler          = "set-director.handler"
  filename         = data.archive_file.set_director.output_path
  source_code_hash = data.archive_file.set_director.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME   = aws_dynamodb_table.main.name
      USER_POOL_ID = aws_cognito_user_pool.main.id
    }
  }
}