# Step 15: GET /orgs/{orgId}/events/{eventId}/attendance, the attendance dashboard: an event's ticket counts per tier (sold,
# on hold, checked in, out of the capacity) and its ticket holders by name. Officers with dashboard.view (the Director has every
# permission). Read only.
data "archive_file" "get_event_attendance" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/get-event-attendance.mjs"
  output_path = "${path.module}/build/get_event_attendance.zip"
}

resource "aws_iam_role" "get_event_attendance" {
  name = "org-events-get-event-attendance-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "get_event_attendance_logs" {
  role       = aws_iam_role.get_event_attendance.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "get_event_attendance" {
  name = "get-event-attendance-access"
  role = aws_iam_role.get_event_attendance.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      # GetItem: the caller's membership and role (the permission check) and the event META (does it belong to the org).
      # Query: the event's tiers (the counters) and one page of its tickets. BatchGetItem: the holders' names from their
      # profiles. Nothing else: this Lambda cannot write.
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:BatchGetItem"]
      Resource = aws_dynamodb_table.main.arn
    }]
  })
}

resource "aws_lambda_function" "get_event_attendance" {
  function_name    = "org-events-get-event-attendance-dev"
  role             = aws_iam_role.get_event_attendance.arn
  runtime          = "nodejs24.x"
  handler          = "get-event-attendance.handler"
  filename         = data.archive_file.get_event_attendance.output_path
  source_code_hash = data.archive_file.get_event_attendance.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}

resource "aws_apigatewayv2_integration" "get_event_attendance" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.get_event_attendance.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "get_event_attendance" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "GET /orgs/{orgId}/events/{eventId}/attendance"
  target             = "integrations/${aws_apigatewayv2_integration.get_event_attendance.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "get_event_attendance" {
  statement_id  = "AllowApiGatewayInvokeGetEventAttendance"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.get_event_attendance.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}
