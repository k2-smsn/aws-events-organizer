# Static hosting for the web app (apps/web): a PRIVATE S3 bucket behind CloudFront.
#
# What happens on a request:
#   browser -> CloudFront (HTTPS, cached at an edge server near the viewer)
#           -> S3 bucket (private) only when CloudFront does not have the file cached yet
# The bucket is closed to everybody except this one CloudFront distribution (Origin Access Control).

# The bucket that holds the built files (index.html and assets/). The account id makes the name globally unique.
resource "aws_s3_bucket" "web" {
  bucket = "org-events-web-dev-${data.aws_caller_identity.current.account_id}"
}

# Block every kind of public access: files can only be read through CloudFront.
resource "aws_s3_bucket_public_access_block" "web" {
  bucket                  = aws_s3_bucket.web.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# Origin Access Control (OAC): CloudFront signs its requests to S3 (SigV4), so S3 can tell they come from CloudFront.
resource "aws_cloudfront_origin_access_control" "web" {
  name                              = "org-events-web-dev"
  description                       = "CloudFront signs its requests to the private web bucket"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# Two AWS-managed policies, looked up by name (data blocks read existing things; they are not created):
# caching rules (cache for a long time, honour the origin's Cache-Control, compress) and security response headers
# (HSTS, X-Content-Type-Options, X-Frame-Options, Referrer-Policy...).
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

  # Single-page app: a refresh on /tickets asks S3 for a file that does not exist. S3 answers 403 (CloudFront may not
  # list the bucket, so a missing file looks like "no permission"). Serve index.html instead and let React Router
  # show the right page. 404 is covered too. error_caching_min_ttl = 0: never cache these error answers.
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

  # The default *.cloudfront.net address comes with an AWS certificate (HTTPS). A custom domain would need its own.
  viewer_certificate {
    cloudfront_default_certificate = true
  }
}

# Lets ONLY this distribution read objects (the condition names its ARN). Nobody else, not even other CloudFront
# distributions, can read the bucket. Created after the public access block so the two do not race.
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
