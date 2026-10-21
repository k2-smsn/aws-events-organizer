export const handler = async (event) => {
  // API Gateway has already verified the token; these claims are trusted
  const claims = event.requestContext.authorizer.jwt.claims;

  // HTTP APIs deliver array claims as a string like "[student]" or "[officer admin]"
  const raw = claims["cognito:groups"] ?? "";
  const groups = String(raw).replace(/^\[|\]$/g, "").split(/[\s,]+/).filter(Boolean);

  return {
    statusCode: 200,
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ userId: claims.sub, groups }),
  };
};