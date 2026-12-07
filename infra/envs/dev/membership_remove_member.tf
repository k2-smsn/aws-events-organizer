module "remove_member" {
  source  = "../../modules/lambda"
  handler = "remove-member"

  api = local.api
  routes = {
    remove_member = { route_key = "DELETE /orgs/{orgId}/members/{userId}" }
  }

  environment = {
    TABLE_NAME       = aws_dynamodb_table.main.name
    REFUND_QUEUE_URL = aws_sqs_queue.refunds.url
  }

  policy_statements = [
    {
      # GetItem reads the caller's membership and role for the permission check, the member being removed, their last fee
      # payment and the org name for the note. UpdateItem marks the member removed and takes the role away, and inside the
      # fee's refund window flags the fee payment for a refund. PutItem writes the student's note and the activity log entry
      # inside the removal's own transaction.
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:PutItem"]
      Resource = aws_dynamodb_table.main.arn
    },
    {
      # A fee refunded by the removal is queued at once. The sweeper is the fallback if this send fails.
      Effect   = "Allow"
      Action   = ["sqs:SendMessage"]
      Resource = aws_sqs_queue.refunds.arn
    },
  ]
}
