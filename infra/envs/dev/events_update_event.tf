module "update_event" {
  source  = "../../modules/lambda"
  handler = "update-event"

  api = local.api
  routes = {
    update_event = { route_key = "PATCH /orgs/{orgId}/events/{eventId}" }
  }

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
  }

  # GetItem checks the permission and reads the event. UpdateItem makes the edit.
  policy_statements = [{
    # PutItem is the activity log entry, written inside the same transaction.
    Effect   = "Allow"
    Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:PutItem"]
    Resource = aws_dynamodb_table.main.arn
  }]
}
