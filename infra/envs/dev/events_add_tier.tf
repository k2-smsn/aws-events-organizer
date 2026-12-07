module "add_tier" {
  source  = "../../modules/lambda"
  handler = "add-tier"

  api = local.api
  routes = {
    add_tier = { route_key = "POST /orgs/{orgId}/events/{eventId}/tiers" }
  }

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
  }

  # GetItem checks the permission and reads the event. PutItem and UpdateItem are the new tier and the event update of the transaction.
  policy_statements = [{
    Effect   = "Allow"
    Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem"]
    Resource = aws_dynamodb_table.main.arn
  }]
}
