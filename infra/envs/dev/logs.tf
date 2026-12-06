# Step 12g: every Lambda's log group, kept 14 days (before: kept forever). One group per handler file, by the same rule as
# the build (every services/api/src/handlers/*.ts is one Lambda named org-events-<file name>-dev), so a new Lambda needs
# nothing here: its group appears by itself. Retention keeps STORAGE small; it does not make a flood cheaper (the cost of
# logs is writing them).
locals {
  lambda_handlers = toset([for f in fileset("${path.module}/../../../services/api/src/handlers", "*.ts") : trimsuffix(f, ".ts")])
}

resource "aws_cloudwatch_log_group" "lambda" {
  for_each          = local.lambda_handlers
  name              = "/aws/lambda/org-events-${each.key}-dev"
  retention_in_days = 14
}
