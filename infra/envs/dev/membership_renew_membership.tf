# RENEW MEMBERSHIP
# POST /orgs/{orgId}/membership/renew lets an approved member rejoin the org's new free term. Nobody is carried into a
# new term. In a term with a fee, paying does the same, see membership_start_membership_checkout.tf.

module "renew_membership" {
  source  = "../../modules/lambda"
  handler = "renew-membership"

  api = local.api
  routes = {
    renew_membership = { route_key = "POST /orgs/{orgId}/membership/renew" }
  }

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
  }

  policy_statements = [
    {
      # GetItem reads the caller's membership and the org for its fee and term. UpdateItem and ConditionCheckItem are the two
      # items of the renew transaction, the member joining the term and the check of the org.
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:ConditionCheckItem"]
      Resource = aws_dynamodb_table.main.arn
    },
  ]
}
