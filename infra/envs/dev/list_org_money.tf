# Step 12k: GET /orgs/{orgId}/money, the org's money ledger: totals (in, out, net) and the lines (each sale or fee that came
# in, each refund that went out, with the cause), newest first. Officers only (the Director or any role with a permission); the
# global admin gets no shortcut. Read only: the lines are written by the payment webhook and the refund worker, inside the
# transactions that move the money.
data "archive_file" "list_org_money" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/list-org-money.mjs"
  output_path = "${path.module}/build/list_org_money.zip"
}

resource "aws_iam_role" "list_org_money" {
  name = "org-events-list-org-money-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "list_org_money_logs" {
  role       = aws_iam_role.list_org_money.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "list_org_money" {
  name = "list-org-money-access"
  role = aws_iam_role.list_org_money.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      # GetItem: the caller membership and role (the permission check) and the org's ledger TOTALS. Query: one page of the
      # ledger lines (ORGMONEY#orgId, LINE#). Nothing else: this Lambda cannot write.
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem", "dynamodb:Query"]
      Resource = aws_dynamodb_table.main.arn
    }]
  })
}

resource "aws_lambda_function" "list_org_money" {
  function_name    = "org-events-list-org-money-dev"
  role             = aws_iam_role.list_org_money.arn
  runtime          = "nodejs24.x"
  handler          = "list-org-money.handler"
  filename         = data.archive_file.list_org_money.output_path
  source_code_hash = data.archive_file.list_org_money.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}

resource "aws_apigatewayv2_integration" "list_org_money" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.list_org_money.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "list_org_money" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "GET /orgs/{orgId}/money"
  target             = "integrations/${aws_apigatewayv2_integration.list_org_money.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "list_org_money" {
  statement_id  = "AllowApiGatewayInvokeListOrgMoney"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.list_org_money.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}
