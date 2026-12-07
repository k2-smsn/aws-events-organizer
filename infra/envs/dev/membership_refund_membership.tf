# MEMBERSHIP FEE REFUND
# POST /orgs/{orgId}/membership/refund lets a member take their last membership fee back in full, inside its 28 day
# refund window. Officers do not refund fees. The refund itself is done by the refund worker in payments_process_refund.tf.

module "refund_membership" {
  source  = "../../modules/lambda"
  handler = "refund-membership"

  api = local.api
  routes = {
    refund_membership = { route_key = "POST /orgs/{orgId}/membership/refund" }
  }

  environment = {
    TABLE_NAME       = aws_dynamodb_table.main.name
    REFUND_QUEUE_URL = aws_sqs_queue.refunds.url
  }

  policy_statements = [
    {
      # GetItem reads the caller's own membership and their last fee payment. UpdateItem changes the two items of the refund
      # request, flagging the fee payment and noting the request on the member. A student action has no activity log entry,
      # so there is no PutItem.
      Effect = "Allow"
      Action = [
        "dynamodb:GetItem",
        "dynamodb:UpdateItem",
      ]
      Resource = aws_dynamodb_table.main.arn
    },
    {
      # The refund is queued at once. The sweeper is the fallback if this send fails.
      Effect   = "Allow"
      Action   = ["sqs:SendMessage"]
      Resource = aws_sqs_queue.refunds.arn
    },
  ]
}
