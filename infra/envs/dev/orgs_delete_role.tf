module "delete_role" {
  source  = "../../modules/lambda"
  handler = "delete-role"

  api = local.api
  routes = {
    delete_role = { route_key = "DELETE /orgs/{orgId}/roles/{roleId}" }
  }

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
  }

  # GetItem checks the permission and reads the role, Query counts its holders, DeleteItem is the transaction.
  policy_statements = [{
    # PutItem is the activity log entry, written inside the same transaction.
    Effect   = "Allow"
    Action   = ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:DeleteItem", "dynamodb:PutItem"]
    Resource = aws_dynamodb_table.main.arn
  }]
}
