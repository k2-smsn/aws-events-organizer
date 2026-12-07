module "set_member_role" {
  source  = "../../modules/lambda"
  handler = "set-member-role"

  api = local.api
  routes = {
    set_member_role = { route_key = "PUT /orgs/{orgId}/members/{userId}/role" }
  }

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
  }

  # GetItem checks the permission and reads the membership and role, UpdateItem sets the role.
  policy_statements = [{
    # PutItem is the activity log entry, written inside the same transaction.
    Effect   = "Allow"
    Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:PutItem"]
    Resource = aws_dynamodb_table.main.arn
  }]
}
