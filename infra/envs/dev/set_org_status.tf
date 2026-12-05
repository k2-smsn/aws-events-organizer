# Step 12d: POST /orgs/{orgId}/deactivate {reason} and POST /orgs/{orgId}/reactivate, the global admin only (checked in the
# handler from the token's groups). ONE Lambda for both routes (it decides by the route key). Deactivating makes the org
# inactive (frozen for officers, see lib/org-access.ts), then recalls every upcoming published event with the existing recall
# (the RECALL# job item wakes process-recall through the stream, which refunds and sends the notes).

data "archive_file" "set_org_status" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/set-org-status.mjs"
  output_path = "${path.module}/build/set_org_status.zip"
}

resource "aws_iam_role" "set_org_status" {
  name = "org-events-set-org-status-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "set_org_status_logs" {
  role       = aws_iam_role.set_org_status.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "set_org_status" {
  name = "set-org-status-access"
  role = aws_iam_role.set_org_status.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # GetItem: the org, each event (read again before its recall) and the admin's name. UpdateItem: the org's status and
        # each recalled event. PutItem: the activity log entries and each recall's RECALL# job item (all inside transactions).
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:PutItem"]
        Resource = aws_dynamodb_table.main.arn
      },
      {
        # The org's upcoming events (ORG#id / EVENT#startsAt).
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "${aws_dynamodb_table.main.arn}/index/GSI1"
      },
    ]
  })
}

resource "aws_lambda_function" "set_org_status" {
  function_name    = "org-events-set-org-status-dev"
  role             = aws_iam_role.set_org_status.arn
  runtime          = "nodejs24.x"
  handler          = "set-org-status.handler"
  filename         = data.archive_file.set_org_status.output_path
  source_code_hash = data.archive_file.set_org_status.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}

resource "aws_apigatewayv2_integration" "set_org_status" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.set_org_status.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "deactivate_org" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "POST /orgs/{orgId}/deactivate"
  target             = "integrations/${aws_apigatewayv2_integration.set_org_status.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_apigatewayv2_route" "reactivate_org" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "POST /orgs/{orgId}/reactivate"
  target             = "integrations/${aws_apigatewayv2_integration.set_org_status.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "set_org_status" {
  statement_id  = "AllowApiGatewayInvokeSetOrgStatus"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.set_org_status.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}
