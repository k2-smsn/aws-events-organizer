module "apply_to_org" {
  source  = "../../modules/lambda"
  handler = "apply-to-org"

  api = local.api
  routes = {
    apply_to_org = { route_key = "POST /orgs/{orgId}/apply" }
  }

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
  }

  policy_statements = [{
    # GetItem reads the org, the caller's profile and their current membership. An application after a rejection or a
    # removal replaces it and keeps its fee link. PutItem writes the pending application.
    Effect   = "Allow"
    Action   = ["dynamodb:GetItem", "dynamodb:PutItem"]
    Resource = aws_dynamodb_table.main.arn
  }]
}
