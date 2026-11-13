# apps/web

Vite + React + TypeScript + Tailwind + React Router + TanStack Query. Signs users in with Cognito (Amplify Auth only) and talks to the API in `services/api`.

## Settings (once)

Create `apps/web/.env.local` (ignored by git; these values are public addresses, not secrets). From PowerShell:

```powershell
cd C:\webDev\org-events\infra\envs\dev
$envText = "VITE_API_URL=$(terraform output -raw api_url)`nVITE_USER_POOL_ID=$(terraform output -raw user_pool_id)`nVITE_APP_CLIENT_ID=$(terraform output -raw app_client_id)`n"
Set-Content -Path C:\webDev\org-events\apps\web\.env.local -Value $envText -Encoding ascii
```

## Commands (in apps/web)

- `npm install` (first time)
- `npm run dev` : http://localhost:5173 (the port is fixed because the API's CORS setting allows exactly this address)
- `npm run typecheck`, `npm test`, `npm run build` (output in `dist/`)
