# PRE TOKEN GENERATION
# Cognito runs this function before it hands out tokens, at every sign-in and every token refresh. It removes the
# aws.cognito.signin.user.admin scope from the access token. Without that scope a signed-in user cannot change their own
# account straight through Cognito with DeleteUser, ChangePassword, GlobalSignOut or UpdateUserAttributes, around the
# rules of this API. The trigger is set on the user pool in core_cognito.tf as version V2_0, which needs the Essentials
# tier. No route and no table access, so the role has only the logs policy.
module "pre_token_generation" {
  source  = "../../modules/lambda"
  handler = "pre-token-generation"
}

# Cognito may call the function, and only for this user pool.
resource "aws_lambda_permission" "pre_token_generation" {
  statement_id  = "AllowCognitoPreTokenGeneration"
  action        = "lambda:InvokeFunction"
  function_name = module.pre_token_generation.function_name
  principal     = "cognito-idp.amazonaws.com"
  source_arn    = aws_cognito_user_pool.main.arn
}
