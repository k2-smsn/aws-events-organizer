module "update_org" {
  source  = "../../modules/lambda"
  handler = "update-org"

  api = local.api
  routes = {
    update_org = { route_key = "PATCH /orgs/{orgId}" }
  }

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
    MEDIA_URL  = local.media_url # the logo address in the response
  }

  # GetItem checks the permission and reads the org. UpdateItem, PutItem and DeleteItem make up the rename transaction.
  policy_statements = [{
    Effect   = "Allow"
    Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:PutItem", "dynamodb:DeleteItem"]
    Resource = aws_dynamodb_table.main.arn
  }]
}
