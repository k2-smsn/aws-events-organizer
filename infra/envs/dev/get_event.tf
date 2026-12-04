data "archive_file" "get_event" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/get-event.mjs"
  output_path = "${path.module}/build/get_event.zip"
}

resource "aws_iam_role" "get_event" {
  name = "org-events-get-event-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "get_event_logs" {
  role       = aws_iam_role.get_event.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "get_event" {
  name = "get-event-access"
  role = aws_iam_role.get_event.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # Event META, org META, the caller's membership item and role item.
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = aws_dynamodb_table.main.arn
      },
      {
        # The event's tier items (base table partition) and its expired holds (sparse GSI3).
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = [aws_dynamodb_table.main.arn, "${aws_dynamodb_table.main.arn}/index/GSI3"]
      }
    ]
  })
}

resource "aws_lambda_function" "get_event" {
  function_name    = "org-events-get-event-dev"
  role             = aws_iam_role.get_event.arn
  runtime          = "nodejs24.x"
  handler          = "get-event.handler"
  filename         = data.archive_file.get_event.output_path
  source_code_hash = data.archive_file.get_event.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
      MEDIA_URL  = local.media_url # coverUrl (media.tf)
    }
  }
}