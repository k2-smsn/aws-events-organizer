# Step 9: QR tickets and check-in.
#   GET  /events/{eventId}/tickets/qr  (signed-in student)  -> get_ticket_qr Lambda: the signed QR code of the caller's own ticket (9a)
#   POST /events/{eventId}/check-in    (checkin or manage)  -> check_in Lambda: scan a code and check the ticket in (9b)
# The signing key is an SSM SecureString created by C:\webDev\set-qr-key.ps1 (random bytes made on the dev machine, never in
# Terraform, so never in the state file, and never shown or sent anywhere). Only the Lambdas that sign or check codes may read it.
# ssm_param_arn_prefix is defined in paymongo.tf.

locals {
  qr_signing_key_param = "/org-events/dev/qr-signing-key"
}
