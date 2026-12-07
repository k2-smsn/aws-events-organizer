# ORG ACTIVITY LOG
# GET /orgs/{orgId}/logs lists who did what in the org, newest first. It needs logs.view in that org, and the global
# admin gets no shortcut. Read only. The entries are written by the other handlers inside their own transactions, and
# no route edits or deletes them.
module "list_org_logs" {
  source  = "../../modules/lambda"
  handler = "list-org-logs"

  api = local.api
  routes = {
    list_org_logs = { route_key = "GET /orgs/{orgId}/logs" }
  }

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
  }

  policy_statements = [{
    # GetItem reads the caller's membership and role for the permission check. Query reads one page of the org's log
    # partition. Nothing else, this function cannot write.
    Effect   = "Allow"
    Action   = ["dynamodb:GetItem", "dynamodb:Query"]
    Resource = aws_dynamodb_table.main.arn
  }]
}
