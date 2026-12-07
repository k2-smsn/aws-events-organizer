# MEDIA IMAGES
# Org logos and event covers live in a private media bucket behind their own CloudFront distribution. The browser posts
# the file straight to incoming/ in the bucket with a form signed by create-image-upload, so the file never passes the
# API. finish-image-upload checks the file, copies it to media/, deletes the upload and saves the key on the item.
# Anyone with the address reads media/ through CloudFront, which caches each image for a year and asks S3 only on a
# cache miss.
# This is a second distribution and not a second origin on the web one, because the web distribution answers a
# missing file with index.html for the single page app. A missing image must stay a plain error.

resource "aws_s3_bucket" "media" {
  bucket = "org-events-media-dev-${data.aws_caller_identity.current.account_id}"
}

# Block every kind of public access. Images are read only through CloudFront, and uploads need a signed form.
resource "aws_s3_bucket_public_access_block" "media" {
  bucket                  = aws_s3_bucket.media.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# An upload that is never finished, after a closed tab or a refused file that could not be deleted, is removed after
# 1 day. S3 runs lifecycle rules once a day, so such a file can stay up to about 2 days.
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

# The browser posts the upload form straight to the bucket, so the bucket must allow the web app's origins through
# CORS. Only POST, because reading images goes through CloudFront.
resource "aws_s3_bucket_cors_configuration" "media" {
  bucket = aws_s3_bucket.media.id

  cors_rule {
    allowed_methods = ["POST"]
    allowed_origins = ["http://localhost:5173", "https://${aws_cloudfront_distribution.web.domain_name}"]
    allowed_headers = ["*"]
    max_age_seconds = 3600
  }
}

# Origin Access Control. CloudFront signs its requests to the media bucket with SigV4, like the web distribution does.
resource "aws_cloudfront_origin_access_control" "media" {
  name                              = "org-events-media-dev"
  description                       = "CloudFront signs its requests to the private media bucket"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# No custom error responses on purpose. A missing image is a 403 from S3, passed on as it is.
# The managed CachingOptimized policy honours each object's Cache-Control, and finish-image-upload stores every image
# with public, max-age=31536000, immutable. A media key never gets new content, because a new image gets a new id.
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

# Only this distribution may read, and only media/, so an unchecked upload in incoming/ can never be served.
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
