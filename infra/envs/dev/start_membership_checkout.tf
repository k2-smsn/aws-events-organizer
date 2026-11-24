# Step 8c: POST /orgs/{orgId}/membership/checkout (signed-in, APPROVED member): asks PayMongo for the page that pays the org's
# membership fee.
# Shared locals (parameter names, mode) are in paymongo.tf.

data "archive_file" "start_membership_checkout" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/start-membership-checkout.mjs"
  output_path = "${path.module}/build/start_membership_checkout.zip"
}

resource "aws_iam_role" "start_membership_checkout" {
  name = "org-events-start-membership-checkout-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "start_membership_checkout_logs" {
  role       = aws_iam_role.start_membership_checkout.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "start_membership_checkout" {
  name = "start-membership-checkout-access"
  role = aws_iam_role.start_membership_checkout.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # Base table. GetItem: member, org, payment. PutItem + UpdateItem are the two items of the start transaction
        # (new payment, link on the member) and UpdateItem also saves the checkout page on the payment.
        Effect = "Allow"
        Action = [
          "dynamodb:GetItem",
          "dynamodb:PutItem",
          "dynamodb:UpdateItem",
        ]
        Resource = aws_dynamodb_table.main.arn
      },
      {
        # Only the PayMongo SECRET KEY (decrypted with the AWS-managed SSM key).
        Effect   = "Allow"
        Action   = ["ssm:GetParameter"]
        Resource = "${local.ssm_param_arn_prefix}${local.paymongo_secret_key_param}"
      },
    ]
  })
}

resource "aws_lambda_function" "start_membership_checkout" {
  function_name    = "org-events-start-membership-checkout-dev"
  role             = aws_iam_role.start_membership_checkout.arn
  runtime          = "nodejs24.x"
  handler          = "start-membership-checkout.handler"
  filename         = data.archive_file.start_membership_checkout.output_path
  source_code_hash = data.archive_file.start_membership_checkout.output_base64sha256
  # 15 s: one call to PayMongo (8 s limit inside the code) plus a few DynamoDB reads and writes.
  timeout     = 15
  memory_size = 256

  environment {
    variables = {
      TABLE_NAME                = aws_dynamodb_table.main.name
      PAYMONGO_SECRET_KEY_PARAM = local.paymongo_secret_key_param
      WEB_URL                   = "https://${aws_cloudfront_distribution.web.domain_name}"
    }
  }
}

resource "aws_apigatewayv2_integration" "start_membership_checkout" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.start_membership_checkout.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "start_membership_checkout" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "POST /orgs/{orgId}/membership/checkout"
  target             = "integrations/${aws_apigatewayv2_integration.start_membership_checkout.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "start_membership_checkout" {
  statement_id  = "AllowApiGatewayInvokeStartMembershipCheckout"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.start_membership_checkout.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}
