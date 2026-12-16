# apps/web

Vite + React + TypeScript + Tailwind + React Router + TanStack Query. Signs users in with Cognito (Amplify Auth only) and talks to the API in `services/api`.

## Settings (once)

Create `apps/web/.env.local` (ignored by git; these values are public addresses, not secrets). The app always calls the API at `/api` on its own address; `VITE_API_URL` only tells the dev server where to send those calls (CloudFront does the same on the live site). Only `VITE_USER_POOL_ID` and `VITE_APP_CLIENT_ID` reach the built app: `src/config.ts` reads each by its full name, because a lookup by a variable name makes Vite copy every `VITE_` value into the bundle. From PowerShell:

```powershell
cd C:\webDev\org-events\infra\envs\dev
$envText = "VITE_API_URL=$(terraform output -raw api_url)`nVITE_USER_POOL_ID=$(terraform output -raw user_pool_id)`nVITE_APP_CLIENT_ID=$(terraform output -raw app_client_id)`n"
Set-Content -Path C:\webDev\org-events\apps\web\.env.local -Value $envText -Encoding ascii
```

## Commands (in apps/web)

- `npm install` (first time)
- `npm run dev` : http://localhost:5173 (the port is fixed; `/api` is passed on to the API by the dev server)
- `npm run typecheck`, `npm test`, `npm run build` (output in `dist/`)

## Hosting (S3 + CloudFront)

The built app is hosted from a private S3 bucket behind CloudFront (`infra/envs/dev/core_web.tf`). To publish a new version:

```powershell
powershell -ExecutionPolicy Bypass -File C:\webDev\org-events\scripts\deploy-web.ps1
```

It builds the app, uploads it (hashed files first, `index.html` last), refreshes CloudFront and checks the live site. The site address is `terraform output web_url`. Old hashed files stay in the bucket on purpose (a visitor with an old page open may still need them); they are tiny.
