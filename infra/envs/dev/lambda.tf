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
