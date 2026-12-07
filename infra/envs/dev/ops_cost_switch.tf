# COST SWITCH
# Two callers turn the demo off through this function. EventBridge Scheduler runs the flood check every minute, which
# reads both distributions' bytes per minute from CloudWatch in us-east-1 and switches off over the limit, sending an
# email the first time. The monthly budget's SNS topic switches off at once.
# Switching off sets the API stage throttle to 0, so every request answers 429, and disables both CloudFront
# distributions. What is already off stays off. To turn the demo back on, run terraform apply. The switch is deliberate
# drift, and apply restores the throttle and the distributions. No API route and no table access.
# The timeout is 30 seconds because two CloudFront reads and writes can take several seconds.
module "cost_switch" {
  source  = "../../modules/lambda"
  handler = "cost-switch"
  timeout = 30

  environment = {
    API_ID                 = aws_apigatewayv2_api.main.id
    STAGE_NAME             = aws_apigatewayv2_stage.default.name
    DISTRIBUTION_IDS       = join(",", [aws_cloudfront_distribution.web.id, aws_cloudfront_distribution.media.id])
    FLOOD_BYTES_PER_MINUTE = tostring(local.flood_bytes_per_minute)
    NOTICE_TOPIC_ARN       = aws_sns_topic.cost_notices.arn
  }

  policy_statements = [
    {
      # An HTTP API stage is changed with PATCH. Only the throttle of this one stage.
      Effect   = "Allow"
      Action   = ["apigateway:PATCH"]
      Resource = "arn:aws:apigateway:ap-southeast-2::/apis/${aws_apigatewayv2_api.main.id}/stages/${aws_apigatewayv2_stage.default.name}"
    },
    {
      # Read each distribution's config with its ETag and write it back disabled. Only these two distributions.
      Effect   = "Allow"
      Action   = ["cloudfront:GetDistributionConfig", "cloudfront:UpdateDistribution"]
      Resource = [aws_cloudfront_distribution.web.arn, aws_cloudfront_distribution.media.arn]
    },
    {
      # The flood check reads CloudFront's bytes per minute. GetMetricStatistics has no resource level permissions, so the resource is a wildcard.
      Effect   = "Allow"
      Action   = ["cloudwatch:GetMetricStatistics"]
      Resource = "*"
    },
    {
      # The email after a flood switched the demo off.
      Effect   = "Allow"
      Action   = ["sns:Publish"]
      Resource = aws_sns_topic.cost_notices.arn
    },
  ]
}

# BUDGET TRIGGER
# The budget topic calls the switch.
resource "aws_sns_topic_subscription" "budget_alerts_switch" {
  topic_arn = aws_sns_topic.budget_alerts.arn
  protocol  = "lambda"
  endpoint  = module.cost_switch.function_arn
}

resource "aws_lambda_permission" "budget_alerts_switch" {
  statement_id  = "AllowBudgetAlertsTopic"
  action        = "lambda:InvokeFunction"
  function_name = module.cost_switch.function_name
  principal     = "sns.amazonaws.com"
  source_arn    = aws_sns_topic.budget_alerts.arn
}

# SCHEDULE
# EventBridge Scheduler runs the flood check every minute with this role. That is about 43,000 calls a month, inside the
# free tiers of Scheduler and Lambda. Each run makes 2 GetMetricStatistics calls, inside CloudWatch's free API requests.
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
      Resource = module.cost_switch.function_arn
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
    arn      = module.cost_switch.function_arn
    role_arn = aws_iam_role.cost_switch_schedule.arn
    input    = jsonencode({ check = "flood" })
  }

  depends_on = [aws_iam_role_policy.cost_switch_schedule]
}
