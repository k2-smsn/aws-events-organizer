data "archive_file" "list_events" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/list-events.mjs"
  output_path = "${path.module}/build/list_events.zip"
}

resource "aws_iam_role" "list_events" {
  name = "org-events-list-events-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "list_events_logs" {
  role       = aws_iam_role.list_events.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "list_events" {
  name = "list-events-access"
  role = aws_iam_role.list_events.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # GSI2 lists the published events; GSI1 finds the caller's memberships.
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = ["${aws_dynamodb_table.main.arn}/index/GSI2", "${aws_dynamodb_table.main.arn}/index/GSI1"]
      },
      {
        # One BatchGet of the org META items (org names for the cards).
        Effect   = "Allow"
        Action   = ["dynamodb:BatchGetItem"]
        Resource = aws_dynamodb_table.main.arn
      }
    ]
  })
}

resource "aws_lambda_function" "list_events" {
  function_name    = "org-events-list-events-dev"
  role             = aws_iam_role.list_events.arn
  runtime          = "nodejs24.x"
  handler          = "list-events.handler"
  filename         = data.archive_file.list_events.output_path
  source_code_hash = data.archive_file.list_events.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
      MEDIA_URL  = local.media_url # coverUrl (media.tf)
    }
  }
}