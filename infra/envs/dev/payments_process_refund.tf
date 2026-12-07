# REFUND WORKER
# One message is one payment, refunded in full through PayMongo. The refund queue triggers it, and it has no API route.

module "process_refund" {
  source  = "../../modules/lambda"
  handler = "process-refund"
  # 15 seconds, usually two quick calls to PayMongo with an 8 second limit each inside the code, one to list the payment's
  # refunds and one to create a refund, plus a few DynamoDB calls. A try that times out stays claimed and the sweeper
  # retries it. The queue's visibility timeout is 6 times this.
  timeout = 15

  environment = {
    TABLE_NAME                = aws_dynamodb_table.main.name
    PAYMONGO_SECRET_KEY_PARAM = local.paymongo_secret_key_param
  }

  policy_statements = [
    {
      # The event source mapping reads the queue with this role.
      Effect = "Allow"
      Action = [
        "sqs:ReceiveMessage",
        "sqs:DeleteMessage",
        "sqs:GetQueueAttributes",
      ]
      Resource = aws_sqs_queue.refunds.arn
    },
    {
      # GetItem reads the payment, the event title or the org name for the student's note, and the student's name.
      # UpdateItem and ConditionCheckItem claim and record the refund, where the finalize transaction updates the payment,
      # the ticket and the tier. PutItem writes the student's refund sent note and the org's ledger line in that transaction,
      # and UpdateItem adds to the ledger totals. Query reads the tiers again for the sold out flag.
      Effect = "Allow"
      Action = [
        "dynamodb:GetItem",
        "dynamodb:Query",
        "dynamodb:PutItem",
        "dynamodb:UpdateItem",
        "dynamodb:ConditionCheckItem",
      ]
      Resource = aws_dynamodb_table.main.arn
    },
    {
      # Only the PayMongo secret key, decrypted with the AWS managed SSM key.
      Effect   = "Allow"
      Action   = ["ssm:GetParameter"]
      Resource = "${local.ssm_param_arn_prefix}${local.paymongo_secret_key_param}"
    },
  ]
}

resource "aws_lambda_event_source_mapping" "process_refund" {
  event_source_arn = aws_sqs_queue.refunds.arn
  function_name    = module.process_refund.function_arn
  # One payment at a time and at most 2 running together. Refunds are rare and PayMongo's API should not be hammered.
  batch_size              = 1
  function_response_types = ["ReportBatchItemFailures"]

  scaling_config {
    maximum_concurrency = 2
  }

  depends_on = [module.process_refund]
}
