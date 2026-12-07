# EVENT ATTENDANCE
# GET /orgs/{orgId}/events/{eventId}/attendance shows an event's ticket counts per tier, sold, on hold and checked in
# out of the capacity, and its ticket holders by name. For officers with dashboard.view. Read only.
module "get_event_attendance" {
  source  = "../../modules/lambda"
  handler = "get-event-attendance"

  api = local.api
  routes = {
    get_event_attendance = { route_key = "GET /orgs/{orgId}/events/{eventId}/attendance" }
  }

  environment = {
    TABLE_NAME = aws_dynamodb_table.main.name
  }

  policy_statements = [{
    # GetItem reads the caller's membership and role for the permission check and the event to see that it belongs to the
    # org. Query reads the tier counters and one page of tickets. BatchGetItem reads the holders' names from their profiles.
    # Nothing else, this function cannot write.
    Effect   = "Allow"
    Action   = ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:BatchGetItem"]
    Resource = aws_dynamodb_table.main.arn
  }]
}
