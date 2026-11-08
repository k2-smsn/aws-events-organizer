data "archive_file" "release_expired_holds" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/release-expired-holds.mjs"
  output_path = "${path.module}/build/release_expired_holds.zip"
}

resource "aws_iam_role" "release_expired_holds" {
  name = "org-events-release-expired-holds-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "release_expired_holds_logs" {
  role       = aws_iam_role.release_expired_holds.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "release_expired_holds" {
  name = "release-expired-holds-access"
  role = aws_iam_role.release_expired_holds.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # The event source mapping reads the stream with THIS role (Lambda polls the stream for us, on this
        # function's behalf). A stream has its own ARN under the table: .../table/<name>/stream/<label>.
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
        # The two items of the release transaction: PutItem (the "already released" marker) and
        # UpdateItem (tier taken - 1). A transaction has no IAM action of its own.
        Effect   = "Allow"
        Action   = ["dynamodb:PutItem", "dynamodb:UpdateItem"]
        Resource = aws_dynamodb_table.main.arn
      },
    ]
  })
}

resource "aws_lambda_function" "release_expired_holds" {
  function_name    = "org-events-release-expired-holds-dev"
  role             = aws_iam_role.release_expired_holds.arn
  runtime          = "nodejs24.x"
  handler          = "release-expired-holds.handler"
  filename         = data.archive_file.release_expired_holds.output_path
  source_code_hash = data.archive_file.release_expired_holds.output_base64sha256
  timeout          = 10
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}

# The event source mapping: a Lambda-managed poller that reads the table's stream and invokes the function with
# batches of records. There is no route and no permission resource: Lambda calls the function itself.
resource "aws_lambda_event_source_mapping" "release_expired_holds" {
  event_source_arn  = aws_dynamodb_table.main.stream_arn
  function_name     = aws_lambda_function.release_expired_holds.arn
  starting_position = "LATEST" # only changes made from now on; nothing older matters
  batch_size        = 10

  # Failed records: report them one by one, retry at most 3 times, then drop (the default is to retry for up to a day
  # and block the whole shard meanwhile). Bisect splits a failing batch to isolate the bad record.
  function_response_types        = ["ReportBatchItemFailures"]
  maximum_retry_attempts         = 3
  bisect_batch_on_function_error = true

  # Only records of unpaid held tickets deleted by the TTL service reach the function; everything else
  # in the stream is dropped before any invocation (and is not billed as one).
  filter_criteria {
    filter {
      pattern = jsonencode({
        eventName    = ["REMOVE"]
        userIdentity = { type = ["Service"], principalId = ["dynamodb.amazonaws.com"] }
        dynamodb     = { OldImage = { status = { S = ["held"] } } }
      })
    }
  }

  # Nothing references the policy, so Terraform would create the mapping at the same time as the policy; the
  # mapping needs the stream permissions to exist first.
  depends_on = [aws_iam_role_policy.release_expired_holds]
}
