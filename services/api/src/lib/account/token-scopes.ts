// The scope Cognito puts in every access token from its own sign-in. It allows the user pool's self-service calls, such as
// DeleteUser, ChangePassword, GlobalSignOut and UpdateUserAttributes, with nothing but that token. The pre token generation
// trigger removes it.
export const SELF_SERVICE_SCOPE = "aws.cognito.signin.user.admin";
