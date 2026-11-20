# Step 8a: paying for a held ticket with PayMongo (test mode).
#   POST /events/{eventId}/tickets/checkout  (signed-in student)  -> start_checkout Lambda: asks PayMongo for a hosted page
#   POST /webhooks/paymongo                  (NO login, PayMongo)  -> paymongo_webhook Lambda: signature-checked, confirms the ticket
# The two secrets are SSM SecureStrings created by scripts\set-paymongo-secrets.ps1 (never in Terraform, so never in the state file).

locals {
  paymongo_secret_key_param     = "/org-events/dev/paymongo-secret-key"
  paymongo_webhook_secret_param = "/org-events/dev/paymongo-webhook-secret"
  ssm_param_arn_prefix          = "arn:aws:ssm:ap-southeast-2:${data.aws_caller_identity.current.account_id}:parameter"
  # "test" while PayMongo test keys are used. Switch to "live" only together with live keys (the webhook then checks the live signature).
  paymongo_mode = "test"
}
