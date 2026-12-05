data "archive_file" "remove_member_role" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/remove-member-role.mjs"
  output_path = "${path.module}/build/remove_member_role.zip"
}

resource "aws_iam_role" "remove_member_role" {
  name = "org-events-remove-member-role-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "remove_member_role_logs" {
  role       = aws_iam_role.remove_member_role.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# GetItem for the permission check and the membership read, UpdateItem to remove the role.
resource "aws_iam_role_policy" "remove_member_role" {
  name = "remove-member-role-access"
  role = aws_iam_role.remove_member_role.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      # PutItem: the activity log entry (Step 12b), an extra item of the change's own transaction.
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:PutItem"]
      Resource = aws_dynamodb_table.main.arn
    }]
  })
}

resource "aws_lambda_function" "remove_member_role" {
  function_name    = "org-events-remove-member-role-dev"
  role             = aws_iam_role.remove_member_role.arn
  runtime          = "nodejs24.x"
  handler          = "remove-member-role.handler"
  filename         = data.archive_file.remove_member_role.output_path
  source_code_hash = data.archive_file.remove_member_role.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}