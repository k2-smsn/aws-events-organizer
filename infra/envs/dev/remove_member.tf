data "archive_file" "remove_member" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/remove-member.mjs"
  output_path = "${path.module}/build/remove_member.zip"
}

resource "aws_iam_role" "remove_member" {
  name = "org-events-remove-member-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "remove_member_logs" {
  role       = aws_iam_role.remove_member.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "remove_member" {
  name = "remove-member-access"
  role = aws_iam_role.remove_member.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # GetItem: the caller's membership and role (the permission check), the member being removed, their last fee payment
        # (12e), the org name for the note. UpdateItem: the member (status removed, role taken away) and, inside the fee's
        # refund window, the fee payment (flagged for a refund). PutItem: the student's note and the activity log entry, both
        # extra items of the removal's own transaction.
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:PutItem"]
        Resource = aws_dynamodb_table.main.arn
      },
      {
        # 12e: a fee refunded by the removal is queued at once (the sweeper is the fallback if this send fails).
        Effect   = "Allow"
        Action   = ["sqs:SendMessage"]
        Resource = aws_sqs_queue.refunds.arn
      },
    ]
  })
}

resource "aws_lambda_function" "remove_member" {
  function_name    = "org-events-remove-member-dev"
  role             = aws_iam_role.remove_member.arn
  runtime          = "nodejs24.x"
  handler          = "remove-member.handler"
  filename         = data.archive_file.remove_member.output_path
  source_code_hash = data.archive_file.remove_member.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME       = aws_dynamodb_table.main.name
      REFUND_QUEUE_URL = aws_sqs_queue.refunds.url
    }
  }
}

resource "aws_apigatewayv2_integration" "remove_member" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.remove_member.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "remove_member" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "DELETE /orgs/{orgId}/members/{userId}"
  target             = "integrations/${aws_apigatewayv2_integration.remove_member.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "remove_member" {
  statement_id  = "AllowApiGatewayInvokeRemoveMember"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.remove_member.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}
