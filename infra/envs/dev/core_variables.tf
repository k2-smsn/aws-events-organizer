# The throttle of the default API stage in core_api.tf. Requests refilled each second, and the most at once.
variable "api_throttle_rate_limit" {
  type    = number
  default = 5
}

variable "api_throttle_burst_limit" {
  type    = number
  default = 20
}

# Where the cost alerts go, from the flood check, the monthly budget and the alarms. Set only in the git ignored
# terraform.tfvars, never in the repo. Marked sensitive so plans do not print it.
variable "alert_email" {
  type      = string
  sensitive = true
}
