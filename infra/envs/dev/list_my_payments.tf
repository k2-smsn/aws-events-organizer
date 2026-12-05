# Step 12e: GET /me/payments: the caller's own payment history (tickets and membership fees, newest first).

data "archive_file" "list_my_payments" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/list-my-payments.mjs"
  output_path = "${path.module}/build/list_my_payments.zip"
}

resource "aws_iam_role" "list_my_payments" {
  name = "org-events-list-my-payments-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "list_my_payments_logs" {
  role       = aws_iam_role.list_my_payments.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "list_my_payments" {
  name = "list-my-payments-access"
  role = aws_iam_role.list_my_payments.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # Query on GSI3: the caller's own payment history (partition MYPAY#userId; the key always comes from the caller's token).
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "${aws_dynamodb_table.main.arn}/index/GSI3"
      },
      {
        # BatchGetItem on the base table: the titles of the page's events and the names of its orgs (META items).
        Effect   = "Allow"
        Action   = ["dynamodb:BatchGetItem"]
        Resource = aws_dynamodb_table.main.arn
      },
    ]
  })
}

resource "aws_lambda_function" "list_my_payments" {
  function_name    = "org-events-list-my-payments-dev"
  role             = aws_iam_role.list_my_payments.arn
  runtime          = "nodejs24.x"
  handler          = "list-my-payments.handler"
  filename         = data.archive_file.list_my_payments.output_path
  source_code_hash = data.archive_file.list_my_payments.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}

resource "aws_apigatewayv2_integration" "list_my_payments" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.list_my_payments.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "list_my_payments" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "GET /me/payments"
  target             = "integrations/${aws_apigatewayv2_integration.list_my_payments.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "list_my_payments" {
  statement_id  = "AllowApiGatewayInvokeListMyPayments"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.list_my_payments.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}
