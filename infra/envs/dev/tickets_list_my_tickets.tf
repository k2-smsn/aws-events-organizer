module "list_my_tickets" {
  source  = "../../modules/lambda"
  handler = "list-my-tickets"

  api = local.api
  routes = {
    list_my_tickets = { route_key = "GET /me/tickets" }
  }

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
  }

  policy_statements = [
    {
      # GSI1 holds the caller's tickets by event start.
      Effect   = "Allow"
      Action   = ["dynamodb:Query"]
      Resource = "${aws_dynamodb_table.main.arn}/index/GSI1"
    },
    {
      # One BatchGet of the page's events for title, place and tier names, and of the orgs for their names.
      Effect   = "Allow"
      Action   = ["dynamodb:BatchGetItem"]
      Resource = aws_dynamodb_table.main.arn
    },
  ]
}
