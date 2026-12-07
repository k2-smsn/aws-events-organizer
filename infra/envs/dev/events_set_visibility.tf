module "set_visibility" {
  source  = "../../modules/lambda"
  handler = "set-visibility"

  api = local.api
  routes = {
    set_visibility = { route_key = "PUT /orgs/{orgId}/events/{eventId}/visibility" }
  }

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
  }

  # GetItem checks the permission and reads the event. UpdateItem changes the event and every tier in one transaction.
  policy_statements = [{
    # PutItem is the activity log entry, written inside the same transaction.
    Effect   = "Allow"
    Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:PutItem"]
    Resource = aws_dynamodb_table.main.arn
  }]
}
