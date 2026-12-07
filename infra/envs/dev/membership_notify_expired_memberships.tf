# MEMBERSHIP ENDED NOTES
# Every hour it finds the orgs whose membership term has ended, through the sparse GSI3 that update-org fills with the
# term end, and gives everyone who was a member at the end a membership ended note. That is every approved member of a
# free term and the payers of a paid one. Each note is one transaction that marks the member as told, checks that the
# org still runs that term and writes the note, so a rerun never writes a second one. Then the org leaves the index.
# It is not a reader of the table stream and uses no queue.

module "notify_expired_memberships" {
  source  = "../../modules/lambda"
  handler = "notify-expired-memberships"
  timeout = 60

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
  }

  policy_statements = [
    {
      # Query reads the orgs whose term has ended through GSI3. A query on an index needs the index's own ARN.
      Effect   = "Allow"
      Action   = ["dynamodb:Query"]
      Resource = "${aws_dynamodb_table.main.arn}/index/GSI3"
    },
    {
      # Query reads one org's members. UpdateItem, ConditionCheckItem and PutItem are the three items of a note's transaction,
      # marking the member, checking the org and writing the note. UpdateItem also takes the org off the index when its
      # notes are done.
      Effect   = "Allow"
      Action   = ["dynamodb:Query", "dynamodb:UpdateItem", "dynamodb:ConditionCheckItem", "dynamodb:PutItem"]
      Resource = aws_dynamodb_table.main.arn
    },
  ]
}

# SCHEDULE
# EventBridge Scheduler calls the function with this role. The free tier is 14 million calls a month and this uses about 720.
resource "aws_iam_role" "notify_expired_memberships_schedule" {
  name = "org-events-notify-expired-memberships-schedule-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "scheduler.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy" "notify_expired_memberships_schedule" {
  name = "invoke-notify-expired-memberships"
  role = aws_iam_role.notify_expired_memberships_schedule.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["lambda:InvokeFunction"]
      Resource = module.notify_expired_memberships.function_arn
    }]
  })
}

resource "aws_scheduler_schedule" "notify_expired_memberships" {
  name                = "org-events-notify-expired-memberships-dev"
  schedule_expression = "rate(1 hour)"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = module.notify_expired_memberships.function_arn
    role_arn = aws_iam_role.notify_expired_memberships_schedule.arn
  }

  depends_on = [aws_iam_role_policy.notify_expired_memberships_schedule]
}
