# Step 15d: alarms for the failures nobody would see. Each alarm emails the owner ONCE when it turns red (no email when
# it turns green again) through the notice topic of the cost ceiling (cost_ceiling.tf, email already confirmed). Missing
# data counts as fine: most of these numbers only exist when something went wrong.
#   1. the cost switch itself fails (the flood guard is off without anyone knowing);
#   2. a recall's ticket processing fails or times out (tickets of a recalled event stay confirmed, refunds not queued);
#   3. a refund is stuck or gave up (worker gave up, a message in the dead-letter queue, or the sweeper fails);
#   4. the PayMongo webhook fails (a paid student without a ticket, a refund PayMongo reports as failed).
# Not covered on purpose: workers that move no money (reminders, membership notes, the hold cleaner, whose work the lazy
# release also does) and the demo reset (demo only).
# Cost: an alarm is billed per metric it reads (8 here; the free tier has 10). The log filters only send a data point when a
# line matches (no default value), so their metrics exist only in an hour with a failure.
# The filters depend on exact log lines, pinned by tests: process-recall.test.ts, process-refund-handler.test.ts,
# paymongo-webhook-handler.test.ts. Lambda logs are plain text: "<time>\t<request id>\t<LEVEL>\t<message>".

locals {
  alarm_namespace = "OrgEvents/dev"
}

# --- 1. the cost switch fails (it runs every minute; 3 failed minutes in a row, so one hiccup stays quiet) ---

resource "aws_cloudwatch_metric_alarm" "cost_switch_failing" {
  alarm_name          = "org-events-cost-switch-failing-dev"
  alarm_description   = "The cost switch failed 3 minutes in a row: the CloudFront flood check is NOT running. Read the log group /aws/lambda/org-events-cost-switch-dev."
  namespace           = "AWS/Lambda"
  metric_name         = "Errors"
  dimensions          = { FunctionName = aws_lambda_function.cost_switch.function_name }
  statistic           = "Sum"
  period              = 60
  evaluation_periods  = 3
  datapoints_to_alarm = 3
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.cost_notices.arn]
}

# --- 2. a recall fails: any failed try (logged and retried by the stream) or a crash/timeout (no log line, Lambda Errors) ---

resource "aws_cloudwatch_log_metric_filter" "recall_failed" {
  name           = "org-events-recall-failed-dev"
  log_group_name = aws_cloudwatch_log_group.lambda["process-recall"].name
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
      dimensions  = { FunctionName = aws_lambda_function.process_recall.function_name }
      period      = 300
      stat        = "Sum"
    }
  }
}

# --- 3. a refund is stuck or gave up: the worker's "refund <id> failed" line (10th try, or a payment PayMongo does not
# know), a message waiting in the dead-letter queue, or the 2-minute sweeper failing (refunds would never be queued) ---

resource "aws_cloudwatch_log_metric_filter" "refund_gave_up" {
  name           = "org-events-refund-gave-up-dev"
  log_group_name = aws_cloudwatch_log_group.lambda["process-refund"].name
  # Only the INFO outcome line ending in "failed"; the ERROR lines of tries that will be retried do not match.
  pattern = "%\\tINFO\\trefund \\S+ failed$%"

  metric_transformation {
    name      = "RefundGaveUp"
    namespace = local.alarm_namespace
    value     = "1"
  }
}

resource "aws_cloudwatch_metric_alarm" "refund_stuck" {
  alarm_name          = "org-events-refund-stuck-dev"
  alarm_description   = "A refund needs a person: a payment became refund_failed, a message is in the dead-letter queue org-events-refunds-dlq-dev, or the refund sweeper failed. Run C:\\webDev\\check-refunds.ps1 and read the logs of process-refund and enqueue-refunds. Stays red while the dead-letter queue holds a message."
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
      dimensions  = { FunctionName = aws_lambda_function.enqueue_refunds.function_name }
      period      = 300
      stat        = "Sum"
    }
  }
}

# --- 4. the PayMongo webhook fails: every ERROR line (each 500 PayMongo retries, a refund PayMongo reports as failed,
# inconsistent counters) or a crash/timeout. Fires on the FIRST failed delivery, even if PayMongo's retry then works ---

resource "aws_cloudwatch_log_metric_filter" "webhook_error" {
  name           = "org-events-webhook-error-dev"
  log_group_name = aws_cloudwatch_log_group.lambda["paymongo-webhook"].name
  # The third tab-separated field is the level. A plain ERROR term would also match the word inside a logged outline.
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
      dimensions  = { FunctionName = aws_lambda_function.paymongo_webhook.function_name }
      period      = 300
      stat        = "Sum"
    }
  }
}
