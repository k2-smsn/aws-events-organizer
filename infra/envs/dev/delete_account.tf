# Step 12i: DELETE /me (the caller deletes their own account) and DELETE /users/{email} (the global admin deletes someone's;
# checked in the handler from the token's groups). ONE Lambda for both routes (it decides by the route key). Refused while money
# can still move, for a Director and for an admin account. Otherwise the profile becomes a tombstone ("Deleted user", no email),
# holds are released, upcoming free tickets cancelled, all tickets and memberships deleted (one member.account_deleted log entry
# per org), the rest of the user's partition deleted, and the Cognito user LAST. Payments and log entries are kept.

data "archive_file" "delete_account" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/delete-account.mjs"
  output_path = "${path.module}/build/delete_account.zip"
}

resource "aws_iam_role" "delete_account" {
  name = "org-events-delete-account-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "delete_account_logs" {
  role       = aws_iam_role.delete_account.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "delete_account" {
  name = "delete-account-access"
  role = aws_iam_role.delete_account.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # GetItem: the profile, each ticket, event, membership and fee payment (read again before deciding), the org's and the
        # admin's name. Query: the user's own partition, and the event's tiers for the sold-out badge. PutItem: the tombstone,
        # the log entries and the free cancel's note. UpdateItem: tier counters, the cancelled ticket, the sold-out badge.
        # DeleteItem: tickets, holds and memberships. ConditionCheckItem: the free cancel's event check. BatchWriteItem: the
        # deletes of the user's partition (notes, payment-limit counters).
        Effect = "Allow"
        Action = [
          "dynamodb:GetItem",
          "dynamodb:Query",
          "dynamodb:PutItem",
          "dynamodb:UpdateItem",
          "dynamodb:DeleteItem",
          "dynamodb:ConditionCheckItem",
          "dynamodb:BatchWriteItem",
        ]
        Resource = aws_dynamodb_table.main.arn
      },
      {
        # GSI1: the user's memberships and tickets (USER#id). GSI3: the user's payments whose money arrived (MYPAY#id).
        Effect = "Allow"
        Action = ["dynamodb:Query"]
        Resource = [
          "${aws_dynamodb_table.main.arn}/index/GSI1",
          "${aws_dynamodb_table.main.arn}/index/GSI3",
        ]
      },
      {
        # The admin's route finds the user by email and checks their groups; both routes delete the Cognito user last.
        Effect   = "Allow"
        Action   = ["cognito-idp:AdminGetUser", "cognito-idp:AdminListGroupsForUser", "cognito-idp:AdminDeleteUser"]
        Resource = aws_cognito_user_pool.main.arn
      },
    ]
  })
}

# timeout 15 (not 5): one account can have many tickets and memberships, each its own write, plus the Cognito call.
resource "aws_lambda_function" "delete_account" {
  function_name    = "org-events-delete-account-dev"
  role             = aws_iam_role.delete_account.arn
  runtime          = "nodejs24.x"
  handler          = "delete-account.handler"
  filename         = data.archive_file.delete_account.output_path
  source_code_hash = data.archive_file.delete_account.output_base64sha256
  timeout          = 15
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME   = aws_dynamodb_table.main.name
      USER_POOL_ID = aws_cognito_user_pool.main.id
    }
  }
}

resource "aws_apigatewayv2_integration" "delete_account" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.delete_account.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "delete_me" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "DELETE /me"
  target             = "integrations/${aws_apigatewayv2_integration.delete_account.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_apigatewayv2_route" "delete_user" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "DELETE /users/{email}"
  target             = "integrations/${aws_apigatewayv2_integration.delete_account.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "delete_account" {
  statement_id  = "AllowApiGatewayInvokeDeleteAccount"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.delete_account.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}
