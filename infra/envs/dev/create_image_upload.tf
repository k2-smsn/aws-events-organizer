# Step 11a: POST /orgs/{orgId}/logo/upload-url (the Director or org.settings.edit): a signed S3 POST form for ONE upload to
# incoming/<new id>, valid 5 minutes. The form is signed with THIS Lambda's role credentials, so the browser's upload is
# allowed by this role's s3:PutObject. Step 11b: the same for an event cover (events.manage), on a second route.
# The media bucket is in media.tf.

data "archive_file" "create_image_upload" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/create-image-upload.mjs"
  output_path = "${path.module}/build/create_image_upload.zip"
}

resource "aws_iam_role" "create_image_upload" {
  name = "org-events-create-image-upload-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "create_image_upload_logs" {
  role       = aws_iam_role.create_image_upload.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "create_image_upload" {
  name = "create-image-upload-access"
  role = aws_iam_role.create_image_upload.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # The permission check reads the caller's membership and role; the item read (the org, or the event) refuses a
        # form for an image that could never be saved.
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = aws_dynamodb_table.main.arn
      },
      {
        # The browser's upload, made with this role's signature: only into incoming/ (the policy pins the exact key).
        Effect   = "Allow"
        Action   = ["s3:PutObject"]
        Resource = "${aws_s3_bucket.media.arn}/incoming/*"
      },
    ]
  })
}

resource "aws_lambda_function" "create_image_upload" {
  function_name    = "org-events-create-image-upload-dev"
  role             = aws_iam_role.create_image_upload.arn
  runtime          = "nodejs24.x"
  handler          = "create-image-upload.handler"
  filename         = data.archive_file.create_image_upload.output_path
  source_code_hash = data.archive_file.create_image_upload.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME   = aws_dynamodb_table.main.name
      MEDIA_BUCKET = aws_s3_bucket.media.id
    }
  }
}

resource "aws_apigatewayv2_integration" "create_image_upload" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.create_image_upload.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "create_logo_upload" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "POST /orgs/{orgId}/logo/upload-url"
  target             = "integrations/${aws_apigatewayv2_integration.create_image_upload.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_apigatewayv2_route" "create_cover_upload" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "POST /orgs/{orgId}/events/{eventId}/cover/upload-url"
  target             = "integrations/${aws_apigatewayv2_integration.create_image_upload.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "create_image_upload" {
  statement_id  = "AllowApiGatewayInvokeCreateImageUpload"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.create_image_upload.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}
