data "aws_caller_identity" "current" {}

data "archive_file" "post_confirmation" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/src/handlers/post-confirmation.mjs"
  output_path = "${path.module}/build/post_confirmation.zip"
}

resource "aws_iam_role" "post_confirmation" {
  name = "org-events-post-confirmation-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "post_confirmation_logs" {
  role       = aws_iam_role.post_confirmation.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "post_confirmation" {
  name = "post-confirmation-access"
  role = aws_iam_role.post_confirmation.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = "cognito-idp:AdminAddUserToGroup"
        Resource = "arn:aws:cognito-idp:ap-southeast-2:${data.aws_caller_identity.current.account_id}:userpool/*"
      },
      {
        Effect   = "Allow"
        Action   = "dynamodb:PutItem"
        Resource = aws_dynamodb_table.main.arn
      }
    ]
  })
}

resource "aws_lambda_function" "post_confirmation" {
  function_name    = "org-events-post-confirmation-dev"
  role             = aws_iam_role.post_confirmation.arn
  runtime          = "nodejs24.x"
  handler          = "post-confirmation.handler"
  filename         = data.archive_file.post_confirmation.output_path
  source_code_hash = data.archive_file.post_confirmation.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}

resource "aws_lambda_permission" "post_confirmation_cognito" {
  statement_id  = "AllowCognitoInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.post_confirmation.function_name
  principal     = "cognito-idp.amazonaws.com"
  source_arn    = "arn:aws:cognito-idp:ap-southeast-2:${data.aws_caller_identity.current.account_id}:userpool/*"
}