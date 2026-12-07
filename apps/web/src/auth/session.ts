import { fetchAuthSession } from "aws-amplify/auth";

// The API authorizer wants the ACCESS token, not the ID token. fetchAuthSession returns the stored one and refreshes it
// first when it has expired. forceRefresh set to true always asks Cognito for new tokens.
export const getAccessToken = async (forceRefresh = false): Promise<string> => {
  const { tokens } = await fetchAuthSession({ forceRefresh });
  const token = tokens?.accessToken?.toString();
  if (!token) throw new Error("Not signed in");
  return token;
};
