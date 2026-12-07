module "set_event_status" {
  source  = "../../modules/lambda"
  handler = "set-event-status"

  api = local.api
  routes = {
    set_event_status = { route_key = "PUT /orgs/{orgId}/events/{eventId}/status" }
  }

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
  }

  # GetItem checks the permission and reads the event. Query checks whether any ticket exists. UpdateItem changes the
  # status. ConditionCheckItem is the check that no tier has taken tickets when unpublishing, and the check that the org
  # is not inactive when publishing.
  policy_statements = [{
    # PutItem is the activity log entry, written inside the same transaction.
    Effect   = "Allow"
    Action   = ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:UpdateItem", "dynamodb:ConditionCheckItem", "dynamodb:PutItem"]
    Resource = aws_dynamodb_table.main.arn
  }]
}
