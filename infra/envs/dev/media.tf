# Step 11: uploaded images (org logos; event covers in 11b) in a PRIVATE media bucket behind its OWN CloudFront distribution.
#
# What happens with a logo:
#   browser --signed POST form--> S3 incoming/<id>          (create-image-upload signs the form; the file never passes our API)
#   finish-image-upload: checks the file, copies it to media/<id>, deletes incoming/<id>, saves logoKey
#   anyone --GET https://<media domain>/media/<id>--> CloudFront (cached for a year) --> S3, only on a cache miss
# A second distribution (not a second origin on the web one) because the web distribution answers a missing file with
# index.html (its single-page-app error rules): a missing image must stay a plain error.

resource "aws_s3_bucket" "media" {
  bucket = "org-events-media-dev-${data.aws_caller_identity.current.account_id}"
}

# Block every kind of public access: images are read only through CloudFront, uploads only with a signed form.
resource "aws_s3_bucket_public_access_block" "media" {
  bucket                  = aws_s3_bucket.media.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# An upload that is never finished (closed tab, refused file that could not be deleted) is removed after 1 day.
# S3 runs lifecycle rules once a day, so such a file can stay up to about 2 days.
resource "aws_s3_bucket_lifecycle_configuration" "media" {
  bucket = aws_s3_bucket.media.id

  rule {
    id     = "expire-unfinished-uploads"
    status = "Enabled"

    filter {
      prefix = "incoming/"
    }

    expiration {
      days = 1
    }
  }
}

# The browser posts the upload form straight to the bucket, so the bucket must allow the web app's origins (CORS).
# Only POST: reading images goes through CloudFront, not the bucket.
resource "aws_s3_bucket_cors_configuration" "media" {
  bucket = aws_s3_bucket.media.id

  cors_rule {
    allowed_methods = ["POST"]
    allowed_origins = ["http://localhost:5173", "https://${aws_cloudfront_distribution.web.domain_name}"]
    allowed_headers = ["*"]
    max_age_seconds = 3600
  }
}

# Origin Access Control: CloudFront signs its requests to the media bucket (SigV4), like the web distribution does.
resource "aws_cloudfront_origin_access_control" "media" {
  name                              = "org-events-media-dev"
  description                       = "CloudFront signs its requests to the private media bucket"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# No custom error responses on purpose (a missing image is a 403 from S3, passed on as is).
# Caching: the managed CachingOptimized policy honours each object's Cache-Control, and finish-image-upload stores every
# image with "public, max-age=31536000, immutable": a media key never gets new content (a new image gets a new id).
resource "aws_cloudfront_distribution" "media" {
  enabled         = true
  is_ipv6_enabled = true
  comment         = "org-events media (dev)"
  price_class     = "PriceClass_All"

  origin {
    domain_name              = aws_s3_bucket.media.bucket_regional_domain_name
    origin_id                = "media-bucket"
    origin_access_control_id = aws_cloudfront_origin_access_control.media.id
  }

  default_cache_behavior {
    target_origin_id           = "media-bucket"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = true
    cache_policy_id            = data.aws_cloudfront_cache_policy.optimized.id
    response_headers_policy_id = data.aws_cloudfront_response_headers_policy.security.id
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = true
  }
}

# Lets ONLY this distribution read, and only media/: an unchecked upload in incoming/ can never be served.
resource "aws_s3_bucket_policy" "media" {
  bucket = aws_s3_bucket.media.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "AllowReadOfCheckedImagesFromThisDistributionOnly"
      Effect    = "Allow"
      Principal = { Service = "cloudfront.amazonaws.com" }
      Action    = "s3:GetObject"
      Resource  = "${aws_s3_bucket.media.arn}/media/*"
      Condition = {
        StringEquals = { "AWS:SourceArn" = aws_cloudfront_distribution.media.arn }
      }
    }]
  })

  depends_on = [aws_s3_bucket_public_access_block.media]
}

locals {
  media_url = "https://${aws_cloudfront_distribution.media.domain_name}"
}
