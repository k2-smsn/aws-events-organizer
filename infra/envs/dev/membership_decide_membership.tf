module "decide_membership" {
  source  = "../../modules/lambda"
  handler = "decide-membership"

  api = local.api
  routes = {
    decide_membership = { route_key = "PATCH /orgs/{orgId}/members/{userId}" }
  }

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
  }

  policy_statements = [{
    # GetItem reads the org for its fee and its name for the note. UpdateItem and PutItem are the two items of the
    # decision's transaction, the member and the student's note. A transaction has no IAM action of its own.
    Effect   = "Allow"
    Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem"]
    Resource = aws_dynamodb_table.main.arn
  }]
}
