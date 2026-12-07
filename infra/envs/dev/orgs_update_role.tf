module "update_role" {
  source  = "../../modules/lambda"
  handler = "update-role"

  api = local.api
  routes = {
    update_role = { route_key = "PATCH /orgs/{orgId}/roles/{roleId}" }
  }

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
  }

  # GetItem checks the permission and reads the role. UpdateItem, PutItem and DeleteItem are the three kinds of
  # operation the transaction can contain.
  policy_statements = [{
    Effect   = "Allow"
    Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:PutItem", "dynamodb:DeleteItem"]
    Resource = aws_dynamodb_table.main.arn
  }]
}
