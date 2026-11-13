// Build-time settings, read from apps/web/.env.local (see README). None of these are secrets:
// they are the public addresses of the API and the Cognito pool the browser talks to anyway.
const read = (name: string): string => {
  const value = (import.meta.env[name] as string | undefined)?.trim();
  if (!value) throw new Error(`Missing ${name}. Create apps/web/.env.local (see apps/web/README.md) and restart "npm run dev".`);
  return value;
};

export const config = {
  apiUrl: read("VITE_API_URL").replace(/\/+$/, ""), // no trailing slash: paths are added with a leading "/"
  userPoolId: read("VITE_USER_POOL_ID"),
  appClientId: read("VITE_APP_CLIENT_ID"),
};
