# TICKET QR CODE
# GET /events/{eventId}/tickets/qr gives a signed in student the signed QR code of their own confirmed ticket. The key's
# parameter name is in tickets_qr.tf.

module "get_ticket_qr" {
  source  = "../../modules/lambda"
  handler = "get-ticket-qr"

  api = local.api
  routes = {
    get_ticket_qr = { route_key = "GET /events/{eventId}/tickets/qr" }
  }

  environment = {
    TABLE_NAME   = aws_dynamodb_table.main.name
    QR_KEY_PARAM = local.qr_signing_key_param
  }

  policy_statements = [
    {
      # Read only, the caller's ticket and the event.
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem"]
      Resource = aws_dynamodb_table.main.arn
    },
    {
      # Only the QR signing key, decrypted with the AWS managed SSM key.
      Effect   = "Allow"
      Action   = ["ssm:GetParameter"]
      Resource = "${local.ssm_param_arn_prefix}${local.qr_signing_key_param}"
    },
  ]
}
