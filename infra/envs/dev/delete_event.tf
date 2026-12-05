data "archive_file" "delete_event" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/delete-event.mjs"
  output_path = "${path.module}/build/delete_event.zip"
}

resource "aws_iam_role" "delete_event" {
  name = "org-events-delete-event-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "delete_event_logs" {
  role       = aws_iam_role.delete_event.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "delete_event" {
  name = "delete-event-access"
  role = aws_iam_role.delete_event.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # GetItem: permission check and event read. Query: "does any ticket item exist?". DeleteItem: the transaction.
        # PutItem: the activity log entry (Step 12b), an extra item of the change's own transaction.
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:DeleteItem", "dynamodb:PutItem"]
        Resource = aws_dynamodb_table.main.arn
      },
      {
        # Step 11b: delete the deleted draft's cover image file (only checked images, in media/).
        Effect   = "Allow"
        Action   = ["s3:DeleteObject"]
        Resource = "${aws_s3_bucket.media.arn}/media/*"
      },
    ]
  })
}

resource "aws_lambda_function" "delete_event" {
  function_name    = "org-events-delete-event-dev"
  role             = aws_iam_role.delete_event.arn
  runtime          = "nodejs24.x"
  handler          = "delete-event.handler"
  filename         = data.archive_file.delete_event.output_path
  source_code_hash = data.archive_file.delete_event.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME   = aws_dynamodb_table.main.name
      MEDIA_BUCKET = aws_s3_bucket.media.id # the cover file of a deleted draft (media.tf)
    }
  }
}