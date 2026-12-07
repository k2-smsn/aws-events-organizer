module "delete_event" {
  source  = "../../modules/lambda"
  handler = "delete-event"

  api = local.api
  routes = {
    delete_event = { route_key = "DELETE /orgs/{orgId}/events/{eventId}" }
  }

  environment = {
    TABLE_NAME   = aws_dynamodb_table.main.name
    MEDIA_BUCKET = aws_s3_bucket.media.id # the cover file of a deleted draft
  }

  policy_statements = [
    {
      # GetItem checks the permission and reads the event. Query checks whether any ticket exists. DeleteItem is the
      # transaction, and PutItem is its activity log entry.
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:DeleteItem", "dynamodb:PutItem"]
      Resource = aws_dynamodb_table.main.arn
    },
    {
      # Delete the cover image file of the deleted draft. Only checked images live under media/.
      Effect   = "Allow"
      Action   = ["s3:DeleteObject"]
      Resource = "${aws_s3_bucket.media.arn}/media/*"
    },
  ]
}
