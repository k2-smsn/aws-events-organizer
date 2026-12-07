module "my_memberships" {
  source  = "../../modules/lambda"
  handler = "my-memberships"

  api = local.api
  routes = {
    my_memberships = { route_key = "GET /me/memberships" }
  }

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
  }

  policy_statements = [
    {
      # List the caller's memberships through GSI1.
      Effect   = "Allow"
      Action   = ["dynamodb:Query"]
      Resource = "${aws_dynamodb_table.main.arn}/index/GSI1"
    },
    {
      # Read each org and each custom role from the base table.
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem"]
      Resource = aws_dynamodb_table.main.arn
    }
  ]
}
