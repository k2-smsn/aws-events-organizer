# CHECK IN
# POST /events/{eventId}/check-in lets an officer with events.checkin or events.manage scan a ticket's QR code and check
# the ticket in. One transaction updates the ticket and the tier's checkedIn counter and checks that the event is still
# published. The key's parameter name is in tickets_qr.tf.

module "check_in" {
  source  = "../../modules/lambda"
  handler = "check-in"

  api = local.api
  routes = {
    check_in = { route_key = "POST /events/{eventId}/check-in" }
  }

  environment = {
    TABLE_NAME   = aws_dynamodb_table.main.name
    QR_KEY_PARAM = local.qr_signing_key_param
  }

  policy_statements = [
    {
      # Reads the event, the ticket, and the scanner's membership and role for the permission check.
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem"]
      Resource = aws_dynamodb_table.main.arn
    },
    {
      # The check in transaction writes the ticket and the tier's checkedIn counter. A transaction has no IAM action of its
      # own, so each item is allowed by the action it uses.
      Effect   = "Allow"
      Action   = ["dynamodb:UpdateItem"]
      Resource = aws_dynamodb_table.main.arn
    },
    {
      # It also checks the event item without writing it, to see that the event is still published.
      Effect   = "Allow"
      Action   = ["dynamodb:ConditionCheckItem"]
      Resource = aws_dynamodb_table.main.arn
    },
    {
      # Only the QR signing key, decrypted with the AWS managed SSM key, to check a scanned code's signature.
      Effect   = "Allow"
      Action   = ["ssm:GetParameter"]
      Resource = "${local.ssm_param_arn_prefix}${local.qr_signing_key_param}"
    },
  ]
}
