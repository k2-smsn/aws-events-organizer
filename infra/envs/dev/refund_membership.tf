# Step 8c: POST /orgs/{orgId}/members/{userId}/refund (an officer with members.review): refunds a member's LAST membership
# fee in full. The refund itself is done by the refund worker (process_refund.tf).

data "archive_file" "refund_membership" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/refund-membership.mjs"
  output_path = "${path.module}/build/refund_membership.zip"
}

resource "aws_iam_role" "refund_membership" {
  name = "org-events-refund-membership-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "refund_membership_logs" {
  role       = aws_iam_role.refund_membership.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "refund_membership" {
  name = "refund-membership-access"
  role = aws_iam_role.refund_membership.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # GetItem: the caller's own membership and role (the permission check) and the member being refunded. UpdateItem: the
        # two items of the refund request (the fee payment is flagged, the member notes the request).
        Effect = "Allow"
        Action = [
          "dynamodb:GetItem",
          "dynamodb:UpdateItem",
          "dynamodb:PutItem", # the activity log entry (Step 12b), in the same transaction
        ]
        Resource = aws_dynamodb_table.main.arn
      },
      {
        # The refund is queued at once (the sweeper is the fallback if this send fails).
        Effect   = "Allow"
        Action   = ["sqs:SendMessage"]
        Resource = aws_sqs_queue.refunds.arn
      },
    ]
  })
}

resource "aws_lambda_function" "refund_membership" {
  function_name    = "org-events-refund-membership-dev"
  role             = aws_iam_role.refund_membership.arn
  runtime          = "nodejs24.x"
  handler          = "refund-membership.handler"
  filename         = data.archive_file.refund_membership.output_path
  source_code_hash = data.archive_file.refund_membership.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME       = aws_dynamodb_table.main.name
      REFUND_QUEUE_URL = aws_sqs_queue.refunds.url
    }
  }
}

resource "aws_apigatewayv2_integration" "refund_membership" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.refund_membership.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "refund_membership" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "POST /orgs/{orgId}/members/{userId}/refund"
  target             = "integrations/${aws_apigatewayv2_integration.refund_membership.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "refund_membership" {
  statement_id  = "AllowApiGatewayInvokeRefundMembership"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.refund_membership.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}
