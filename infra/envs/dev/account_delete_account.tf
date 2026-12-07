# DELETE ACCOUNT
# DELETE /me lets a user delete their own account, and DELETE /users/{email} lets the global admin delete someone else's.
# One function serves both routes and decides by the route key. The handler checks the admin group from the token.
# It refuses while money can still move, for a Director, for an admin and for the demo accounts. Otherwise the profile
# becomes a tombstone named Deleted user with no email, holds are released, upcoming free tickets are cancelled, all
# tickets and memberships are deleted with one log entry per org, the rest of the user's partition is deleted, and the
# Cognito user goes last. Payments and log entries are kept.
# The timeout is 15 seconds because one account can have many tickets and memberships, each its own write.
module "delete_account" {
  source  = "../../modules/lambda"
  handler = "delete-account"
  timeout = 15

  api = local.api
  routes = {
    delete_me   = { route_key = "DELETE /me" }
    delete_user = { route_key = "DELETE /users/{email}" }
  }

  environment = {
    TABLE_NAME   = aws_dynamodb_table.main.name
    USER_POOL_ID = aws_cognito_user_pool.main.id
  }

  policy_statements = [
    {
      # GetItem reads the profile, each ticket, event, membership and fee payment again before deciding, and the org and
      # admin names. Query reads the user's own partition and the event tiers for the sold out flag. PutItem writes the
      # tombstone, the log entries and the note of a free cancel. UpdateItem changes tier counters, the cancelled ticket and
      # the sold out flag. DeleteItem removes tickets, holds and memberships. ConditionCheckItem is the event check of a
      # free cancel. BatchWriteItem deletes the rest of the user's partition, such as notes and payment limit counters.
      Effect = "Allow"
      Action = [
        "dynamodb:GetItem",
        "dynamodb:Query",
        "dynamodb:PutItem",
        "dynamodb:UpdateItem",
        "dynamodb:DeleteItem",
        "dynamodb:ConditionCheckItem",
        "dynamodb:BatchWriteItem",
      ]
      Resource = aws_dynamodb_table.main.arn
    },
    {
      # GSI1 lists the user's memberships and tickets. GSI3 lists the user's payments whose money arrived.
      Effect = "Allow"
      Action = ["dynamodb:Query"]
      Resource = [
        "${aws_dynamodb_table.main.arn}/index/GSI1",
        "${aws_dynamodb_table.main.arn}/index/GSI3",
      ]
    },
    {
      # The admin route finds the user by email and checks their groups. Both routes delete the Cognito user last.
      Effect   = "Allow"
      Action   = ["cognito-idp:AdminGetUser", "cognito-idp:AdminListGroupsForUser", "cognito-idp:AdminDeleteUser"]
      Resource = aws_cognito_user_pool.main.arn
    },
  ]
}
