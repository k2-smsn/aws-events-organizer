data "archive_file" "mark_notifications_read" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/mark-notifications-read.mjs"
  output_path = "${path.module}/build/mark_notifications_read.zip"
}

resource "aws_iam_role" "mark_notifications_read" {
  name = "org-events-mark-notifications-read-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "mark_notifications_read_logs" {
  role       = aws_iam_role.mark_notifications_read.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "mark_notifications_read" {
  name = "mark-notifications-read-access"
  role = aws_iam_role.mark_notifications_read.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # Base table. UpdateItem: set readAt on the caller's own note(s). Query: "mark all" first reads the newest notes
        # (the same USER#id / NOTIF# range the list reads).
        Effect   = "Allow"
        Action   = ["dynamodb:Query", "dynamodb:UpdateItem"]
        Resource = aws_dynamodb_table.main.arn
      },
    ]
  })
}

resource "aws_lambda_function" "mark_notifications_read" {
  function_name    = "org-events-mark-notifications-read-dev"
  role             = aws_iam_role.mark_notifications_read.arn
  runtime          = "nodejs24.x"
  handler          = "mark-notifications-read.handler"
  filename         = data.archive_file.mark_notifications_read.output_path
  source_code_hash = data.archive_file.mark_notifications_read.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}

resource "aws_apigatewayv2_integration" "mark_notifications_read" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.mark_notifications_read.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "mark_notifications_read" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "POST /me/notifications/read"
  target             = "integrations/${aws_apigatewayv2_integration.mark_notifications_read.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "mark_notifications_read" {
  statement_id  = "AllowApiGatewayInvokeMarkNotificationsRead"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.mark_notifications_read.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}
