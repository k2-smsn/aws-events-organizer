# IMAGE UPLOAD FORM
# POST /orgs/{orgId}/logo/upload-url, for the Director or org.settings.edit, and the event cover route, for
# events.manage, return a signed S3 POST form for one upload under incoming/, valid 5 minutes. The form is signed with
# this function's role credentials, so the browser's upload is allowed by this role's s3:PutObject. The media bucket is
# in images_media.tf.

module "create_image_upload" {
  source  = "../../modules/lambda"
  handler = "create-image-upload"

  api = local.api
  routes = {
    create_logo_upload  = { route_key = "POST /orgs/{orgId}/logo/upload-url" }
    create_cover_upload = { route_key = "POST /orgs/{orgId}/events/{eventId}/cover/upload-url" }
  }

  environment = {
    TABLE_NAME   = aws_dynamodb_table.main.name
    MEDIA_BUCKET = aws_s3_bucket.media.id
  }

  policy_statements = [
    {
      # The permission check reads the caller's membership and role. Reading the org or the event first refuses a form for
      # an image that could never be saved.
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem"]
      Resource = aws_dynamodb_table.main.arn
    },
    {
      # The browser's upload, made with this role's signature, only into incoming/. The form pins the exact key.
      Effect   = "Allow"
      Action   = ["s3:PutObject"]
      Resource = "${aws_s3_bucket.media.arn}/incoming/*"
    },
  ]
}
