# Step 9a: GET /events/{eventId}/tickets/qr (signed-in student): the signed QR code of their own confirmed ticket.
# Shared locals (the key's parameter name) are in qr.tf.

data "archive_file" "get_ticket_qr" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/get-ticket-qr.mjs"
  output_path = "${path.module}/build/get_ticket_qr.zip"
}

resource "aws_iam_role" "get_ticket_qr" {
  name = "org-events-get-ticket-qr-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "get_ticket_qr_logs" {
  role       = aws_iam_role.get_ticket_qr.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "get_ticket_qr" {
  name = "get-ticket-qr-access"
  role = aws_iam_role.get_ticket_qr.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # Base table, read only: the caller's ticket and the event (two GetItem calls).
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = aws_dynamodb_table.main.arn
      },
      {
        # Only the QR SIGNING KEY (decrypted with the AWS-managed SSM key).
        Effect   = "Allow"
        Action   = ["ssm:GetParameter"]
        Resource = "${local.ssm_param_arn_prefix}${local.qr_signing_key_param}"
      },
    ]
  })
}

resource "aws_lambda_function" "get_ticket_qr" {
  function_name    = "org-events-get-ticket-qr-dev"
  role             = aws_iam_role.get_ticket_qr.arn
  runtime          = "nodejs24.x"
  handler          = "get-ticket-qr.handler"
  filename         = data.archive_file.get_ticket_qr.output_path
  source_code_hash = data.archive_file.get_ticket_qr.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME   = aws_dynamodb_table.main.name
      QR_KEY_PARAM = local.qr_signing_key_param
    }
  }
}

resource "aws_apigatewayv2_integration" "get_ticket_qr" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.get_ticket_qr.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "get_ticket_qr" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "GET /events/{eventId}/tickets/qr"
  target             = "integrations/${aws_apigatewayv2_integration.get_ticket_qr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "get_ticket_qr" {
  statement_id  = "AllowApiGatewayInvokeGetTicketQr"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.get_ticket_qr.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}
