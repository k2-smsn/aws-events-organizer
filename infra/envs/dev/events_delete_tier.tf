module "delete_tier" {
  source  = "../../modules/lambda"
  handler = "delete-tier"

  api = local.api
  routes = {
    delete_tier = { route_key = "DELETE /orgs/{orgId}/events/{eventId}/tiers/{tierId}" }
  }

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
  }

  # GetItem checks the permission and reads the event. DeleteItem and UpdateItem are the tier delete and the event update.
  policy_statements = [{
    # PutItem is the activity log entry, written inside the same transaction.
    Effect   = "Allow"
    Action   = ["dynamodb:GetItem", "dynamodb:DeleteItem", "dynamodb:UpdateItem", "dynamodb:PutItem"]
    Resource = aws_dynamodb_table.main.arn
  }]
}
