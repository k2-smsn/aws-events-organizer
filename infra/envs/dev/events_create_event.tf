module "create_event" {
  source  = "../../modules/lambda"
  handler = "create-event"

  api = local.api
  routes = {
    create_event = { route_key = "POST /orgs/{orgId}/events" }
  }

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
  }

  # GetItem checks the permission. PutItem writes the event and tier items of the transaction.
  policy_statements = [{
    Effect   = "Allow"
    Action   = ["dynamodb:GetItem", "dynamodb:PutItem"]
    Resource = aws_dynamodb_table.main.arn
  }]
}
