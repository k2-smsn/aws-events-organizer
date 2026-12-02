data "archive_file" "decide_membership" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/decide-membership.mjs"
  output_path = "${path.module}/build/decide_membership.zip"
}

resource "aws_iam_role" "decide_membership" {
  name = "org-events-decide-membership-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "decide_membership_logs" {
  role       = aws_iam_role.decide_membership.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "decide_membership" {
  name = "decide-membership-access"
  role = aws_iam_role.decide_membership.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      # GetItem: the org (its fee, its name for the note). UpdateItem + PutItem: the two items of the decision's transaction (the
      # member, and the student's inbox note, Step 10d); a transaction has no IAM action of its own.
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem"]
      Resource = aws_dynamodb_table.main.arn
    }]
  })
}

resource "aws_lambda_function" "decide_membership" {
  function_name    = "org-events-decide-membership-dev"
  role             = aws_iam_role.decide_membership.arn
  runtime          = "nodejs24.x"
  handler          = "decide-membership.handler"
  filename         = data.archive_file.decide_membership.output_path
  source_code_hash = data.archive_file.decide_membership.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}