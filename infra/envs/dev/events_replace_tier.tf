module "replace_tier" {
  source  = "../../modules/lambda"
  handler = "replace-tier"

  api = local.api
  routes = {
    replace_tier = { route_key = "PUT /orgs/{orgId}/events/{eventId}/tiers/{tierId}" }
  }

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
  }

  # GetItem checks the permission and reads the event. UpdateItem changes both items of the transaction, the tier and the event.
  policy_statements = [{
    # PutItem is the activity log entry, written inside the same transaction.
    Effect   = "Allow"
    Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:PutItem"]
    Resource = aws_dynamodb_table.main.arn
  }]
}
