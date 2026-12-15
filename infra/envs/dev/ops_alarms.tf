# ALARMS
# Alarms for failures nobody would otherwise see. Each alarm sends one email when it turns red and none when it turns
# green again, through the notice topic in ops_cost_ceiling.tf. Missing data counts as fine, because most of these
# numbers only exist when something went wrong. The four alarms watch these failures.
# The cost switch itself fails, so the flood guard is off without anyone knowing.
# Processing the tickets of a recall fails or times out, so tickets stay confirmed and refunds are not queued.
# A refund is stuck or the worker gave up, a message waits in the dead letter queue, or the sweeper fails.
# The PayMongo webhook fails, so a student may have paid without getting a ticket.
# Workers that move no money are not covered on purpose. That is the reminders, the membership notes, the hold cleaner,
# whose work the lazy release also does, and the demo reset.
# An alarm is billed per metric it reads. These read 8, and the free tier has 10. The log filters have no default value,
# so they only send a data point when a line matches, and their metrics exist only in an hour with a failure.
# The filters depend on exact log lines, which tests pin in process-recall.test.ts, process-refund-handler.test.ts and
# paymongo-webhook-handler.test.ts. Lambda logs are plain text lines of time, request id, level and message, separated by tabs.

locals {
  alarm_namespace = "OrgEvents/dev"
}

# COST SWITCH FAILS
# It runs every minute. Three failed minutes in a row are needed, so a single hiccup stays quiet.

resource "aws_cloudwatch_metric_alarm" "cost_switch_failing" {
  alarm_name          = "org-events-cost-switch-failing-dev"
  alarm_description   = "The cost switch failed 3 minutes in a row: the CloudFront flood check is NOT running. Read the log group /aws/lambda/org-events-cost-switch-dev."
  namespace           = "AWS/Lambda"
  metric_name         = "Errors"
  dimensions          = { FunctionName = module.cost_switch.function_name }
  statistic           = "Sum"
  period              = 60
  evaluation_periods  = 3
  datapoints_to_alarm = 3
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.cost_notices.arn]
}

# RECALL FAILS
# Any failed try, which is logged and retried by the stream, or a crash or timeout, which logs nothing but counts as a Lambda error.

resource "aws_cloudwatch_log_metric_filter" "recall_failed" {
  name           = "org-events-recall-failed-dev"
  log_group_name = module.process_recall.log_group_name
  pattern        = "\"recall processing failed\""

  metric_transformation {
    name      = "RecallFailed"
    namespace = local.alarm_namespace
    value     = "1"
  }
}

resource "aws_cloudwatch_metric_alarm" "recall_failed" {
  alarm_name          = "org-events-recall-failed-dev"
  alarm_description   = "A recall's ticket processing failed (the stream retries 3 times, then drops it). Find the RECALL#<eventId> / JOB item: still 'pending' means its tickets were not processed; re-run it. Log group /aws/lambda/org-events-process-recall-dev."
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.cost_notices.arn]

  metric_query {
    id          = "total"
    expression  = "FILL(logged, 0) + FILL(errors, 0)"
    label       = "Failed recall tries"
    return_data = true
  }

  metric_query {
    id = "logged"
    metric {
      namespace   = local.alarm_namespace
      metric_name = aws_cloudwatch_log_metric_filter.recall_failed.metric_transformation[0].name
      period      = 300
      stat        = "Sum"
    }
  }

  metric_query {
    id = "errors"
    metric {
      namespace   = "AWS/Lambda"
      metric_name = "Errors"
      dimensions  = { FunctionName = module.process_recall.function_name }
      period      = 300
      stat        = "Sum"
    }
  }
}

# REFUND STUCK
# The worker's line that a refund failed for good, after the 10th try or for a payment PayMongo does not know, a message
# waiting in the dead letter queue, or the 2 minute sweeper failing, which would stop refunds from being queued.

resource "aws_cloudwatch_log_metric_filter" "refund_gave_up" {
  name           = "org-events-refund-gave-up-dev"
  log_group_name = module.process_refund.log_group_name
  # Only the INFO outcome line ending in failed. The ERROR lines of tries that will be retried do not match.
  pattern = "%\\tINFO\\trefund \\S+ failed$%"

  metric_transformation {
    name      = "RefundGaveUp"
    namespace = local.alarm_namespace
    value     = "1"
  }
}

resource "aws_cloudwatch_metric_alarm" "refund_stuck" {
  alarm_name          = "org-events-refund-stuck-dev"
  alarm_description   = "A refund needs a person: a payment became refund_failed, a message is in the dead-letter queue org-events-refunds-dlq-dev, or the refund sweeper failed. Check the payments on the refunding list at PayMongo and read the logs of process-refund and enqueue-refunds. Stays red while the dead-letter queue holds a message."
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.cost_notices.arn]

  metric_query {
    id          = "total"
    expression  = "FILL(gaveup, 0) + FILL(dlq, 0) + FILL(sweeper, 0)"
    label       = "Refunds needing a person"
    return_data = true
  }

  metric_query {
    id = "gaveup"
    metric {
      namespace   = local.alarm_namespace
      metric_name = aws_cloudwatch_log_metric_filter.refund_gave_up.metric_transformation[0].name
      period      = 300
      stat        = "Sum"
    }
  }

  metric_query {
    id = "dlq"
    metric {
      namespace   = "AWS/SQS"
      metric_name = "ApproximateNumberOfMessagesVisible"
      dimensions  = { QueueName = aws_sqs_queue.refunds_dlq.name }
      period      = 300
      stat        = "Maximum"
    }
  }

  metric_query {
    id = "sweeper"
    metric {
      namespace   = "AWS/Lambda"
      metric_name = "Errors"
      dimensions  = { FunctionName = module.enqueue_refunds.function_name }
      period      = 300
      stat        = "Sum"
    }
  }
}

# WEBHOOK FAILS
# Every ERROR line, such as an answer of 500 that PayMongo retries, a refund PayMongo reports as failed or inconsistent
# counters, or a crash or timeout. It fires on the first failed delivery, even if PayMongo's retry then works.

resource "aws_cloudwatch_log_metric_filter" "webhook_error" {
  name           = "org-events-webhook-error-dev"
  log_group_name = module.paymongo_webhook.log_group_name
  # The third tab separated field is the level. A plain ERROR term would also match the word inside a logged outline.
  pattern = "[time, request_id, level=ERROR, ...]"

  metric_transformation {
    name      = "WebhookError"
    namespace = local.alarm_namespace
    value     = "1"
  }
}

resource "aws_cloudwatch_metric_alarm" "webhook_error" {
  alarm_name          = "org-events-webhook-error-dev"
  alarm_description   = "The PayMongo webhook logged an error or crashed: a paid student may have no ticket yet, or PayMongo reported a refund as failed. Read the log group /aws/lambda/org-events-paymongo-webhook-dev and the webhook deliveries in the PayMongo dashboard."
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.cost_notices.arn]

  metric_query {
    id          = "total"
    expression  = "FILL(logged, 0) + FILL(errors, 0)"
    label       = "Webhook errors"
    return_data = true
  }

  metric_query {
    id = "logged"
    metric {
      namespace   = local.alarm_namespace
      metric_name = aws_cloudwatch_log_metric_filter.webhook_error.metric_transformation[0].name
      period      = 300
      stat        = "Sum"
    }
  }

  metric_query {
    id = "errors"
    metric {
      namespace   = "AWS/Lambda"
      metric_name = "Errors"
      dimensions  = { FunctionName = module.paymongo_webhook.function_name }
      period      = 300
      stat        = "Sum"
    }
  }
}
