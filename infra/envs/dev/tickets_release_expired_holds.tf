module "release_expired_holds" {
  source  = "../../modules/lambda"
  handler = "release-expired-holds"
  timeout = 10

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
  }

  policy_statements = [
    {
      # The event source mapping reads the stream with this role, because Lambda polls the stream on the function's behalf.
      # A stream has its own ARN under the table.
      Effect = "Allow"
      Action = [
        "dynamodb:GetRecords",
        "dynamodb:GetShardIterator",
        "dynamodb:DescribeStream",
        "dynamodb:ListStreams",
      ]
      Resource = "${aws_dynamodb_table.main.arn}/stream/*"
    },
    {
      # The two items of the release transaction, PutItem for the already released marker and UpdateItem to lower the tier's
      # taken count. A transaction has no IAM action of its own.
      Effect   = "Allow"
      Action   = ["dynamodb:PutItem", "dynamodb:UpdateItem"]
      Resource = aws_dynamodb_table.main.arn
    },
  ]
}

# STREAM READER
# A poller managed by Lambda reads the table's stream and calls the function with batches of records. There is no route
# and no permission resource, because Lambda calls the function itself.
resource "aws_lambda_event_source_mapping" "release_expired_holds" {
  event_source_arn  = aws_dynamodb_table.main.stream_arn
  function_name     = module.release_expired_holds.function_arn
  starting_position = "LATEST" # only changes made from now on matter
  batch_size        = 10

  # Report failed records one by one, retry at most 3 times, then drop them. The default retries for up to a day and
  # blocks the whole shard meanwhile. Bisect splits a failing batch to find the bad record.
  function_response_types        = ["ReportBatchItemFailures"]
  maximum_retry_attempts         = 3
  bisect_batch_on_function_error = true

  # Only records of unpaid held tickets deleted by the TTL service reach the function. Everything else in the stream is
  # dropped before any call and is not billed as one.
  filter_criteria {
    filter {
      pattern = jsonencode({
        eventName    = ["REMOVE"]
        userIdentity = { type = ["Service"], principalId = ["dynamodb.amazonaws.com"] }
        dynamodb     = { OldImage = { status = { S = ["held"] } } }
      })
    }
  }

  # Nothing references the policy, so Terraform would create the mapping at the same time as the policy. The mapping needs
  # the stream permissions to exist first.
  depends_on = [module.release_expired_holds]
}
