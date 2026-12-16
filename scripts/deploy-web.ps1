# DEPLOY WEB
# Builds the web app, uploads it to the private S3 bucket, refreshes CloudFront and checks the live site.
# Run it any time the web app changed, from any folder:
# powershell -ExecutionPolicy Bypass -File C:\webDev\org-events\scripts\deploy-web.ps1
# Needs the hosting infrastructure applied once, see infra\envs\dev\core_web.tf, plus Node.js with npm and the AWS CLI.
#
# What it does, in order:
# It reads the ids of the Cognito pool, the bucket and the distribution from the terraform outputs.
# It builds apps\web with the pool ids baked in. Process environment variables win over .env files. The app calls the
# API under the site's own address, /api, so the API address is not part of the build.
# It uploads dist\ to S3. The hashed files in assets\ go first and are cached for 1 year, and index.html goes LAST and is
# never cached, so a visitor never gets a new index.html that points to files not uploaded yet. Nothing is deleted from
# the bucket.
# It invalidates /index.html in CloudFront and waits until that is done.
# It checks the live site with 16 checks that create no data.
$repo = Split-Path $PSScriptRoot -Parent
$devDir = "$repo\infra\envs\dev"
$webDir = "$repo\apps\web"
$script:pass = 0; $script:fail = 0

function Stop-Here($msg) { Write-Host ""; Write-Host "STOPPED: $msg" -ForegroundColor Red; exit 1 }
function Step($msg) { Write-Host ""; Write-Host "=== $msg ===" -ForegroundColor Cyan }
function Check($label, $want, $got) {
  if ("$got" -eq "$want") { $script:pass++; Write-Host "PASS $label ($got)" }
  else { $script:fail++; Write-Host "FAIL $label (expected '$want', got '$got')" -ForegroundColor Red }
}
function Code($url) { curl.exe -s -o NUL -w "%{http_code}" $url }
function Body($url) { (curl.exe -s $url) -join "`n" }
function Head($url) { (curl.exe -s -I $url) -join "`n" }
function HeaderValue($headers, $name) { [regex]::Match($headers, '(?im)^' + $name + '\s*:\s*(.+)$').Groups[1].Value.Trim() }

Step "1. Read the terraform outputs"
Set-Location $devDir
$poolId = terraform output -raw user_pool_id
$clientId = terraform output -raw app_client_id
$webUrl = terraform output -raw web_url
$bucket = terraform output -raw web_bucket
$distId = terraform output -raw web_distribution_id
if (-not $poolId -or -not $clientId -or -not $webUrl -or -not $bucket -or -not $distId) { Stop-Here "could not read all terraform outputs (is the hosting applied?)" }
Write-Host "site: $webUrl   bucket: $bucket"

Step "2. Build the web app"
Set-Location $webDir
$env:VITE_USER_POOL_ID = $poolId
$env:VITE_APP_CLIENT_ID = $clientId
if (-not (Test-Path "$webDir\node_modules")) { npm install; if ($LASTEXITCODE -ne 0) { Stop-Here "npm install failed" } }
npm run build
if ($LASTEXITCODE -ne 0) { Stop-Here "build failed (paste its output)" }
if (-not (Test-Path "$webDir\dist\index.html")) { Stop-Here "dist\index.html is missing after the build" }

Step "3. Upload to S3"
aws s3 sync "$webDir\dist" "s3://$bucket" --region "ap-southeast-2" --exclude "index.html" --cache-control "public,max-age=31536000,immutable"
if ($LASTEXITCODE -ne 0) { Stop-Here "upload of the assets failed" }
aws s3 cp "$webDir\dist\index.html" "s3://$bucket/index.html" --region "ap-southeast-2" --cache-control "no-cache" --content-type "text/html; charset=utf-8"
if ($LASTEXITCODE -ne 0) { Stop-Here "upload of index.html failed" }

Step "4. Refresh CloudFront (invalidate /index.html)"
$invId = aws cloudfront create-invalidation --distribution-id "$distId" --paths "/index.html" --query "Invalidation.Id" --output "text"
if ($LASTEXITCODE -ne 0 -or -not $invId) { Stop-Here "could not create the invalidation" }
aws cloudfront wait invalidation-completed --distribution-id "$distId" --id "$invId"
if ($LASTEXITCODE -ne 0) { Stop-Here "waiting for the invalidation failed" }
Write-Host "invalidation $invId completed"

Step "5. Check the live site"
$root = "id=`"root`""
# A brand new distribution can take a moment to answer everywhere, so the first request is retried.
$first = "0"
foreach ($i in 1..12) { $first = Code "$webUrl/"; if ($first -eq "200") { break }; Start-Sleep 5 }
Check "GET / answers 200" "200" $first
$home1 = Body "$webUrl/"
Check "GET / is the app page" "True" ($home1.Contains($root))
Check "GET /tickets (refresh on a deep link) answers 200" "200" (Code "$webUrl/tickets")
Check "GET /tickets also serves the app page (SPA fallback)" "True" ((Body "$webUrl/tickets").Contains($root))
$indexHeaders = Head "$webUrl/index.html"
Check "index.html is never cached by the browser" "True" ((HeaderValue $indexHeaders "cache-control").Contains("no-cache"))
$asset = [regex]::Match($home1, '/assets/[^"\s]+\.js').Value
Check "the app's JS file answers 200" "200" (Code "$webUrl$asset")
Check "the JS file is cached for a year (immutable)" "True" ((HeaderValue (Head "$webUrl$asset") "cache-control").Contains("immutable"))
Check "security headers are added (HSTS)" "True" ((HeaderValue $indexHeaders "strict-transport-security") -ne "")
Check "the Content-Security-Policy is sent" "True" ((HeaderValue $indexHeaders "content-security-policy").Contains("frame-ancestors 'none'"))
Check "no other site may frame the app" "DENY" (HeaderValue $indexHeaders "x-frame-options")
$icon = [regex]::Match($home1, '/assets/favicon-[^"\s]+\.svg').Value
Check "the favicon is a real file" "True" ((HeaderValue (Head "$webUrl$icon") "content-type").StartsWith("image/svg+xml"))
Check "a missing file is refused, not served as the app page" "True" ((Code "$webUrl/no-such-file.txt") -in @("403", "404"))
Check "http redirects to https" "301" (Code ($webUrl -replace "^https", "http"))
Check "the bucket itself is private (direct S3 URL is refused)" "403" (Code "https://$bucket.s3.ap-southeast-2.amazonaws.com/index.html")
Check "the API answers under /api (no sign-in token gives 401)" "401" (Code "$webUrl/api/me")
Check "an API error stays an API error, not the app page" "False" ((Body "$webUrl/api/me").Contains($root))

Write-Host ""
Write-Host "PASSED: $($script:pass)  FAILED: $($script:fail)"
Write-Host "Open: $webUrl"
Write-Host "=== DONE ==="
if ($script:fail -gt 0) { exit 1 }
