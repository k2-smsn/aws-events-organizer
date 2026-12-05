# Step 12a: POST /orgs/{orgId}/membership/renew (any approved member, for themselves): rejoins the org's new FREE term. Nobody is
# carried into a new term; in a term with a fee, paying does the same (start_membership_checkout.tf).

data "archive_file" "renew_membership" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/renew-membership.mjs"
  output_path = "${path.module}/build/renew_membership.zip"
}

resource "aws_iam_role" "renew_membership" {
  name = "org-events-renew-membership-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "renew_membership_logs" {
  role       = aws_iam_role.renew_membership.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "renew_membership" {
  name = "renew-membership-access"
  role = aws_iam_role.renew_membership.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # GetItem: the caller's membership and the org (its fee and term). UpdateItem + ConditionCheckItem: the two items of the
        # renew transaction (the member joins the term, the org is checked); a transaction has no IAM action of its own.
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:ConditionCheckItem"]
        Resource = aws_dynamodb_table.main.arn
      },
    ]
  })
}

resource "aws_lambda_function" "renew_membership" {
  function_name    = "org-events-renew-membership-dev"
  role             = aws_iam_role.renew_membership.arn
  runtime          = "nodejs24.x"
  handler          = "renew-membership.handler"
  filename         = data.archive_file.renew_membership.output_path
  source_code_hash = data.archive_file.renew_membership.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}

resource "aws_apigatewayv2_integration" "renew_membership" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.renew_membership.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "renew_membership" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "POST /orgs/{orgId}/membership/renew"
  target             = "integrations/${aws_apigatewayv2_integration.renew_membership.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "renew_membership" {
  statement_id  = "AllowApiGatewayInvokeRenewMembership"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.renew_membership.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}
