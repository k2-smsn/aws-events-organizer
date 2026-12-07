# PAYMONGO
# Paying with PayMongo in test mode. POST /events/{eventId}/tickets/checkout asks PayMongo for a hosted checkout page,
# and POST /webhooks/paymongo, which PayMongo calls without a login, checks the signature and confirms the ticket.
# The two secrets are SSM SecureStrings made by a local script, never by Terraform, so they are never in the state file.

locals {
  paymongo_secret_key_param     = "/org-events/dev/paymongo-secret-key"
  paymongo_webhook_secret_param = "/org-events/dev/paymongo-webhook-secret"
  ssm_param_arn_prefix          = "arn:aws:ssm:ap-southeast-2:${data.aws_caller_identity.current.account_id}:parameter"
  # test while PayMongo test keys are used. Switch to live only together with live keys, because the webhook then checks the live signature.
  paymongo_mode = "test"
}
