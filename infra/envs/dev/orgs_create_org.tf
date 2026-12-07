module "create_org" {
  source  = "../../modules/lambda"
  handler = "create-org"

  api = local.api
  routes = {
    create_org = { route_key = "POST /orgs" }
  }

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
  }

  policy_statements = [{
    # PutItem writes the org, its name guard and the first activity log entry in one transaction. GetItem reads the admin
    # name for that entry, best effort.
    Effect   = "Allow"
    Action   = ["dynamodb:GetItem", "dynamodb:PutItem"]
    Resource = aws_dynamodb_table.main.arn
  }]
}
