data "archive_file" "set_event_status" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/set-event-status.mjs"
  output_path = "${path.module}/build/set_event_status.zip"
}

resource "aws_iam_role" "set_event_status" {
  name = "org-events-set-event-status-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "set_event_status_logs" {
  role       = aws_iam_role.set_event_status.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# GetItem: permission check and event read. Query: "does any ticket exist?". UpdateItem: the status change.
# ConditionCheckItem: the per-tier "taken = 0" checks inside the unpublish transaction, and (Step 12d) the "org is not
# inactive" check inside the publish transaction.
resource "aws_iam_role_policy" "set_event_status" {
  name = "set-event-status-access"
  role = aws_iam_role.set_event_status.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      # PutItem: the activity log entry (Step 12b), an extra item of the change's own transaction.
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:UpdateItem", "dynamodb:ConditionCheckItem", "dynamodb:PutItem"]
      Resource = aws_dynamodb_table.main.arn
    }]
  })
}

resource "aws_lambda_function" "set_event_status" {
  function_name    = "org-events-set-event-status-dev"
  role             = aws_iam_role.set_event_status.arn
  runtime          = "nodejs24.x"
  handler          = "set-event-status.handler"
  filename         = data.archive_file.set_event_status.output_path
  source_code_hash = data.archive_file.set_event_status.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}