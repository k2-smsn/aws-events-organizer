// Build-time settings, read from apps/web/.env.local (see README). None of these are secrets: they are the public ids of
// the Cognito pool the browser talks to anyway.
const read = (name: string): string => {
  const value = (import.meta.env[name] as string | undefined)?.trim();
  if (!value) throw new Error(`Missing ${name}. Create apps/web/.env.local (see apps/web/README.md) and restart "npm run dev".`);
  return value;
};

export const config = {
  // The API lives under the site's own address. CloudFront sends /api to API Gateway on the live site, and the Vite dev
  // server does the same locally (vite.config.ts), so the browser never makes a cross-site call.
  apiUrl: "/api",
  userPoolId: read("VITE_USER_POOL_ID"),
  appClientId: read("VITE_APP_CLIENT_ID"),
};
