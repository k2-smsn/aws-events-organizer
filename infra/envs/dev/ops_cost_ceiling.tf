# COST CEILING
# Two checks switch the demo off by themselves. The switching is done by the function in ops_cost_switch.tf.
# The fast check runs every minute and reads the bytes each CloudFront distribution sent per minute. The API throttle
# does not cover CloudFront, so this is the guard against a downloader. It is not a CloudWatch alarm because CloudFront
# metrics live only in us-east-1, and this account's organization policy blocks SNS, Lambda and EventBridge there.
# Reading metrics there is allowed.
# The backstop is a monthly cost budget that excludes credits and refunds, so it sees the real cost. Billing data lags
# by hours. The alert email comes from var.alert_email. The email subscription of the notice topic must be confirmed
# once through the link AWS sends.

locals {
  # About 500 MB sent in one minute by one distribution. Normal demo traffic is a few MB, while a downloader at 100 MB a
  # second sends about 6 GB a minute.
  flood_bytes_per_minute = 500000000
}

# NOTICE TOPIC
# The switch sends an email here when a flood turned the demo off.

resource "aws_sns_topic" "cost_notices" {
  name = "org-events-cost-notices-dev"
}

resource "aws_sns_topic_subscription" "cost_notices_email" {
  topic_arn = aws_sns_topic.cost_notices.arn
  protocol  = "email"
  endpoint  = var.alert_email
}

# MONTHLY BUDGET
# Its topic calls the switch.

resource "aws_sns_topic" "budget_alerts" {
  name = "org-events-budget-alerts-dev"
}

resource "aws_sns_topic_policy" "budget_alerts" {
  arn = aws_sns_topic.budget_alerts.arn

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      # Budgets may publish to this topic, only for budgets of this account, as in the AWS Budgets guide.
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

# Budgets without actions are free. A warning email above USD 5.00 of actual cost in a month, and above USD 10.00 an
# email and the switch. Actual cost only, no forecast alert.
resource "aws_budgets_budget" "monthly" {
  name         = "org-events-dev-monthly"
  budget_type  = "COST"
  limit_amount = "10.0"
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  cost_types {
    include_credit = false
    include_refund = false
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 5.0
    threshold_type             = "ABSOLUTE_VALUE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.alert_email]
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 10.0
    threshold_type             = "ABSOLUTE_VALUE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.alert_email]
    subscriber_sns_topic_arns  = [aws_sns_topic.budget_alerts.arn]
  }

  # Budgets checks it may publish to the topic when the notification is saved.
  depends_on = [aws_sns_topic_policy.budget_alerts]
}
