module "mark_notifications_read" {
  source  = "../../modules/lambda"
  handler = "mark-notifications-read"

  api = local.api
  routes = {
    mark_notifications_read = { route_key = "POST /me/notifications/read" }
  }

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
  }

  policy_statements = [
    {
      # UpdateItem sets readAt on the caller's own notes. Query lets mark all read the newest notes first, the same range
      # the list reads.
      Effect   = "Allow"
      Action   = ["dynamodb:Query", "dynamodb:UpdateItem"]
      Resource = aws_dynamodb_table.main.arn
    },
  ]
}
