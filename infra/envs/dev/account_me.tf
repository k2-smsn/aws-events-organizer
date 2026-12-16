# ME
# GET /me returns the caller's user id and Cognito groups from the verified token. It reads nothing from the table, so
# it has no policy and keeps the Lambda default timeout. It gets the module's memory, because every page load calls it
# and a cold start at the smallest size is the slowest.
module "me" {
  source    = "../../modules/lambda"
  handler   = "me"
  role_name = "org-events-me-dev-role"
  timeout   = null

  api = local.api
  routes = {
    me = { route_key = "GET /me" }
  }
}
