# START MEMBERSHIP FEE CHECKOUT
# POST /orgs/{orgId}/membership/checkout lets an approved member ask PayMongo for the page that pays the org's
# membership fee. The shared parameter names and the mode are in payments_paymongo.tf.

module "start_membership_checkout" {
  source  = "../../modules/lambda"
  handler = "start-membership-checkout"
  # 15 seconds, one call to PayMongo with an 8 second limit inside the code plus a few DynamoDB reads and writes.
  timeout = 15

  api = local.api
  routes = {
    start_membership_checkout = { route_key = "POST /orgs/{orgId}/membership/checkout" }
  }

  environment = {
    TABLE_NAME                = aws_dynamodb_table.main.name
    PAYMONGO_SECRET_KEY_PARAM = local.paymongo_secret_key_param
    WEB_URL                   = "https://${aws_cloudfront_distribution.web.domain_name}"
  }

  policy_statements = [
    {
      # GetItem reads the member, org and payment. PutItem and UpdateItem are the new payment and the link on the member in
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
