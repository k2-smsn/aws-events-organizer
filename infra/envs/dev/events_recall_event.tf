module "recall_event" {
  source  = "../../modules/lambda"
  handler = "recall-event"

  api = local.api
  routes = {
    recall_event = { route_key = "POST /orgs/{orgId}/events/{eventId}/recall" }
  }

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
  }

  policy_statements = [
    {
      # GetItem reads the caller's membership and role for the permission check, and the event. The recall is one
      # transaction of two items. UpdateItem marks the event recalled and PutItem writes the job item.
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:PutItem"]
      Resource = aws_dynamodb_table.main.arn
    },
  ]
}
