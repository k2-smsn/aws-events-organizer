resource "aws_cognito_user_pool" "main" {
  name           = "org-events-dev"
  user_pool_tier = "ESSENTIALS"

  # Users sign in with their email address instead of a separate username
  username_attributes = ["email"]

  # Email is the verified attribute (the pre-sign-up trigger marks it verified, so no code is sent)
  auto_verified_attributes = ["email"]

  password_policy {
    minimum_length    = 8
    require_lowercase = true
    require_uppercase = true
    require_numbers   = true
    require_symbols   = false
  }

  lambda_config {
    pre_sign_up       = aws_lambda_function.pre_signup.arn
    post_confirmation = aws_lambda_function.post_confirmation.arn
  }
}

resource "aws_cognito_user_pool_client" "web" {
  name         = "org-events-web-dev"
  user_pool_id = aws_cognito_user_pool.main.id

  # A browser app can't hide a secret, so none is generated
  generate_secret = false

  explicit_auth_flows = [
    "ALLOW_USER_SRP_AUTH",      # what the React app will use (password never leaves the device)
    "ALLOW_USER_PASSWORD_AUTH", # simple flow so we can sign in from the CLI for testing
    "ALLOW_REFRESH_TOKEN_AUTH", # lets the app swap a refresh token for new tokens
  ]

  # Wrong email and wrong password look identical to callers
  prevent_user_existence_errors = "ENABLED"

  # Step 12i: access tokens last 5 minutes (the default is 1 hour). The API's JWT check looks only at the signature and the
  # expiry, so a deleted account's token keeps working until it expires; Cognito gives a deleted user no new one. The web app
  # gets a new access token quietly with its refresh token. The ID and refresh tokens keep their defaults (60 minutes, 30 days),
  # written out because token_validity_units sets the unit of all three.
  access_token_validity  = 5
  id_token_validity      = 60
  refresh_token_validity = 30

  token_validity_units {
    access_token  = "minutes"
    id_token      = "minutes"
    refresh_token = "days"
  }
}

resource "aws_cognito_user_group" "roles" {
  for_each = toset(["student", "admin"])

  name         = each.key
  user_pool_id = aws_cognito_user_pool.main.id
  description  = "App-level ${each.key} role"
}