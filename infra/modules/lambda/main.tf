# One Lambda function of the API with everything it needs. Every handler file in services/api/src/handlers is
# bundled by esbuild into services/api/dist and deployed through one call of this module.

locals {
  function_name = coalesce(var.function_name, "org-events-${var.handler}-dev")
  has_routes    = length(var.routes) > 0
}

# CODE
# The zip is made from the bundle. Terraform runs from infra/envs/dev, so path.root is that folder.

data "archive_file" "this" {
  type        = "zip"
  source_file = "${path.root}/../../../services/api/dist/${var.handler}.mjs"
  output_path = "${path.root}/build/${replace(var.handler, "-", "_")}.zip"
}

# LOGS
# The function's log group is made here so it exists before the first run, with a retention of 14 days. Without it
# Lambda would create the group itself on the first run and keep the logs forever.

resource "aws_cloudwatch_log_group" "this" {
  name              = "/aws/lambda/${local.function_name}"
  retention_in_days = 14
}

# PERMISSIONS
# The role every run of the function uses. The managed policy lets it write logs. The inline policy holds exactly
# the table, queue, bucket and secret actions the handler needs.

resource "aws_iam_role" "this" {
  name = coalesce(var.role_name, local.function_name)

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "logs" {
  role       = aws_iam_role.this.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "this" {
  count = var.policy_statements == null ? 0 : 1
  name  = "${var.handler}-access"
  role  = aws_iam_role.this.id

  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = var.policy_statements
  })
}

# FUNCTION

resource "aws_lambda_function" "this" {
  function_name    = local.function_name
  role             = aws_iam_role.this.arn
  runtime          = "nodejs24.x"
  handler          = "${var.handler}.handler"
  filename         = data.archive_file.this.output_path
  source_code_hash = data.archive_file.this.output_base64sha256
  timeout          = var.timeout
  memory_size      = var.memory_size

  dynamic "environment" {
    for_each = var.environment == null ? [] : [var.environment]
    content {
      variables = environment.value
    }
  }

  depends_on = [aws_cloudwatch_log_group.this]
}

# API ROUTES
# One integration connects the API to the function, each route sends one method and path to it, and the permission
# lets API Gateway call the function. Routes check the caller's Cognito access token unless they are public.

resource "aws_apigatewayv2_integration" "this" {
  count                  = local.has_routes ? 1 : 0
  api_id                 = var.api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.this.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "this" {
  for_each           = var.routes
  api_id             = var.api.id
  route_key          = each.value.route_key
  target             = "integrations/${aws_apigatewayv2_integration.this[0].id}"
  authorization_type = each.value.public ? null : "JWT"
  authorizer_id      = each.value.public ? null : var.api.authorizer_id
}

resource "aws_lambda_permission" "api" {
  count         = local.has_routes ? 1 : 0
  statement_id  = "AllowApiGatewayInvoke${join("", [for word in split("-", var.handler) : title(word)])}"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.this.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${var.api.execution_arn}/*/*"
}
