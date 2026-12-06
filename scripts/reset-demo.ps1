# reset-demo.ps1  -  reset the public demo NOW (the same reset that runs at 00:00 and 12:00 Philippine time).
# Run:  powershell -ExecutionPolicy Bypass -File C:\webDev\org-events\scripts\reset-demo.ps1
# Needs: the demo_reset Lambda applied (infra\envs\dev\demo_reset.tf), the shared password stored once with
# C:\webDev\set-demo-password.ps1, AWS CLI.
#
# What it does: calls the demo-reset Lambda with {"mode":"reset"} and waits for its answer. The Lambda keeps the five demo
# accounts (creating any that are missing, with the shared password), deletes every other Cognito user, deletes EVERY item of
# the table and every uploaded image, and writes the seed again. If a reset or guard run is busy, it answers "skipped: locked":
# run this again in a minute.
$fn = "org-events-demo-reset-dev"
$region = "ap-southeast-2"
$payload = Join-Path $env:TEMP "reset-demo-payload.json"
$answer = Join-Path $env:TEMP "reset-demo-answer.json"

# The payload goes through a file: PowerShell 5.1 mangles double quotes passed to native commands.
[System.IO.File]::WriteAllText($payload, '{"mode":"reset"}')

Write-Host "Resetting the demo (takes up to 2 minutes)..."
aws lambda invoke --function-name $fn --region $region --cli-binary-format raw-in-base64-out --cli-read-timeout 180 --payload "file://$payload" $answer | Out-Null
if ($LASTEXITCODE -ne 0) { Write-Host "STOPPED: the call to $fn failed" -ForegroundColor Red; exit 1 }

$result = Get-Content $answer -Raw
Remove-Item $payload, $answer -ErrorAction SilentlyContinue
if ($result -match '"errorMessage"') { Write-Host "FAILED: $result" -ForegroundColor Red; exit 1 }
Write-Host "Done: $result"
