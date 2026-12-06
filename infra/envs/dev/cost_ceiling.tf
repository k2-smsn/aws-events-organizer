# Step 12g: the cost ceiling. Two checks that switch the demo off by themselves (cost_switch.tf does the switching):
#   1. FAST: the switch Lambda reads the bytes each CloudFront distribution (web app, media) sent per minute, every minute
#      (its schedule is in cost_switch.tf). The API throttle (api.tf) does not cover CloudFront, so this is the guard
#      against a downloader. Not a CloudWatch alarm: CloudFront's metrics live only in us-east-1, and this account's
#      organization policy blocks SNS, Lambda and EventBridge in us-east-1 (reading metrics there is allowed).
#   2. BACKSTOP: a monthly cost budget, credits and refunds EXCLUDED (real cost). Billing data lags hours.
# Alert email: var.alert_email (git-ignored terraform.tfvars). The notice topic's email subscription must be confirmed once
# by clicking the link AWS sends.

locals {
  # About 500 MB sent in one minute by one distribution. Normal demo traffic is a few MB; a 100 MB/s downloader sends about
  # 6 GB a minute.
  flood_bytes_per_minute = 500000000
}

# --- 1. the notice topic: the switch emails the owner here when a flood turned the demo off ---

resource "aws_sns_topic" "cost_notices" {
  name = "org-events-cost-notices-dev"
}

resource "aws_sns_topic_subscription" "cost_notices_email" {
  topic_arn = aws_sns_topic.cost_notices.arn
  protocol  = "email"
  endpoint  = var.alert_email
}

# --- 2. the monthly cost budget (its topic calls the switch) ---

resource "aws_sns_topic" "budget_alerts" {
  name = "org-events-budget-alerts-dev"
}

resource "aws_sns_topic_policy" "budget_alerts" {
  arn = aws_sns_topic.budget_alerts.arn

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      # Budgets may publish to this topic, only for budgets of this account (as in the AWS Budgets guide).
      Effect    = "Allow"
      Principal = { Service = "budgets.amazonaws.com" }
      Action    = "SNS:Publish"
      Resource  = aws_sns_topic.budget_alerts.arn
      Condition = {
        StringEquals = { "aws:SourceAccount" = data.aws_caller_identity.current.account_id }
        ArnLike      = { "aws:SourceArn" = "arn:aws:budgets::${data.aws_caller_identity.current.account_id}:*" }
      }
    }]
  })
}

# Budgets without actions are free. Warning email above USD 0.50 actual cost in a month; above USD 1.00 an email AND the
# switch. Actual cost only (no forecast alert).
resource "aws_budgets_budget" "monthly" {
  name         = "org-events-dev-monthly"
  budget_type  = "COST"
  limit_amount = "1.0"
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  cost_types {
    include_credit = false
    include_refund = false
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 0.5
    threshold_type             = "ABSOLUTE_VALUE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.alert_email]
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 1.0
    threshold_type             = "ABSOLUTE_VALUE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.alert_email]
    subscriber_sns_topic_arns  = [aws_sns_topic.budget_alerts.arn]
  }

  # Budgets checks it may publish to the topic when the notification is saved.
  depends_on = [aws_sns_topic_policy.budget_alerts]
}
