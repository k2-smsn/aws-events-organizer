module "cancel_ticket" {
  source  = "../../modules/lambda"
  handler = "cancel-ticket"

  api = local.api
  routes = {
    cancel_ticket = { route_key = "DELETE /events/{eventId}/tickets" }
  }

  environment = {
    TABLE_NAME       = aws_dynamodb_table.main.name
    REFUND_QUEUE_URL = aws_sqs_queue.refunds.url
  }

  policy_statements = [
    {
      # GetItem reads the caller's ticket and the event. Query reads the tiers again for the sold out flag. UpdateItem,
      # DeleteItem and ConditionCheckItem are the items of the two transactions, cancelling a free ticket with its tier
      # updates, event check and note, and releasing a hold with the ticket delete and tier update. UpdateItem also sets the
      # flag. PutItem writes the student's ticket cancelled note in the cancel and refund request transactions.
      Effect = "Allow"
      Action = [
        "dynamodb:GetItem",
        "dynamodb:Query",
        "dynamodb:PutItem",
        "dynamodb:UpdateItem",
        "dynamodb:DeleteItem",
        "dynamodb:ConditionCheckItem",
      ]
      Resource = aws_dynamodb_table.main.arn
    },
    {
      # A refund request is queued at once. The sweeper is the fallback if this send fails.
      Effect   = "Allow"
      Action   = ["sqs:SendMessage"]
      Resource = aws_sqs_queue.refunds.arn
    },
  ]
}
