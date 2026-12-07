# TABLE
# One table holds every item. The key builders in keys.ts of services/api describe the data model.
resource "aws_dynamodb_table" "main" {
  name         = "org-events-dev"
  billing_mode = "PAY_PER_REQUEST"

  hash_key  = "PK"
  range_key = "SK"

  attribute {
    name = "PK"
    type = "S"
  }

  attribute {
    name = "SK"
    type = "S"
  }

  attribute {
    name = "GSI1PK"
    type = "S"
  }

  attribute {
    name = "GSI1SK"
    type = "S"
  }

  attribute {
    name = "GSI2PK"
    type = "S"
  }

  attribute {
    name = "GSI2SK"
    type = "S"
  }

  attribute {
    name = "GSI3PK"
    type = "S"
  }

  attribute {
    name = "GSI3SK"
    type = "S"
  }

  global_secondary_index {
    name            = "GSI1"
    projection_type = "ALL"

    key_schema {
      attribute_name = "GSI1PK"
      key_type       = "HASH"
    }

    key_schema {
      attribute_name = "GSI1SK"
      key_type       = "RANGE"
    }
  }

  global_secondary_index {
    name            = "GSI2"
    projection_type = "ALL"

    key_schema {
      attribute_name = "GSI2PK"
      key_type       = "HASH"
    }

    key_schema {
      attribute_name = "GSI2SK"
      key_type       = "RANGE"
    }
  }

  # Sparse index. Only held unpaid tickets carry GSI3PK and GSI3SK, keyed by event and hold expiry, and so do orgs
  # whose membership term has an end date not yet swept. It lists exactly those items, by time.
  global_secondary_index {
    name            = "GSI3"
    projection_type = "ALL"

    key_schema {
      attribute_name = "GSI3PK"
      key_type       = "HASH"
    }

    key_schema {
      attribute_name = "GSI3SK"
      key_type       = "RANGE"
    }
  }

  # AWS deletes items whose ttl, a number of Unix seconds, is in the past.
  ttl {
    attribute_name = "ttl"
    enabled        = true
  }

  # The change feed. OLD_IMAGE means a deleted or changed item shows its previous content.
  stream_enabled   = true
  stream_view_type = "OLD_IMAGE"
}
