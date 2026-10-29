data "archive_file" "me" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/me.mjs"
  output_path = "${path.module}/build/me.zip"
}

resource "aws_iam_role" "me" {
  name = "org-events-me-dev-role"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "me_logs" {
  role       = aws_iam_role.me.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_lambda_function" "me" {
  function_name    = "org-events-me-dev"
  role             = aws_iam_role.me.arn
  runtime          = "nodejs24.x"
  handler          = "me.handler"
  filename         = data.archive_file.me.output_path
  source_code_hash = data.archive_file.me.output_base64sha256
}

data "archive_file" "pre_signup" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/pre-signup.mjs"
  output_path = "${path.module}/build/pre-signup.zip"
}

resource "aws_iam_role" "pre_signup" {
  name = "org-events-pre-signup-dev-role"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "pre_signup_logs" {
  role       = aws_iam_role.pre_signup.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_lambda_function" "pre_signup" {
  function_name    = "org-events-pre-signup-dev"
  role             = aws_iam_role.pre_signup.arn
  runtime          = "nodejs24.x"
  handler          = "pre-signup.handler"
  filename         = data.archive_file.pre_signup.output_path
  source_code_hash = data.archive_file.pre_signup.output_base64sha256
}

resource "aws_lambda_permission" "cognito_pre_signup" {
  statement_id  = "AllowCognitoInvokePreSignup"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.pre_signup.function_name
  principal     = "cognito-idp.amazonaws.com"
  source_arn    = aws_cognito_user_pool.main.arn
}