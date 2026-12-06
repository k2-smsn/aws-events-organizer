terraform {
  required_version = ">= 1.5"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

provider "aws" {
  region = "ap-southeast-2"
}

# The account id, for ARNs built by hand (ssm_param_arn_prefix in paymongo.tf and others).
data "aws_caller_identity" "current" {}
