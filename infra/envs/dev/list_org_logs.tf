# Step 12b: GET /orgs/{orgId}/logs, the org activity log (who did what), newest first. Needs logs.view in the org; the global
# admin may read any org log (oversight). Read only: the entries are written by the other handlers, inside their own
# transactions, and no route edits or deletes them.
data "archive_file" "list_org_logs" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/list-org-logs.mjs"
  output_path = "${path.module}/build/list_org_logs.zip"
}

resource "aws_iam_role" "list_org_logs" {
  name = "org-events-list-org-logs-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "list_org_logs_logs" {
  role       = aws_iam_role.list_org_logs.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "list_org_logs" {
  name = "list-org-logs-access"
  role = aws_iam_role.list_org_logs.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      # GetItem: the caller membership and role (the permission check). Query: one page of the org log partition
      # (ORGLOG#orgId). Nothing else: this Lambda cannot write.
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem", "dynamodb:Query"]
      Resource = aws_dynamodb_table.main.arn
    }]
  })
}

resource "aws_lambda_function" "list_org_logs" {
  function_name    = "org-events-list-org-logs-dev"
  role             = aws_iam_role.list_org_logs.arn
  runtime          = "nodejs24.x"
  handler          = "list-org-logs.handler"
  filename         = data.archive_file.list_org_logs.output_path
  source_code_hash = data.archive_file.list_org_logs.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}

resource "aws_apigatewayv2_integration" "list_org_logs" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.list_org_logs.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "list_org_logs" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "GET /orgs/{orgId}/logs"
  target             = "integrations/${aws_apigatewayv2_integration.list_org_logs.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "list_org_logs" {
  statement_id  = "AllowApiGatewayInvokeListOrgLogs"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.list_org_logs.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}
