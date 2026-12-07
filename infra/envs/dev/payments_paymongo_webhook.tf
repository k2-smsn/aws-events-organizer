# PAYMONGO WEBHOOK
# POST /webhooks/paymongo is called by PayMongo without a login. It checks the signature and turns a paid hold into a
# ticket. The shared parameter names and the mode are in payments_paymongo.tf.

module "paymongo_webhook" {
  source  = "../../modules/lambda"
  handler = "paymongo-webhook"
  timeout = 10

  api = local.api
  routes = {
    # No authorizer on purpose, because PayMongo cannot sign in. The function refuses every call without a valid Paymongo-Signature.
    paymongo_webhook = { route_key = "POST /webhooks/paymongo", public = true }
  }

  environment = {
    TABLE_NAME                    = aws_dynamodb_table.main.name
    PAYMONGO_WEBHOOK_SECRET_PARAM = local.paymongo_webhook_secret_param
    PAYMONGO_MODE                 = local.paymongo_mode
  }

  policy_statements = [
    {
      # GetItem reads the payment, the event title for the student's note and the student's name for the org's ledger.
      # UpdateItem and ConditionCheckItem are the items of the confirm transaction, the payment, ticket, tier and event check,
      # and the needs refund flag. PutItem writes the student's note and the org's ledger line in the same transactions, and
      # UpdateItem adds to the ledger totals. Query reads the tiers again for the sold out flag.
      Effect = "Allow"
      Action = [
        "dynamodb:GetItem",
        "dynamodb:Query",
        "dynamodb:PutItem",
        "dynamodb:UpdateItem",
        "dynamodb:ConditionCheckItem",
      ]
      Resource = aws_dynamodb_table.main.arn
    },
    {
      # Query on GSI2. A refund update names the payment by PayMongo's id, found through a lookup key.
      Effect   = "Allow"
      Action   = ["dynamodb:Query"]
      Resource = "${aws_dynamodb_table.main.arn}/index/GSI2"
    },
    {
      # Only the webhook signing secret.
      Effect   = "Allow"
      Action   = ["ssm:GetParameter"]
      Resource = "${local.ssm_param_arn_prefix}${local.paymongo_webhook_secret_param}"
    },
  ]
}
