# Step 9b: POST /events/{eventId}/check-in (an officer with events.checkin or events.manage): scan a ticket's QR code and
# check the ticket in (one transaction: the ticket, the tier's checkedIn counter and a check that the event is still published).
# Shared locals (the key's parameter name) are in qr.tf.

data "archive_file" "check_in" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/check-in.mjs"
  output_path = "${path.module}/build/check_in.zip"
}

resource "aws_iam_role" "check_in" {
  name = "org-events-check-in-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "check_in_logs" {
  role       = aws_iam_role.check_in.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "check_in" {
  name = "check-in-access"
  role = aws_iam_role.check_in.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # Base table reads: the event, the ticket, and (for the permission check) the scanner's membership and role.
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = aws_dynamodb_table.main.arn
      },
      {
        # The check-in transaction writes the ticket (checkedInAt, checkedInBy) and the tier (checkedIn counter).
        # A transaction has no IAM action of its own: each item is allowed by the action it uses.
        Effect   = "Allow"
        Action   = ["dynamodb:UpdateItem"]
        Resource = aws_dynamodb_table.main.arn
      },
      {
        # ... and checks the event item without writing it (ConditionCheck: the event is still published).
        Effect   = "Allow"
        Action   = ["dynamodb:ConditionCheckItem"]
        Resource = aws_dynamodb_table.main.arn
      },
      {
        # Only the QR SIGNING KEY (decrypted with the AWS-managed SSM key): needed to check a scanned code's signature.
        Effect   = "Allow"
        Action   = ["ssm:GetParameter"]
        Resource = "${local.ssm_param_arn_prefix}${local.qr_signing_key_param}"
      },
    ]
  })
}

resource "aws_lambda_function" "check_in" {
  function_name    = "org-events-check-in-dev"
  role             = aws_iam_role.check_in.arn
  runtime          = "nodejs24.x"
  handler          = "check-in.handler"
  filename         = data.archive_file.check_in.output_path
  source_code_hash = data.archive_file.check_in.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME   = aws_dynamodb_table.main.name
      QR_KEY_PARAM = local.qr_signing_key_param
    }
  }
}

resource "aws_apigatewayv2_integration" "check_in" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.check_in.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "check_in" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "POST /events/{eventId}/check-in"
  target             = "integrations/${aws_apigatewayv2_integration.check_in.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "check_in" {
  statement_id  = "AllowApiGatewayInvokeCheckIn"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.check_in.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}
