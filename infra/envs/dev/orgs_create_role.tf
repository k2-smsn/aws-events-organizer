module "create_role" {
  source  = "../../modules/lambda"
  handler = "create-role"

  api = local.api
  routes = {
    create_role = { route_key = "POST /orgs/{orgId}/roles" }
  }

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
  }

  # GetItem checks the permission. PutItem writes the two items of the transaction.
  policy_statements = [{
    Effect   = "Allow"
    Action   = ["dynamodb:GetItem", "dynamodb:PutItem"]
    Resource = aws_dynamodb_table.main.arn
  }]
}
