resource "aws_cognito_user_pool" "main" {
  name           = "org-events-dev"
  user_pool_tier = "ESSENTIALS"

  # Users sign in with their email address instead of a separate username
  username_attributes = ["email"]

  # Step 12j: Ana@Example.com and ana@example.com are the same account. Cognito cannot change this on an existing pool, so
  # setting it REPLACED the pool (every user and every user id with it; the first demo reset wiped the old data).
  username_configuration {
    case_sensitive = false
  }

  # Step 12j: no public sign-up. The only accounts are the demo accounts, which the demo-reset Lambda creates (verified, with
  # the shared password). The sign-up triggers (pre-signup, post-confirmation) were deleted with it: post confirmation never
  # runs for an account the admin creates, so demo-reset writes the profile and the groups itself.
  admin_create_user_config {
    allow_admin_create_user_only = true
  }

  # Email is the verified attribute
  auto_verified_attributes = ["email"]

  password_policy {
    minimum_length    = 8
    require_lowercase = true
    require_uppercase = true
    require_numbers   = true
    require_symbols   = false
  }
}

resource "aws_cognito_user_pool_client" "web" {
  name         = "org-events-web-dev"
  user_pool_id = aws_cognito_user_pool.main.id

  # A browser app can't hide a secret, so none is generated
  generate_secret = false

  explicit_auth_flows = [
    "ALLOW_USER_SRP_AUTH",            # what the React app uses (password never leaves the device)
    "ALLOW_ADMIN_USER_PASSWORD_AUTH", # CLI sign-in for live checks and scripts: needs AWS credentials (AdminInitiateAuth)
    "ALLOW_REFRESH_TOKEN_AUTH",       # lets the app swap a refresh token for new tokens
  ]

  # Step 12j: a signed-in user may change none of their own attributes. The demo accounts are shared, so a visitor could
  # otherwise change a demo account's email (its sign-in name) or name with their own access token. Cognito lets a client
  # write every attribute when this list is left out, so it names one attribute the app never uses.
  write_attributes = ["zoneinfo"]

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