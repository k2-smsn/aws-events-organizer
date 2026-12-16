resource "aws_cognito_user_pool" "main" {
  name           = "org-events-dev"
  user_pool_tier = "ESSENTIALS"

  # Users sign in with their email address instead of a separate username.
  username_attributes = ["email"]

  # Ana@Example.com and ana@example.com are the same account. Cognito cannot change this on an existing pool, so
  # changing it replaces the pool with every user in it.
  username_configuration {
    case_sensitive = false
  }

  # There is no public sign up. The only accounts are the demo accounts, which the demo reset creates verified and with
  # the shared password. Cognito runs no post confirmation trigger for an account an admin creates, so the demo reset
  # writes the profile and the groups itself.
  admin_create_user_config {
    allow_admin_create_user_only = true
  }

  # Email is the verified attribute.
  auto_verified_attributes = ["email"]

  password_policy {
    minimum_length    = 8
    require_lowercase = true
    require_uppercase = true
    require_numbers   = true
    require_symbols   = false
  }

  # Removes the self-service scope from every access token, see account_pre_token_generation.tf.
  lambda_config {
    pre_token_generation_config {
      lambda_arn     = module.pre_token_generation.function_arn
      lambda_version = "V2_0"
    }
  }
}

resource "aws_cognito_user_pool_client" "web" {
  name         = "org-events-web-dev"
  user_pool_id = aws_cognito_user_pool.main.id

  # A browser app cannot hide a secret, so none is generated.
  generate_secret = false

  explicit_auth_flows = [
    "ALLOW_USER_SRP_AUTH",            # the web app, the password never leaves the device
    "ALLOW_ADMIN_USER_PASSWORD_AUTH", # sign in from the CLI for checks and scripts, needs AWS credentials
    "ALLOW_REFRESH_TOKEN_AUTH",       # swaps a refresh token for new tokens
  ]

  # A signed in user may change none of their own attributes. The demo accounts are shared, so a visitor could otherwise
  # change a demo account's email, which is its sign in name, or its name with their own access token. Cognito lets a
  # client write every attribute when this list is left out, so it names one attribute the app never uses.
  write_attributes = ["zoneinfo"]

  # A wrong email and a wrong password look the same to callers.
  prevent_user_existence_errors = "ENABLED"

  # Access tokens last 5 minutes instead of the default hour. The API's JWT check looks only at the signature and the
  # expiry, so the token of a deleted account keeps working until it expires, and Cognito gives a deleted user no new
  # one. The web app gets a new access token quietly with its refresh token. The ID and refresh tokens keep their
  # defaults of 60 minutes and 30 days, written out because token_validity_units sets the unit of all three.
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
