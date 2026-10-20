# Zip the handler file so Lambda can run it
data "archive_file" "hello" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/src/handlers/hello.mjs"
  output_path = "${path.module}/build/hello.zip"
}

# Execution role: trust policy = who can assume it
resource "aws_iam_role" "hello" {
  name = "hello-world-api-tf-role"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

# Permissions policy: AWS-managed, allows writing logs only
resource "aws_iam_role_policy_attachment" "hello_logs" {
  role       = aws_iam_role.hello.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_lambda_function" "hello" {
  function_name    = "hello-world-api-tf"
  role             = aws_iam_role.hello.arn
  runtime          = "nodejs24.x"
  handler          = "hello.handler"
  architectures    = ["x86_64"]
  filename         = data.archive_file.hello.output_path
  source_code_hash = data.archive_file.hello.output_base64sha256
}