resource "aws_apigatewayv2_integration" "create_org" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.create_org.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "create_org" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "POST /orgs"
  target             = "integrations/${aws_apigatewayv2_integration.create_org.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "api_invoke_create_org" {
  statement_id  = "AllowApiGatewayInvokeCreateOrg"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.create_org.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}

resource "aws_apigatewayv2_integration" "list_orgs" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.list_orgs.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "list_orgs" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "GET /orgs"
  target             = "integrations/${aws_apigatewayv2_integration.list_orgs.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "api_invoke_list_orgs" {
  statement_id  = "AllowApiGatewayInvokeListOrgs"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.list_orgs.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}

resource "aws_apigatewayv2_integration" "apply_to_org" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.apply_to_org.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "apply_to_org" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "POST /orgs/{orgId}/apply"
  target             = "integrations/${aws_apigatewayv2_integration.apply_to_org.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "api_invoke_apply_to_org" {
  statement_id  = "AllowApiGatewayInvokeApplyToOrg"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.apply_to_org.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}

resource "aws_apigatewayv2_integration" "decide_membership" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.decide_membership.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "decide_membership" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "PATCH /orgs/{orgId}/members/{userId}"
  target             = "integrations/${aws_apigatewayv2_integration.decide_membership.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "api_invoke_decide_membership" {
  statement_id  = "AllowApiGatewayInvokeDecideMembership"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.decide_membership.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}

resource "aws_apigatewayv2_integration" "my_memberships" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.my_memberships.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "my_memberships" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "GET /me/memberships"
  target             = "integrations/${aws_apigatewayv2_integration.my_memberships.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "api_invoke_my_memberships" {
  statement_id  = "AllowApiGatewayInvokeMyMemberships"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.my_memberships.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}

resource "aws_apigatewayv2_integration" "set_director" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.set_director.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "set_director" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "PUT /orgs/{orgId}/director"
  target             = "integrations/${aws_apigatewayv2_integration.set_director.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "set_director" {
  statement_id  = "AllowApiGatewayInvokeSetDirector"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.set_director.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}

resource "aws_apigatewayv2_integration" "list_members" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.list_members.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "list_members" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "GET /orgs/{orgId}/members"
  target             = "integrations/${aws_apigatewayv2_integration.list_members.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "list_members" {
  statement_id  = "AllowApiGatewayInvokeListMembers"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.list_members.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}

resource "aws_apigatewayv2_integration" "create_role" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.create_role.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "create_role" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "POST /orgs/{orgId}/roles"
  target             = "integrations/${aws_apigatewayv2_integration.create_role.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "create_role" {
  statement_id  = "AllowApiGatewayInvokeCreateRole"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.create_role.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}

resource "aws_apigatewayv2_integration" "list_roles" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.list_roles.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "list_roles" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "GET /orgs/{orgId}/roles"
  target             = "integrations/${aws_apigatewayv2_integration.list_roles.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "list_roles" {
  statement_id  = "AllowApiGatewayInvokeListRoles"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.list_roles.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}

resource "aws_apigatewayv2_integration" "update_role" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.update_role.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "update_role" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "PATCH /orgs/{orgId}/roles/{roleId}"
  target             = "integrations/${aws_apigatewayv2_integration.update_role.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "update_role" {
  statement_id  = "AllowApiGatewayInvokeUpdateRole"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.update_role.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}

resource "aws_apigatewayv2_integration" "delete_role" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.delete_role.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "delete_role" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "DELETE /orgs/{orgId}/roles/{roleId}"
  target             = "integrations/${aws_apigatewayv2_integration.delete_role.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "delete_role" {
  statement_id  = "AllowApiGatewayInvokeDeleteRole"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.delete_role.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}

resource "aws_apigatewayv2_integration" "set_member_role" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.set_member_role.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "set_member_role" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "PUT /orgs/{orgId}/members/{userId}/role"
  target             = "integrations/${aws_apigatewayv2_integration.set_member_role.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "set_member_role" {
  statement_id  = "AllowApiGatewayInvokeSetMemberRole"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.set_member_role.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}

resource "aws_apigatewayv2_integration" "remove_member_role" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.remove_member_role.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "remove_member_role" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "DELETE /orgs/{orgId}/members/{userId}/role"
  target             = "integrations/${aws_apigatewayv2_integration.remove_member_role.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "remove_member_role" {
  statement_id  = "AllowApiGatewayInvokeRemoveMemberRole"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.remove_member_role.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}

resource "aws_apigatewayv2_integration" "update_org" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.update_org.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "update_org" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "PATCH /orgs/{orgId}"
  target             = "integrations/${aws_apigatewayv2_integration.update_org.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "update_org" {
  statement_id  = "AllowApiGatewayInvokeUpdateOrg"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.update_org.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}

resource "aws_apigatewayv2_integration" "create_event" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.create_event.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "create_event" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "POST /orgs/{orgId}/events"
  target             = "integrations/${aws_apigatewayv2_integration.create_event.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "create_event" {
  statement_id  = "AllowApiGatewayInvokeCreateEvent"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.create_event.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}


resource "aws_apigatewayv2_integration" "update_event" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.update_event.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "update_event" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "PATCH /orgs/{orgId}/events/{eventId}"
  target             = "integrations/${aws_apigatewayv2_integration.update_event.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "update_event" {
  statement_id  = "AllowApiGatewayInvokeUpdateEvent"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.update_event.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}


resource "aws_apigatewayv2_integration" "set_event_status" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.set_event_status.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "set_event_status" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "PUT /orgs/{orgId}/events/{eventId}/status"
  target             = "integrations/${aws_apigatewayv2_integration.set_event_status.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "set_event_status" {
  statement_id  = "AllowApiGatewayInvokeSetEventStatus"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.set_event_status.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}

resource "aws_apigatewayv2_integration" "delete_event" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.delete_event.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "delete_event" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "DELETE /orgs/{orgId}/events/{eventId}"
  target             = "integrations/${aws_apigatewayv2_integration.delete_event.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "delete_event" {
  statement_id  = "AllowApiGatewayInvokeDeleteEvent"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.delete_event.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}

resource "aws_apigatewayv2_integration" "add_tier" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.add_tier.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "add_tier" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "POST /orgs/{orgId}/events/{eventId}/tiers"
  target             = "integrations/${aws_apigatewayv2_integration.add_tier.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "add_tier" {
  statement_id  = "AllowApiGatewayInvokeAddTier"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.add_tier.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}

resource "aws_apigatewayv2_integration" "replace_tier" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.replace_tier.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "replace_tier" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "PUT /orgs/{orgId}/events/{eventId}/tiers/{tierId}"
  target             = "integrations/${aws_apigatewayv2_integration.replace_tier.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "replace_tier" {
  statement_id  = "AllowApiGatewayInvokeReplaceTier"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.replace_tier.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}

resource "aws_apigatewayv2_integration" "delete_tier" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.delete_tier.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "delete_tier" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "DELETE /orgs/{orgId}/events/{eventId}/tiers/{tierId}"
  target             = "integrations/${aws_apigatewayv2_integration.delete_tier.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "delete_tier" {
  statement_id  = "AllowApiGatewayInvokeDeleteTier"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.delete_tier.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}

resource "aws_apigatewayv2_integration" "set_visibility" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.set_visibility.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "set_visibility" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "PUT /orgs/{orgId}/events/{eventId}/visibility"
  target             = "integrations/${aws_apigatewayv2_integration.set_visibility.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "set_visibility" {
  statement_id  = "AllowApiGatewayInvokeSetVisibility"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.set_visibility.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}

resource "aws_apigatewayv2_integration" "list_events" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.list_events.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "list_events" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "GET /events"
  target             = "integrations/${aws_apigatewayv2_integration.list_events.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "list_events" {
  statement_id  = "AllowApiGatewayInvokeListEvents"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.list_events.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}

resource "aws_apigatewayv2_integration" "list_org_events" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.list_org_events.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "list_org_events" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "GET /orgs/{orgId}/events"
  target             = "integrations/${aws_apigatewayv2_integration.list_org_events.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "list_org_events" {
  statement_id  = "AllowApiGatewayInvokeListOrgEvents"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.list_org_events.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}

resource "aws_apigatewayv2_integration" "get_event" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.get_event.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "get_event" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "GET /events/{eventId}"
  target             = "integrations/${aws_apigatewayv2_integration.get_event.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "get_event" {
  statement_id  = "AllowApiGatewayInvokeGetEvent"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.get_event.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}

resource "aws_apigatewayv2_integration" "claim_ticket" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.claim_ticket.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "claim_ticket" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "POST /events/{eventId}/tickets"
  target             = "integrations/${aws_apigatewayv2_integration.claim_ticket.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "claim_ticket" {
  statement_id  = "AllowApiGatewayInvokeClaimTicket"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.claim_ticket.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}

resource "aws_apigatewayv2_integration" "list_my_tickets" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.list_my_tickets.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "list_my_tickets" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "GET /me/tickets"
  target             = "integrations/${aws_apigatewayv2_integration.list_my_tickets.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "list_my_tickets" {
  statement_id  = "AllowApiGatewayInvokeListMyTickets"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.list_my_tickets.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}

resource "aws_apigatewayv2_integration" "cancel_ticket" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.cancel_ticket.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "cancel_ticket" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "DELETE /events/{eventId}/tickets"
  target             = "integrations/${aws_apigatewayv2_integration.cancel_ticket.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "cancel_ticket" {
  statement_id  = "AllowApiGatewayInvokeCancelTicket"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.cancel_ticket.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}

resource "aws_apigatewayv2_integration" "recall_event" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.recall_event.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "recall_event" {
  api_id             = aws_apigatewayv2_api.main.id
  route_key          = "POST /orgs/{orgId}/events/{eventId}/recall"
  target             = "integrations/${aws_apigatewayv2_integration.recall_event.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "recall_event" {
  statement_id  = "AllowApiGatewayInvokeRecallEvent"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.recall_event.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}