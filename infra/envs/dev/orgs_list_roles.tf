module "list_roles" {
  source  = "../../modules/lambda"
  handler = "list-roles"

  api = local.api
  routes = {
    list_roles = { route_key = "GET /orgs/{orgId}/roles" }
  }

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
  }

  # GetItem checks the permission, Query lists the roles.
  policy_statements = [{
    Effect   = "Allow"
    Action   = ["dynamodb:GetItem", "dynamodb:Query"]
    Resource = aws_dynamodb_table.main.arn
  }]
}
