data "archive_file" "list_org_events" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/list-org-events.mjs"
  output_path = "${path.module}/build/list_org_events.zip"
}

resource "aws_iam_role" "list_org_events" {
  name = "org-events-list-org-events-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "list_org_events_logs" {
  role       = aws_iam_role.list_org_events.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "list_org_events" {
  name = "list-org-events-access"
  role = aws_iam_role.list_org_events.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # GSI1 lists the org's events by start time.
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "${aws_dynamodb_table.main.arn}/index/GSI1"
      },
      {
        # Org META (name), the caller's membership item and role item (permission check).
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = aws_dynamodb_table.main.arn
      }
    ]
  })
}

resource "aws_lambda_function" "list_org_events" {
  function_name    = "org-events-list-org-events-dev"
  role             = aws_iam_role.list_org_events.arn
  runtime          = "nodejs24.x"
  handler          = "list-org-events.handler"
  filename         = data.archive_file.list_org_events.output_path
  source_code_hash = data.archive_file.list_org_events.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
      MEDIA_URL  = local.media_url # coverUrl (media.tf)
    }
  }
}