data "archive_file" "list_orgs" {
  type        = "zip"
  source_file = "${path.module}/../../../services/api/dist/list-orgs.mjs"
  output_path = "${path.module}/build/list_orgs.zip"
}

resource "aws_iam_role" "list_orgs" {
  name = "org-events-list-orgs-dev"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "list_orgs_logs" {
  role       = aws_iam_role.list_orgs.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "list_orgs" {
  name = "list-orgs-access"
  role = aws_iam_role.list_orgs.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Action = ["dynamodb:Query"]
      # GSI2 lists all orgs; GSI1 finds the caller's memberships (for not-yet-open orgs).
      Resource = [
        "${aws_dynamodb_table.main.arn}/index/GSI2",
        "${aws_dynamodb_table.main.arn}/index/GSI1"
      ]
    }]
  })
}

resource "aws_lambda_function" "list_orgs" {
  function_name    = "org-events-list-orgs-dev"
  role             = aws_iam_role.list_orgs.arn
  runtime          = "nodejs24.x"
  handler          = "list-orgs.handler"
  filename         = data.archive_file.list_orgs.output_path
  source_code_hash = data.archive_file.list_orgs.output_base64sha256
  timeout          = 5
  memory_size      = 256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
      MEDIA_URL  = local.media_url # logoUrl in the org list (media.tf)
    }
  }
}