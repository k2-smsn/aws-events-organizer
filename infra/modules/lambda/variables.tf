variable "handler" {
  description = "Handler file name in services/api/src/handlers without .ts, for example get-event. The bundle is services/api/dist/<handler>.mjs."
  type        = string
}

variable "function_name" {
  description = "Lambda function name. Defaults to org-events-<handler>-dev."
  type        = string
  default     = null
}

variable "role_name" {
  description = "Name of the function's IAM role. Defaults to the function name."
  type        = string
  default     = null
}

variable "policy_statements" {
  description = "Statements of the function's own inline IAM policy. Null means the role has only the logs policy."
  type        = any
  default     = null
}

variable "environment" {
  description = "Environment variables of the function. Null means none."
  type        = map(string)
  default     = null
}

variable "timeout" {
  description = "Timeout in seconds. Null leaves the Lambda default of 3."
  type        = number
  default     = 5
}

# Lambda gives CPU in step with memory. 512 MB starts a cold function and does the JSON and SDK work about twice as fast as
# 256 MB, and the always free 400,000 GB-seconds a month still cover the demo many times over.
variable "memory_size" {
  description = "Memory in MB. Null leaves the Lambda default of 128."
  type        = number
  default     = 512
}

variable "api" {
  description = "The HTTP API the routes belong to. Needed only when routes is not empty."
  type = object({
    id            = string
    execution_arn = string
    authorizer_id = string
  })
  default = null
}

variable "routes" {
  description = "API routes served by this function, keyed by a short name. A route needs a signed in caller unless public is true."
  type = map(object({
    route_key = string
    public    = optional(bool, false)
  }))
  default = {}
}
