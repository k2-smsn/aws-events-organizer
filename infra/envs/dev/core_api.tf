# HTTP API
# The one HTTP API in front of every function. Each function file adds its own routes through modules/lambda.

resource "aws_apigatewayv2_api" "main" {
  name          = "org-events-api-dev-tf"
  protocol_type = "HTTP"

  # No CORS setting. The web app calls the API under its own address, /api, through CloudFront (core_web.tf), and the
  # Vite dev server does the same locally, so no browser ever calls this API from another site. A browser on any other
  # site gets no permission to read the answers.
}

# STAGE
# The default stage deploys every change by itself.
resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.main.id
  name        = "$default"
  auto_deploy = true

  # The throttle is one token bucket shared by all callers. It holds 20 tokens and refills 5 a second. Each request
  # takes one token, and an empty bucket answers 429. The cost switch in ops_cost_switch.tf sets both limits to 0 to turn
  # the API off, and terraform apply puts these values back.
  default_route_settings {
    throttling_rate_limit  = var.api_throttle_rate_limit
    throttling_burst_limit = var.api_throttle_burst_limit
  }
}

# AUTHORIZER
# Checks the Cognito access token on every route that is not public.
resource "aws_apigatewayv2_authorizer" "cognito" {
  api_id           = aws_apigatewayv2_api.main.id
  name             = "cognito-jwt"
  authorizer_type  = "JWT"
  identity_sources = ["$request.header.Authorization"]

  jwt_configuration {
    issuer   = "https://${aws_cognito_user_pool.main.endpoint}"
    audience = [aws_cognito_user_pool_client.web.id]
  }
}

# ROUTE SETTINGS
# What a function file passes to modules/lambda to add its routes to this API.
locals {
  api = {
    id            = aws_apigatewayv2_api.main.id
    execution_arn = aws_apigatewayv2_api.main.execution_arn
    authorizer_id = aws_apigatewayv2_authorizer.cognito.id
  }
}
