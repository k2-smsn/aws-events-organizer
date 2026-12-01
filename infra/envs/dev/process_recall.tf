data "archive_file" "process_recall" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/process-recall.mjs"
  output_path = "${path.module}/build/process_recall.zip"
}

resource "aws_iam_role" "process_recall" {
  name = "org-events-process-recall-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "process_recall_logs" {
  role       = aws_iam_role.process_recall.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "process_recall" {
  name = "process-recall-access"
  role = aws_iam_role.process_recall.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # The event source mapping reads the stream with THIS role.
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
        # Query: all the tickets of the recalled event. GetItem: read one ticket again when it changed meanwhile.
        # UpdateItem: ticket (cancelled / refund_pending), a paid ticket's payment (flagged for a refund), tier counters and
        # the job item. DeleteItem: an unpaid hold
        # is deleted (its release is a transaction of a delete and an update; a transaction has no IAM action of its own).
        # GetItem also reads the event's title for the notes. PutItem: the student's "event recalled" note, an item of every
        # ticket's transaction (Step 10b).
        Effect = "Allow"
        Action = [
          "dynamodb:Query",
          "dynamodb:GetItem",
          "dynamodb:PutItem",
          "dynamodb:UpdateItem",
          "dynamodb:DeleteItem",
        ]
        Resource = aws_dynamodb_table.main.arn
      },
    ]
  })
}

resource "aws_lambda_function" "process_recall" {
  function_name    = "org-events-process-recall-dev"
  role             = aws_iam_role.process_recall.arn
  runtime          = "nodejs24.x"
  handler          = "process-recall.handler"
  filename         = data.archive_file.process_recall.output_path
  source_code_hash = data.archive_file.process_recall.output_base64sha256
  # 5 minutes: it handles one ticket after another (one small transaction each), so a large event takes a while.
  timeout     = 300
  memory_size = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}

# The second reader of the table stream (the first is release_expired_holds; two is the safe maximum per shard).
resource "aws_lambda_event_source_mapping" "process_recall" {
  event_source_arn  = aws_dynamodb_table.main.stream_arn
  function_name     = aws_lambda_function.process_recall.arn
  starting_position = "LATEST"
  batch_size        = 1

  function_response_types = ["ReportBatchItemFailures"]
  maximum_retry_attempts  = 3

  # Only the INSERTION of a recall job item (key starts with RECALL#) reaches the function. The filter matches on the
  # record's keys, which every stream record carries whatever the stream view type. A "prefix" rule means "starts with".
  filter_criteria {
    filter {
      pattern = jsonencode({
        eventName = ["INSERT"]
        dynamodb  = { Keys = { PK = { S = [{ prefix = "RECALL#" }] } } }
      })
    }
  }

  depends_on = [aws_iam_role_policy.process_recall]
}
