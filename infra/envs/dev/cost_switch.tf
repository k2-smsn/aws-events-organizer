# Step 12g: the automatic cost switch. Two callers (cost_ceiling.tf):
#   - EventBridge Scheduler every minute: the CloudFront flood check (reads both distributions' bytes per minute from
#     CloudWatch in us-east-1; over the limit = switch off, and the first time an email through the notice topic);
#   - the monthly budget's SNS topic: switch off at once.
# Switching off sets the API stage throttle to 0/0 (every request answers 429) and disables both CloudFront distributions.
# Idempotent: what is already off stays as it is. Turning the demo back on: `terraform apply` (the switch is deliberate
# drift; apply restores 5/20 and enabled = true). No API route and no table access. Its log group comes from logs.tf.

data "archive_file" "cost_switch" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/cost-switch.mjs"
  output_path = "${path.module}/build/cost_switch.zip"
}

resource "aws_iam_role" "cost_switch" {
  name = "org-events-cost-switch-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "cost_switch_logs" {
  role       = aws_iam_role.cost_switch.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "cost_switch" {
  name = "cost-switch-access"
  role = aws_iam_role.cost_switch.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # UpdateStage (an HTTP API stage is changed with PATCH): the throttle of this one stage.
        Effect   = "Allow"
        Action   = ["apigateway:PATCH"]
        Resource = "arn:aws:apigateway:ap-southeast-2::/apis/${aws_apigatewayv2_api.main.id}/stages/${aws_apigatewayv2_stage.default.name}"
      },
      {
        # Read each distribution's config (with its ETag) and write it back disabled; only these two distributions.
        Effect   = "Allow"
        Action   = ["cloudfront:GetDistributionConfig", "cloudfront:UpdateDistribution"]
        Resource = [aws_cloudfront_distribution.web.arn, aws_cloudfront_distribution.media.arn]
      },
      {
        # The flood check reads CloudFront's bytes per minute. GetMetricStatistics has no resource-level permissions: "*".
        Effect   = "Allow"
        Action   = ["cloudwatch:GetMetricStatistics"]
        Resource = "*"
      },
      {
        # The owner's email after a flood switched the demo off.
        Effect   = "Allow"
        Action   = ["sns:Publish"]
        Resource = aws_sns_topic.cost_notices.arn
      },
    ]
  })
}

# Timeout 30: two CloudFront reads and writes can take several seconds.
resource "aws_lambda_function" "cost_switch" {
  function_name    = "org-events-cost-switch-dev"
  role             = aws_iam_role.cost_switch.arn
  runtime          = "nodejs24.x"
  handler          = "cost-switch.handler"
  filename         = data.archive_file.cost_switch.output_path
  source_code_hash = data.archive_file.cost_switch.output_base64sha256
  timeout          = 30
  memory_size      = 256

  environment {
    variables = {
      API_ID                 = aws_apigatewayv2_api.main.id
      STAGE_NAME             = aws_apigatewayv2_stage.default.name
      DISTRIBUTION_IDS       = join(",", [aws_cloudfront_distribution.web.id, aws_cloudfront_distribution.media.id])
      FLOOD_BYTES_PER_MINUTE = tostring(local.flood_bytes_per_minute)
      NOTICE_TOPIC_ARN       = aws_sns_topic.cost_notices.arn
    }
  }

  depends_on = [aws_cloudwatch_log_group.lambda]
}

# The budget topic calls the switch.
resource "aws_sns_topic_subscription" "budget_alerts_switch" {
  topic_arn = aws_sns_topic.budget_alerts.arn
  protocol  = "lambda"
  endpoint  = aws_lambda_function.cost_switch.arn
}

resource "aws_lambda_permission" "budget_alerts_switch" {
  statement_id  = "AllowBudgetAlertsTopic"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.cost_switch.function_name
  principal     = "sns.amazonaws.com"
  source_arn    = aws_sns_topic.budget_alerts.arn
}

# EventBridge Scheduler runs the flood check every minute (about 43,000 calls a month: inside the free tiers of Scheduler,
# 14 million, and Lambda, 1 million requests; each run makes 2 GetMetricStatistics calls, inside CloudWatch's 1 million
# free API requests). The schedule calls the function with THIS role.
resource "aws_iam_role" "cost_switch_schedule" {
  name = "org-events-cost-switch-schedule-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "scheduler.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy" "cost_switch_schedule" {
  name = "invoke-cost-switch"
  role = aws_iam_role.cost_switch_schedule.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["lambda:InvokeFunction"]
      Resource = aws_lambda_function.cost_switch.arn
    }]
  })
}

resource "aws_scheduler_schedule" "cost_switch" {
  name                = "org-events-cost-switch-dev"
  schedule_expression = "rate(1 minute)"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = aws_lambda_function.cost_switch.arn
    role_arn = aws_iam_role.cost_switch_schedule.arn
    input    = jsonencode({ check = "flood" })
  }

  depends_on = [aws_iam_role_policy.cost_switch_schedule]
}
