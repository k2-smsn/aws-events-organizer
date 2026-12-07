# QR SIGNING KEY
# get-ticket-qr signs a ticket's QR code and check-in checks a scanned one. The signing key is an SSM SecureString made
# by a local script from random bytes. It is never in Terraform, so never in the state file, and only the functions
# that sign or check codes may read it. ssm_param_arn_prefix is defined in payments_paymongo.tf.

locals {
  qr_signing_key_param = "/org-events/dev/qr-signing-key"
}
