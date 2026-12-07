module "list_org_events" {
  source  = "../../modules/lambda"
  handler = "list-org-events"

  api = local.api
  routes = {
    list_org_events = { route_key = "GET /orgs/{orgId}/events" }
  }

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
    MEDIA_URL  = local.media_url # the cover image address
  }

  policy_statements = [
    {
      # GSI1 lists the org's events by start time.
      Effect   = "Allow"
      Action   = ["dynamodb:Query"]
      Resource = "${aws_dynamodb_table.main.arn}/index/GSI1"
    },
    {
      # The org name, and the caller's membership and role for the permission check.
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem"]
      Resource = aws_dynamodb_table.main.arn
    }
  ]
}
