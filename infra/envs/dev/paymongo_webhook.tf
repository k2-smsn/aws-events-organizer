# Step 8a: POST /webhooks/paymongo (NO login, PayMongo calls it): signature-checked, turns a paid hold into a ticket.
# Shared locals (parameter names, mode) are in paymongo.tf.

data "archive_file" "paymongo_webhook" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/paymongo-webhook.mjs"
  output_path = "${path.module}/build/paymongo_webhook.zip"
}

resource "aws_iam_role" "paymongo_webhook" {
  name = "org-events-paymongo-webhook-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "paymongo_webhook_logs" {
  role       = aws_iam_role.paymongo_webhook.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "paymongo_webhook" {
  name = "paymongo-webhook-access"
  role = aws_iam_role.paymongo_webhook.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # Base table. GetItem: the payment, and the event's title for the student's note (and the student's name for the
        # org's ledger, 12k). UpdateItem + ConditionCheckItem: the items of the confirm transaction (payment, ticket, tier,
        # event check) and the "needs refund" flag. PutItem: the fifth item of that transaction, the student's inbox note
        # (Step 10a). 12k: the same transactions Put the org's ledger line (ORGMONEY#) and UpdateItem its TOTALS. Query:
        # re-read the tiers for the sold-out badge (UpdateItem also writes the badge).
        Effect = "Allow"
        Action = [
          "dynamodb:GetItem",
          "dynamodb:Query",
          "dynamodb:PutItem",
          "dynamodb:UpdateItem",
          "dynamodb:ConditionCheckItem",
        ]
        Resource = aws_dynamodb_table.main.arn
      },
      {
        # Query on GSI2: a refund update names the payment by PayMongo's pay_ id, found through the PAYID# lookup key.
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "${aws_dynamodb_table.main.arn}/index/GSI2"
      },
      {
        # Only the WEBHOOK SIGNING SECRET.
        Effect   = "Allow"
        Action   = ["ssm:GetParameter"]
        Resource = "${local.ssm_param_arn_prefix}${local.paymongo_webhook_secret_param}"
      },
    ]
  })
}

resource "aws_lambda_function" "paymongo_webhook" {
  function_name    = "org-events-paymongo-webhook-dev"
  role             = aws_iam_role.paymongo_webhook.arn
  runtime          = "nodejs24.x"
  handler          = "paymongo-webhook.handler"
  filename         = data.archive_file.paymongo_webhook.output_path
  source_code_hash = data.archive_file.paymongo_webhook.output_base64sha256
  timeout          = 10
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME                    = aws_dynamodb_table.main.name
      PAYMONGO_WEBHOOK_SECRET_PARAM = local.paymongo_webhook_secret_param
      PAYMONGO_MODE                 = local.paymongo_mode
    }
  }
}

resource "aws_apigatewayv2_integration" "paymongo_webhook" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.paymongo_webhook.invoke_arn
  payload_format_version = "2.0"
}

# No authorizer on purpose: PayMongo cannot log in. The Lambda refuses every call without a valid Paymongo-Signature.
resource "aws_apigatewayv2_route" "paymongo_webhook" {
  api_id    = aws_apigatewayv2_api.main.id
  route_key = "POST /webhooks/paymongo"
  target    = "integrations/${aws_apigatewayv2_integration.paymongo_webhook.id}"
}

resource "aws_lambda_permission" "paymongo_webhook" {
  statement_id  = "AllowApiGatewayInvokePaymongoWebhook"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.paymongo_webhook.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}
