data "archive_file" "list_my_notifications" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/list-my-notifications.mjs"
  output_path = "${path.module}/build/list_my_notifications.zip"
}

resource "aws_iam_role" "list_my_notifications" {
  name = "org-events-list-my-notifications-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "list_my_notifications_logs" {
  role       = aws_iam_role.list_my_notifications.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "list_my_notifications" {
  name = "list-my-notifications-access"
  role = aws_iam_role.list_my_notifications.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # Query on the base table: the caller's own notes (USER#id partition, SK begins with NOTIF#). Nothing else is read
        # or written, and the key always comes from the caller's token.
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = aws_dynamodb_table.main.arn
      },
    ]
  })
}

resource "aws_lambda_function" "list_my_notifications" {
  function_name    = "org-events-list-my-notifications-dev"
  role             = aws_iam_role.list_my_notifications.arn
  runtime          = "nodejs24.x"
  handler          = "list-my-notifications.handler"
  filename         = data.archive_file.list_my_notifications.output_path
  source_code_hash = data.archive_file.list_my_notifications.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}

resource "aws_apigatewayv2_integration" "list_my_notifications" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.list_my_notifications.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "list_my_notifications" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "GET /me/notifications"
  target             = "integrations/${aws_apigatewayv2_integration.list_my_notifications.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "list_my_notifications" {
  statement_id  = "AllowApiGatewayInvokeListMyNotifications"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.list_my_notifications.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}
