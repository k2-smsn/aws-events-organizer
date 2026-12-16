// Build-time settings, read from apps/web/.env.local (see README). None of these are secrets: they are the public ids of
// the Cognito pool the browser talks to anyway.
// Each setting is read by its full name, such as `import.meta.env.VITE_USER_POOL_ID`. Vite then copies only that value
// into the bundle. A lookup by a variable name makes Vite copy every VITE_ setting in .env.local, including ones the app
// never uses, such as the API Gateway address the dev server needs.
const required = (name: string, raw: string | undefined): string => {
  const value = raw?.trim();
  if (!value) throw new Error(`Missing ${name}. Create apps/web/.env.local (see apps/web/README.md) and restart "npm run dev".`);
  return value;
};

export const config = {
  // The API lives under the site's own address. CloudFront sends /api to API Gateway on the live site, and the Vite dev
  // server does the same locally (vite.config.ts), so the browser never makes a cross-site call.
  apiUrl: "/api",
  userPoolId: required("VITE_USER_POOL_ID", import.meta.env.VITE_USER_POOL_ID as string | undefined),
  appClientId: required("VITE_APP_CLIENT_ID", import.meta.env.VITE_APP_CLIENT_ID as string | undefined),
};
