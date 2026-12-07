module "list_members" {
  source  = "../../modules/lambda"
  handler = "list-members"

  api = local.api
  routes = {
    list_members = { route_key = "GET /orgs/{orgId}/members" }
  }

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
  }

  # GetItem checks the permission, Query lists the members.
  policy_statements = [{
    Effect   = "Allow"
    Action   = ["dynamodb:GetItem", "dynamodb:Query"]
    Resource = aws_dynamodb_table.main.arn
  }]
}
