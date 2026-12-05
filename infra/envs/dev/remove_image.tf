# Step 11a: DELETE /orgs/{orgId}/logo (the Director or org.settings.edit): removes logoKey with a conditional write, then
# deletes the file. Step 11b: DELETE /orgs/{orgId}/events/{eventId}/cover does the same for an event cover
# (events.manage; allowed on a recalled event too). The media bucket is in media.tf.

data "archive_file" "remove_image" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/remove-image.mjs"
  output_path = "${path.module}/build/remove_image.zip"
}

resource "aws_iam_role" "remove_image" {
  name = "org-events-remove-image-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "remove_image_logs" {
  role       = aws_iam_role.remove_image.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "remove_image" {
  name = "remove-image-access"
  role = aws_iam_role.remove_image.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # The permission check, the item read (its current logoKey or coverKey) and the conditional REMOVE.
        # PutItem: the activity log entry (Step 12b), an extra item of the change's own transaction.
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:PutItem"]
        Resource = aws_dynamodb_table.main.arn
      },
      {
        # Delete the removed image's file (only checked images, in media/).
        Effect   = "Allow"
        Action   = ["s3:DeleteObject"]
        Resource = "${aws_s3_bucket.media.arn}/media/*"
      },
    ]
  })
}

resource "aws_lambda_function" "remove_image" {
  function_name    = "org-events-remove-image-dev"
  role             = aws_iam_role.remove_image.arn
  runtime          = "nodejs24.x"
  handler          = "remove-image.handler"
  filename         = data.archive_file.remove_image.output_path
  source_code_hash = data.archive_file.remove_image.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME   = aws_dynamodb_table.main.name
      MEDIA_BUCKET = aws_s3_bucket.media.id
    }
  }
}

resource "aws_apigatewayv2_integration" "remove_image" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.remove_image.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "remove_logo" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "DELETE /orgs/{orgId}/logo"
  target             = "integrations/${aws_apigatewayv2_integration.remove_image.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_apigatewayv2_route" "remove_cover" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "DELETE /orgs/{orgId}/events/{eventId}/cover"
  target             = "integrations/${aws_apigatewayv2_integration.remove_image.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "remove_image" {
  statement_id  = "AllowApiGatewayInvokeRemoveImage"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.remove_image.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}
