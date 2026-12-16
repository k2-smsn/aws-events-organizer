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

# AWS managed policies, looked up by name. A data block reads something that exists and creates nothing. The caching
# policy caches for a long time, honours the origin's Cache-Control and compresses. The API path uses no cache at all
# and passes every viewer header except Host on to API Gateway, so the sign-in token arrives and API Gateway still
# sees its own host name.
data "aws_cloudfront_cache_policy" "optimized" {
  name = "Managed-CachingOptimized"
}

data "aws_cloudfront_cache_policy" "disabled" {
  name = "Managed-CachingDisabled"
}

data "aws_cloudfront_origin_request_policy" "all_viewer_except_host" {
  name = "Managed-AllViewerExceptHostHeader"
}

# SECURITY HEADERS
# The web app's own headers policy. The Content-Security-Policy tells the browser where the page may load anything from,
# so a script that somehow got into the page could neither run nor send a sign-in token elsewhere. Scripts come only
# from the site itself, plus the one small inline script in apps/web/index.html that sets dark mode before the page
# draws, allowed by its hash. A test in apps/web/tests/theme.test.ts fails when that script changes and this hash does
# not. Calls go only to the site (the API lives under /api), Cognito for sign-in and the media bucket for image uploads.
# Images may also come from the media distribution, and data and blob addresses cover QR codes and resized photos. The
# QR scanner runs a worker from a blob address. No other site may show the app in a frame, and any http address the page
# might still name is fetched over https instead.
locals {
  web_csp = join("; ", [
    "default-src 'self'",
    "script-src 'self' 'sha256-xae9lbOfS0rcOudM7AdrU6jtUPWMpBYmE4JOAYAMYkU='",
    "style-src 'self'",
    "img-src 'self' data: blob: https://${aws_cloudfront_distribution.media.domain_name}",
    "font-src 'self'",
    "connect-src 'self' https://cognito-idp.ap-southeast-2.amazonaws.com https://${aws_s3_bucket.media.id}.s3.ap-southeast-2.amazonaws.com",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "upgrade-insecure-requests",
  ])
}

resource "aws_cloudfront_response_headers_policy" "web" {
  name    = "org-events-web-dev"
  comment = "Security headers of the web app, including its Content-Security-Policy"

  security_headers_config {
    content_security_policy {
      content_security_policy = local.web_csp
      override                = true
    }
    frame_options {
      frame_option = "DENY"
      override     = true
    }
    strict_transport_security {
      access_control_max_age_sec = 31536000
      override                   = true
    }
    content_type_options {
      override = true
    }
    referrer_policy {
      referrer_policy = "strict-origin-when-cross-origin"
      override        = true
    }
    # The old XSS filter of some browsers could itself be abused, so it is turned off. The policy above replaces it.
    xss_protection {
      protection = false
      override   = true
    }
  }

  # The camera is for the scan page of this site only. Nothing may use the microphone or the location. A window this site
  # opens to another site, or another site's window that opens this one, cannot reach into it (Cross-Origin-Opener-Policy).
  custom_headers_config {
    items {
      header   = "Permissions-Policy"
      value    = "camera=(self), microphone=(), geolocation=()"
      override = true
    }
    items {
      header   = "Cross-Origin-Opener-Policy"
      value    = "same-origin"
      override = true
    }
  }

  # S3 names itself and its encryption in every answer. A visitor needs neither, and CloudFront answers with its own
  # Server header instead.
  remove_headers_config {
    items {
      header = "Server"
    }
    items {
      header = "x-amz-server-side-encryption"
    }
  }
}

# ADDRESS FUNCTIONS
# Two small CloudFront Functions run at the edge before the cache is asked. The app function sends every address
# without a dot in its last part, such as /tickets or /orgs/abc, to index.html, and React Router shows the right page.
# A real file such as /assets/index-abc.js passes unchanged, and a file that does not exist gets a plain error instead
# of the app page. Error page rules are not used, because they apply to the whole distribution and would turn the API's
# own 403 and 404 answers into the app page.
resource "aws_cloudfront_function" "app_routes" {
  name    = "org-events-app-routes-dev"
  runtime = "cloudfront-js-2.0"
  comment = "Sends app routes such as /tickets to index.html"
  publish = true
  code    = <<-EOT
    function handler(event) {
      var request = event.request;
      var last = request.uri.substring(request.uri.lastIndexOf("/") + 1);
      if (last.indexOf(".") === -1) request.uri = "/index.html";
      return request;
    }
  EOT
}

# The API function takes /api off the front, so /api/me reaches API Gateway as /me.
resource "aws_cloudfront_function" "api_prefix" {
  name    = "org-events-api-prefix-dev"
  runtime = "cloudfront-js-2.0"
  comment = "Removes the /api prefix before the request reaches API Gateway"
  publish = true
  code    = <<-EOT
    function handler(event) {
      var request = event.request;
      request.uri = request.uri.substring(4) || "/";
      return request;
    }
  EOT
}

resource "aws_cloudfront_distribution" "web" {
  enabled             = true
  is_ipv6_enabled     = true
  http_version        = "http2and3"
  comment             = "org-events web app (dev)"
  default_root_object = "index.html"
  price_class         = "PriceClass_All"

  origin {
    domain_name              = aws_s3_bucket.web.bucket_regional_domain_name
    origin_id                = "web-bucket"
    origin_access_control_id = aws_cloudfront_origin_access_control.web.id
  }

  # The API, under the site's own address. The browser then calls the same site it loaded the app from, so it sends no
  # CORS preflight and reuses the connection it already has to the nearest edge. CloudFront keeps its own warm
  # connections to API Gateway. The PayMongo webhook keeps using the API's direct address.
  origin {
    domain_name = trimprefix(aws_apigatewayv2_api.main.api_endpoint, "https://")
    origin_id   = "api"

    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "https-only"
      origin_ssl_protocols   = ["TLSv1.2"]
    }
  }

  default_cache_behavior {
    target_origin_id           = "web-bucket"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = true
    cache_policy_id            = data.aws_cloudfront_cache_policy.optimized.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.web.id

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.app_routes.arn
    }
  }

  # Every API call goes straight through and is never cached. The API stage's throttle still applies.
  ordered_cache_behavior {
    path_pattern               = "/api/*"
    target_origin_id           = "api"
    viewer_protocol_policy     = "https-only"
    allowed_methods            = ["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT"]
    cached_methods             = ["GET", "HEAD"]
    cache_policy_id            = data.aws_cloudfront_cache_policy.disabled.id
    origin_request_policy_id   = data.aws_cloudfront_origin_request_policy.all_viewer_except_host.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.web.id

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.api_prefix.arn
    }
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

# HTTPS ONLY
# S3 refuses every request to the bucket that is not made over HTTPS, even a correctly signed one. CloudFront, the
# deploy script and the Lambdas all use HTTPS already. The media bucket has the same statement.
locals {
  https_only_web = {
    Sid       = "DenyRequestsWithoutHttps"
    Effect    = "Deny"
    Principal = "*"
    Action    = "s3:*"
    Resource  = [aws_s3_bucket.web.arn, "${aws_s3_bucket.web.arn}/*"]
    Condition = { Bool = { "aws:SecureTransport" = "false" } }
  }
}

# Only this distribution may read objects, because the condition names its ARN. Nobody else can read the bucket, not
# even another CloudFront distribution. Created after the public access block so the two do not race.
resource "aws_s3_bucket_policy" "web" {
  bucket = aws_s3_bucket.web.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [local.https_only_web, {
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
