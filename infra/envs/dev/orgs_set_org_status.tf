# DEACTIVATE AND REACTIVATE AN ORG
# POST /orgs/{orgId}/deactivate and POST /orgs/{orgId}/reactivate are for the global admin only, checked in the handler
# from the token's groups. One function serves both routes and decides by the route key. Deactivating freezes the org
# for officers, then recalls every upcoming published event with the normal recall. Its job item wakes process-recall
# through the stream, which refunds the tickets and sends the notes.

module "set_org_status" {
  source  = "../../modules/lambda"
  handler = "set-org-status"

  api = local.api
  routes = {
    deactivate_org = { route_key = "POST /orgs/{orgId}/deactivate" }
    reactivate_org = { route_key = "POST /orgs/{orgId}/reactivate" }
  }

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
  }

  policy_statements = [
    {
      # GetItem reads the org, each event again before its recall and the admin's name. UpdateItem changes the org's status
      # and each recalled event. PutItem writes the activity log entries and each recall's job item, all inside transactions.
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:PutItem"]
      Resource = aws_dynamodb_table.main.arn
    },
    {
      # The org's upcoming events, by start time.
      Effect   = "Allow"
      Action   = ["dynamodb:Query"]
      Resource = "${aws_dynamodb_table.main.arn}/index/GSI1"
    },
  ]
}
