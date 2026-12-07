module "process_recall" {
  source  = "../../modules/lambda"
  handler = "process-recall"
  # 5 minutes, because it handles one ticket after another in one small transaction each, and a large event takes a while.
  timeout = 300

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
  }

  policy_statements = [
    {
      # The event source mapping reads the stream with this role.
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
      # Query reads all tickets of the recalled event, and GetItem reads one again when it changed meanwhile and reads the
      # event title for the notes. UpdateItem changes the ticket, the payment of a paid ticket that needs a refund, the tier
      # counters and the job item. DeleteItem removes an unpaid hold. PutItem writes the event recalled note inside each
      # ticket's transaction. A transaction has no IAM action of its own, so each of its actions is listed.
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
}

# The second reader of the table stream. The first is release_expired_holds, and two is the safe maximum per shard.
resource "aws_lambda_event_source_mapping" "process_recall" {
  event_source_arn  = aws_dynamodb_table.main.stream_arn
  function_name     = module.process_recall.function_arn
  starting_position = "LATEST"
  batch_size        = 1

  function_response_types = ["ReportBatchItemFailures"]
  maximum_retry_attempts  = 3

  # Only the insertion of a recall job item, a key that starts with RECALL#, reaches the function. The filter matches
  # the record's keys, which every stream record carries whatever the stream view type.
  filter_criteria {
    filter {
      pattern = jsonencode({
        eventName = ["INSERT"]
        dynamodb  = { Keys = { PK = { S = [{ prefix = "RECALL#" }] } } }
      })
    }
  }

  depends_on = [module.process_recall]
}
