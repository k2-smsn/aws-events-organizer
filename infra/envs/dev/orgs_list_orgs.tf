module "list_orgs" {
  source  = "../../modules/lambda"
  handler = "list-orgs"

  api = local.api
  routes = {
    list_orgs = { route_key = "GET /orgs" }
  }

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
    MEDIA_URL  = local.media_url # the logo address in the org list
  }

  policy_statements = [{
    Effect = "Allow"
    Action = ["dynamodb:Query"]
    # GSI2 lists all orgs, and GSI1 finds the caller's memberships.
    Resource = [
      "${aws_dynamodb_table.main.arn}/index/GSI2",
      "${aws_dynamodb_table.main.arn}/index/GSI1"
    ]
  }]
}
