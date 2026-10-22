import { CognitoIdentityProviderClient, AdminAddUserToGroupCommand } from "@aws-sdk/client-cognito-identity-provider";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";

// Clients are created outside the handler so warm invocations reuse them.
// Credentials come from the Lambda execution role automatically.
const cognito = new CognitoIdentityProviderClient({});
// The Document client lets us write plain JS objects instead of DynamoDB's typed format ({ S: "..." }).
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

// Cognito Post Confirmation trigger. Runs right after a user is confirmed.
// Cognito waits for it, so throwing an error makes the sign-up request fail.
export const handler = async (event) => {
  // The same trigger also fires after a forgot-password confirmation.
  // The user already exists then, so there is nothing to do.
  if (event.triggerSource === "PostConfirmation_ConfirmForgotPassword") {
    return event;
  }

  const attrs = event.request.userAttributes;
  const userId = attrs.sub; // stable unique user ID, used as the DynamoDB key

  // Put the new user in the "student" group. This must happen before their
  // first sign-in so the group appears in their first tokens.
  await cognito.send(
    new AdminAddUserToGroupCommand({
      UserPoolId: event.userPoolId,
      Username: event.userName,
      GroupName: "student",
    })
  );

  // Create the profile item. The condition makes the write fail if the item
  // already exists, so a repeated trigger can never overwrite existing data.
  try {
    await ddb.send(
      new PutCommand({
        TableName: process.env.TABLE_NAME,
        Item: {
          PK: `USER#${userId}`,
          SK: "PROFILE",
          userId,
          email: attrs.email,
          // Fall back to the part of the email before "@" if no name was given.
          name: attrs.name ?? attrs.email.split("@")[0],
          createdAt: new Date().toISOString(),
        },
        ConditionExpression: "attribute_not_exists(PK)",
      })
    );
  } catch (err) {
    // "Already exists" is expected on a repeat run, so ignore it. Rethrow anything else.
    if (err.name !== "ConditionalCheckFailedException") throw err;
  }

  // Cognito requires the event to be returned unchanged to continue.
  return event;
};