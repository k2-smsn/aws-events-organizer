module "set_director" {
  source  = "../../modules/lambda"
  handler = "set-director"

  api = local.api
  routes = {
    set_director = { route_key = "PUT /orgs/{orgId}/director" }
  }

  environment = {
    TABLE_NAME   = aws_dynamodb_table.main.name
    USER_POOL_ID = aws_cognito_user_pool.main.id
  }

  # Table access, where the transaction needs UpdateItem and the reads need GetItem, and the Cognito user lookup, limited
  # to this one user pool.
  policy_statements = [
    {
      # PutItem is the activity log entry, written inside the same transaction.
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:PutItem"]
      Resource = aws_dynamodb_table.main.arn
    },
    {
      Effect   = "Allow"
      Action   = "cognito-idp:AdminGetUser"
      Resource = aws_cognito_user_pool.main.arn
    }
  ]
}
