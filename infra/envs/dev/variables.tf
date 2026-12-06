# Step 12g: the API throttle of the $default stage (api.tf). Requests a second refilled, and the most at once.
variable "api_throttle_rate_limit" {
  type    = number
  default = 5
}

variable "api_throttle_burst_limit" {
  type    = number
  default = 20
}

# Where the cost alerts go (the CloudFront flood alarms and the monthly budget). Set ONLY in the git-ignored
# terraform.tfvars by the owner (alert_email = "..."); never in the repo. Sensitive: plans do not print it.
variable "alert_email" {
  type      = string
  sensitive = true
}
