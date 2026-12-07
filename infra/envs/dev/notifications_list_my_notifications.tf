module "list_my_notifications" {
  source  = "../../modules/lambda"
  handler = "list-my-notifications"

  api = local.api
  routes = {
    list_my_notifications = { route_key = "GET /me/notifications" }
  }

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
  }

  policy_statements = [
    {
      # Query reads the caller's own notes in their user partition. Nothing else is read or written, and the key always
      # comes from the caller's token.
      Effect   = "Allow"
      Action   = ["dynamodb:Query"]
      Resource = aws_dynamodb_table.main.arn
    },
  ]
}
