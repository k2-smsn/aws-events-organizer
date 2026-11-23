# Step 8b: the refund queue. Messages say "refund this payment" (just our paymentId); process_refund.tf reads them.
# A message that cannot be handled is received up to 5 times, then moved to the dead-letter queue, where it waits 14 days for
# a person (scripts: check-refunds.ps1). Both queues are encrypted with SQS-managed keys (no KMS permissions needed).

resource "aws_sqs_queue" "refunds_dlq" {
  name                      = "org-events-refunds-dlq-dev"
  message_retention_seconds = 1209600
  sqs_managed_sse_enabled   = true
}

resource "aws_sqs_queue" "refunds" {
  name = "org-events-refunds-dev"
  # At least 6 times the worker's timeout (15 s), as AWS recommends for a Lambda queue consumer.
  visibility_timeout_seconds = 90
  message_retention_seconds  = 345600
  sqs_managed_sse_enabled    = true

  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.refunds_dlq.arn
    maxReceiveCount     = 5
  })
}
