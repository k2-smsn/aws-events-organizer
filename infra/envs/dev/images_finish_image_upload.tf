# FINISH IMAGE UPLOAD
# POST /orgs/{orgId}/logo checks the uploaded file's real format and pixel size, copies it to media/, deletes the upload,
# saves logoKey with a conditional write, then deletes the previous logo. It is for the Director or org.settings.edit.
# POST /orgs/{orgId}/events/{eventId}/cover does the same for an event cover, for events.manage, and not for a recalled
# event. The media bucket is in images_media.tf.
# The timeout is 10 seconds because it reads up to 2 MiB from S3 and makes three more S3 calls and two DynamoDB calls.
module "finish_image_upload" {
  source  = "../../modules/lambda"
  handler = "finish-image-upload"
  timeout = 10

  api = local.api
  routes = {
    finish_logo_upload  = { route_key = "POST /orgs/{orgId}/logo" }
    finish_cover_upload = { route_key = "POST /orgs/{orgId}/events/{eventId}/cover" }
  }

  environment = {
    TABLE_NAME   = aws_dynamodb_table.main.name
    MEDIA_BUCKET = aws_s3_bucket.media.id
    MEDIA_URL    = local.media_url
  }

  policy_statements = [
    {
      # The permission check, reading the current logoKey or coverKey and the conditional write of the new key. PutItem is
      # the activity log entry, written inside the same transaction.
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:PutItem"]
      Resource = aws_dynamodb_table.main.arn
    },
    {
      # Read the upload, which is also the source of the copy, and delete it afterwards or when the file is refused.
      Effect   = "Allow"
      Action   = ["s3:GetObject", "s3:DeleteObject"]
      Resource = "${aws_s3_bucket.media.arn}/incoming/*"
    },
    {
      # Write the checked copy. Delete the previous image, or the new copy when the conditional write loses.
      Effect   = "Allow"
      Action   = ["s3:PutObject", "s3:DeleteObject"]
      Resource = "${aws_s3_bucket.media.arn}/media/*"
    },
    {
      # Lets S3 answer NoSuchKey for a missing upload. Without it a missing object looks like AccessDenied.
      Effect   = "Allow"
      Action   = ["s3:ListBucket"]
      Resource = aws_s3_bucket.media.arn
    },
  ]
}
