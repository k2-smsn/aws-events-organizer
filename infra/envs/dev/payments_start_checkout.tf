# START TICKET CHECKOUT
# POST /events/{eventId}/tickets/checkout lets a signed in student ask PayMongo for the hosted checkout page of a held
# ticket. The shared parameter names and the mode are in payments_paymongo.tf.

module "start_checkout" {
  source  = "../../modules/lambda"
  handler = "start-checkout"
  # 15 seconds, one call to PayMongo with an 8 second limit inside the code plus a few DynamoDB reads and writes.
  timeout = 15

  api = local.api
  routes = {
    start_checkout = { route_key = "POST /events/{eventId}/tickets/checkout" }
  }

  environment = {
    TABLE_NAME                = aws_dynamodb_table.main.name
    PAYMONGO_SECRET_KEY_PARAM = local.paymongo_secret_key_param
    WEB_URL                   = "https://${aws_cloudfront_distribution.web.domain_name}"
  }

  policy_statements = [
    {
      # GetItem reads the ticket, event and payment. PutItem and UpdateItem are the new payment and the link on the ticket in
      # the start transaction, and UpdateItem also saves the checkout page on the payment.
      Effect = "Allow"
      Action = [
        "dynamodb:GetItem",
        "dynamodb:PutItem",
        "dynamodb:UpdateItem",
      ]
      Resource = aws_dynamodb_table.main.arn
    },
    {
      # Only the PayMongo secret key, decrypted with the AWS managed SSM key.
      Effect   = "Allow"
      Action   = ["ssm:GetParameter"]
      Resource = "${local.ssm_param_arn_prefix}${local.paymongo_secret_key_param}"
    },
  ]
}
