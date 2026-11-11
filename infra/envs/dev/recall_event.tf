data "archive_file" "recall_event" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/recall-event.mjs"
  output_path = "${path.module}/build/recall_event.zip"
}

resource "aws_iam_role" "recall_event" {
  name = "org-events-recall-event-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "recall_event_logs" {
  role       = aws_iam_role.recall_event.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "recall_event" {
  name = "recall-event-access"
  role = aws_iam_role.recall_event.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # GetItem: the caller's membership and role (permission check) and the event. The recall is ONE transaction of two
        # items, so it needs the action of each: UpdateItem (the event becomes recalled) and PutItem (the job item).
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:PutItem"]
        Resource = aws_dynamodb_table.main.arn
      },
    ]
  })
}

resource "aws_lambda_function" "recall_event" {
  function_name    = "org-events-recall-event-dev"
  role             = aws_iam_role.recall_event.arn
  runtime          = "nodejs24.x"
  handler          = "recall-event.handler"
  filename         = data.archive_file.recall_event.output_path
  source_code_hash = data.archive_file.recall_event.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}
