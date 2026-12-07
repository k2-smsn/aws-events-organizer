# MY PAYMENTS
# GET /me/payments lists the caller's own payments for tickets and membership fees, newest first.

module "list_my_payments" {
  source  = "../../modules/lambda"
  handler = "list-my-payments"

  api = local.api
  routes = {
    list_my_payments = { route_key = "GET /me/payments" }
  }

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
  }

  policy_statements = [
    {
      # Query on GSI3 reads the caller's own payment history. The key always comes from the caller's token.
      Effect   = "Allow"
      Action   = ["dynamodb:Query"]
      Resource = "${aws_dynamodb_table.main.arn}/index/GSI3"
    },
    {
      # BatchGetItem reads the titles of the page's events and the names of its orgs.
      Effect   = "Allow"
      Action   = ["dynamodb:BatchGetItem"]
      Resource = aws_dynamodb_table.main.arn
    },
  ]
}
