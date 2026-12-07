module "list_events" {
  source  = "../../modules/lambda"
  handler = "list-events"

  api = local.api
  routes = {
    list_events = { route_key = "GET /events" }
  }

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
    MEDIA_URL  = local.media_url # the cover image address
  }

  policy_statements = [
    {
      # GSI2 lists the published events, and GSI1 finds the caller's memberships.
      Effect   = "Allow"
      Action   = ["dynamodb:Query"]
      Resource = ["${aws_dynamodb_table.main.arn}/index/GSI2", "${aws_dynamodb_table.main.arn}/index/GSI1"]
    },
    {
      # One BatchGet of the org items for the org names on the cards.
      Effect   = "Allow"
      Action   = ["dynamodb:BatchGetItem"]
      Resource = aws_dynamodb_table.main.arn
    }
  ]
}
