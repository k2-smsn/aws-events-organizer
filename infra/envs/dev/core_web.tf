# WEB HOSTING
# The built web app from apps/web lives in a private S3 bucket behind CloudFront. A browser asks CloudFront over HTTPS,
# and CloudFront answers from an edge cache near the viewer. It asks S3 only when it does not have the file yet. The
# bucket is closed to everybody except this one distribution, through Origin Access Control.

# The bucket that holds the built files. The account id makes the name globally unique.
resource "aws_s3_bucket" "web" {
  bucket = "org-events-web-dev-${data.aws_caller_identity.current.account_id}"
}

# Block every kind of public access. Files can only be read through CloudFront.
resource "aws_s3_bucket_public_access_block" "web" {
  bucket                  = aws_s3_bucket.web.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# Origin Access Control. CloudFront signs its requests to S3 with SigV4, so S3 can tell they come from CloudFront.
resource "aws_cloudfront_origin_access_control" "web" {
  name                              = "org-events-web-dev"
  description                       = "CloudFront signs its requests to the private web bucket"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# Two AWS managed policies, looked up by name. A data block reads something that exists and creates nothing. The
# caching policy caches for a long time, honours the origin's Cache-Control and compresses. The headers policy adds
# the security headers such as HSTS, X-Content-Type-Options, X-Frame-Options and Referrer-Policy.
data "aws_cloudfront_cache_policy" "optimized" {
  name = "Managed-CachingOptimized"
}

data "aws_cloudfront_response_headers_policy" "security" {
  name = "Managed-SecurityHeadersPolicy"
}

resource "aws_cloudfront_distribution" "web" {
  enabled             = true
  is_ipv6_enabled     = true
  comment             = "org-events web app (dev)"
  default_root_object = "index.html"
  price_class         = "PriceClass_All"

  origin {
    domain_name              = aws_s3_bucket.web.bucket_regional_domain_name
    origin_id                = "web-bucket"
    origin_access_control_id = aws_cloudfront_origin_access_control.web.id
  }

  default_cache_behavior {
    target_origin_id           = "web-bucket"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = true
    cache_policy_id            = data.aws_cloudfront_cache_policy.optimized.id
    response_headers_policy_id = data.aws_cloudfront_response_headers_policy.security.id
  }

  # A refresh on /tickets asks S3 for a file that does not exist. S3 answers 403 because CloudFront may not list the
  # bucket, so a missing file looks like a missing permission. CloudFront serves index.html instead and React Router
  # shows the right page. 404 is covered too. A minimum TTL of 0 means these answers are never cached.
  custom_error_response {
    error_code            = 403
    response_code         = 200
    response_page_path    = "/index.html"
    error_caching_min_ttl = 0
  }

  custom_error_response {
    error_code            = 404
    response_code         = 200
    response_page_path    = "/index.html"
    error_caching_min_ttl = 0
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  # The default cloudfront.net address comes with an AWS certificate for HTTPS. A custom domain would need its own.
  viewer_certificate {
    cloudfront_default_certificate = true
  }
}

# Only this distribution may read objects, because the condition names its ARN. Nobody else can read the bucket, not
# even another CloudFront distribution. Created after the public access block so the two do not race.
resource "aws_s3_bucket_policy" "web" {
  bucket = aws_s3_bucket.web.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "AllowReadFromThisDistributionOnly"
      Effect    = "Allow"
      Principal = { Service = "cloudfront.amazonaws.com" }
      Action    = "s3:GetObject"
      Resource  = "${aws_s3_bucket.web.arn}/*"
      Condition = {
        StringEquals = { "AWS:SourceArn" = aws_cloudfront_distribution.web.arn }
      }
    }]
  })

  depends_on = [aws_s3_bucket_public_access_block.web]
}
