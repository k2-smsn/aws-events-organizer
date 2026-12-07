# ME
# GET /me returns the caller's user id and Cognito groups from the verified token. It reads nothing from the table, so
# it has no policy and keeps the Lambda defaults for timeout and memory.
module "me" {
  source      = "../../modules/lambda"
  handler     = "me"
  role_name   = "org-events-me-dev-role"
  timeout     = null
  memory_size = null

  api = local.api
  routes = {
    me = { route_key = "GET /me" }
  }
}
