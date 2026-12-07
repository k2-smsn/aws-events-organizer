module "claim_ticket" {
  source  = "../../modules/lambda"
  handler = "claim-ticket"
  # 10 seconds, because releasing up to 25 expired holds, one transaction each, can take a moment.
  timeout = 10

  api = local.api
  routes = {
    claim_ticket = { route_key = "POST /events/{eventId}/tickets" }
  }

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
  }

  policy_statements = [
    {
      # GetItem reads the event, tier, membership and the student's own ticket. Query reads the tiers again for the sold out
      # flag. PutItem, UpdateItem, DeleteItem and ConditionCheckItem are the items of the claim transaction, the new ticket,
      # tier counters and event check, and of the hold release transaction, which deletes the expired held ticket and gives
      # the place back. UpdateItem also sets the sold out flag.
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
      # Lazy release lists the event's expired holds on the sparse GSI3.
      Effect   = "Allow"
      Action   = ["dynamodb:Query"]
      Resource = "${aws_dynamodb_table.main.arn}/index/GSI3"
    },
  ]
}
