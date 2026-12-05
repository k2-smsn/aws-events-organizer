# Step 11a: POST /orgs/{orgId}/logo {uploadId} (the Director or org.settings.edit): checks the uploaded file (real format
# and pixel size), copies it to media/<id>, deletes incoming/<id>, saves logoKey with a conditional write, then deletes the
# previous logo. Step 11b: POST /orgs/{orgId}/events/{eventId}/cover does the same for an event cover (events.manage,
# coverKey on the event; not for a recalled event). The media bucket is in media.tf.

data "archive_file" "finish_image_upload" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/finish-image-upload.mjs"
  output_path = "${path.module}/build/finish_image_upload.zip"
}

resource "aws_iam_role" "finish_image_upload" {
  name = "org-events-finish-image-upload-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "finish_image_upload_logs" {
  role       = aws_iam_role.finish_image_upload.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "finish_image_upload" {
  name = "finish-image-upload-access"
  role = aws_iam_role.finish_image_upload.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # The permission check, the item read (its current logoKey or coverKey) and the conditional image key write.
        # PutItem: the activity log entry (Step 12b), an extra item of the change's own transaction.
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:PutItem"]
        Resource = aws_dynamodb_table.main.arn
      },
      {
        # Read the upload (also the source of the copy) and delete it afterwards, or when the file is refused.
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:DeleteObject"]
        Resource = "${aws_s3_bucket.media.arn}/incoming/*"
      },
      {
        # Write the checked copy; delete the previous image, or the new copy when the conditional write loses.
        Effect   = "Allow"
        Action   = ["s3:PutObject", "s3:DeleteObject"]
        Resource = "${aws_s3_bucket.media.arn}/media/*"
      },
      {
        # Lets S3 answer "NoSuchKey" for a missing upload (without it, a missing object looks like "AccessDenied").
        Effect   = "Allow"
        Action   = ["s3:ListBucket"]
        Resource = aws_s3_bucket.media.arn
      },
    ]
  })
}

# timeout 10 (not 5): it reads up to 2 MiB from S3 and makes three more S3 calls and two DynamoDB calls.
resource "aws_lambda_function" "finish_image_upload" {
  function_name    = "org-events-finish-image-upload-dev"
  role             = aws_iam_role.finish_image_upload.arn
  runtime          = "nodejs24.x"
  handler          = "finish-image-upload.handler"
  filename         = data.archive_file.finish_image_upload.output_path
  source_code_hash = data.archive_file.finish_image_upload.output_base64sha256
  timeout          = 10
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME   = aws_dynamodb_table.main.name
      MEDIA_BUCKET = aws_s3_bucket.media.id
      MEDIA_URL    = local.media_url
    }
  }
}

resource "aws_apigatewayv2_integration" "finish_image_upload" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.finish_image_upload.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "finish_logo_upload" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "POST /orgs/{orgId}/logo"
  target             = "integrations/${aws_apigatewayv2_integration.finish_image_upload.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_apigatewayv2_route" "finish_cover_upload" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "POST /orgs/{orgId}/events/{eventId}/cover"
  target             = "integrations/${aws_apigatewayv2_integration.finish_image_upload.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "finish_image_upload" {
  statement_id  = "AllowApiGatewayInvokeFinishImageUpload"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.finish_image_upload.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}
