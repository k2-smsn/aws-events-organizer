# ORG MONEY LEDGER
# GET /orgs/{orgId}/money shows the org's totals in, out and net, and the lines, each sale or fee that came in and each
# refund that went out with its cause, newest first. Officers only, meaning the Director or any role with a
# permission, and the global admin gets no shortcut. Read only. The lines are written by the payment webhook and the
# refund worker inside the transactions that move the money.
module "list_org_money" {
  source  = "../../modules/lambda"
  handler = "list-org-money"

  api = local.api
  routes = {
    list_org_money = { route_key = "GET /orgs/{orgId}/money" }
  }

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
  }

  policy_statements = [{
    # GetItem reads the caller's membership and role for the permission check and the org's ledger totals. Query reads one
    # page of ledger lines. Nothing else, this function cannot write.
    Effect   = "Allow"
    Action   = ["dynamodb:GetItem", "dynamodb:Query"]
    Resource = aws_dynamodb_table.main.arn
  }]
}
