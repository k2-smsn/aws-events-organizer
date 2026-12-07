# REMOVE IMAGE
# DELETE /orgs/{orgId}/logo, for the Director or org.settings.edit, removes logoKey with a conditional write, then
# deletes the file. DELETE /orgs/{orgId}/events/{eventId}/cover does the same for an event cover, for events.manage,
# and is allowed on a recalled event too. The media bucket is in images_media.tf.

module "remove_image" {
  source  = "../../modules/lambda"
  handler = "remove-image"

  api = local.api
  routes = {
    remove_logo  = { route_key = "DELETE /orgs/{orgId}/logo" }
    remove_cover = { route_key = "DELETE /orgs/{orgId}/events/{eventId}/cover" }
  }

  environment = {
    TABLE_NAME   = aws_dynamodb_table.main.name
    MEDIA_BUCKET = aws_s3_bucket.media.id
  }

  policy_statements = [
    {
      # The permission check, reading the current logoKey or coverKey and the conditional removal. PutItem is the activity
      # log entry, written inside the same transaction.
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:PutItem"]
      Resource = aws_dynamodb_table.main.arn
    },
    {
      # Delete the removed image's file. Only checked images live under media/.
      Effect   = "Allow"
      Action   = ["s3:DeleteObject"]
      Resource = "${aws_s3_bucket.media.arn}/media/*"
    },
  ]
}
