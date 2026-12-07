output "api_url" {
  value = aws_apigatewayv2_api.main.api_endpoint
}

output "user_pool_id" {
  value = aws_cognito_user_pool.main.id
}

output "app_client_id" {
  value = aws_cognito_user_pool_client.web.id
}

output "table_name" {
  value = aws_dynamodb_table.main.name
}

output "table_arn" {
  value = aws_dynamodb_table.main.arn
}

output "web_url" {
  value = "https://${aws_cloudfront_distribution.web.domain_name}"
}

output "web_bucket" {
  value = aws_s3_bucket.web.id
}

output "web_distribution_id" {
  value = aws_cloudfront_distribution.web.id
}

output "paymongo_webhook_url" {
  value = "${aws_apigatewayv2_api.main.api_endpoint}/webhooks/paymongo"
}

output "refunds_queue_url" {
  value = aws_sqs_queue.refunds.url
}

output "refunds_dlq_url" {
  value = aws_sqs_queue.refunds_dlq.url
}

output "media_url" {
  value = local.media_url
}

output "media_bucket" {
  value = aws_s3_bucket.media.id
}
