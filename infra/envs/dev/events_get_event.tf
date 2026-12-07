module "get_event" {
  source  = "../../modules/lambda"
  handler = "get-event"

  api = local.api
  routes = {
    get_event = { route_key = "GET /events/{eventId}" }
  }

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
    MEDIA_URL  = local.media_url # the cover image address
  }

  policy_statements = [
    {
      # The event, the org, and the caller's membership and role.
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem"]
      Resource = aws_dynamodb_table.main.arn
    },
    {
      # The event's tiers in the base table and its expired holds on the sparse GSI3.
      Effect   = "Allow"
      Action   = ["dynamodb:Query"]
      Resource = [aws_dynamodb_table.main.arn, "${aws_dynamodb_table.main.arn}/index/GSI3"]
    }
  ]
}
