# RACE FOR THE LAST TICKET
# Proves that the live system never sells more tickets than a tier holds.
# Run: powershell -ExecutionPolicy Bypass -File C:\webDev\org-events\scripts\race-last-ticket.ps1
# Needs the AWS CLI with local AWS credentials, terraform to read the stack ids with `terraform output`, and the demo
# password in README.md. Changes no infrastructure.
#
# What it does, in order:
# Ben, the demo Director, creates a published public event in the Coding Guild with ONE free tier of capacity 2.
# Five throwaway students, Ana, Bo, Cy, Di and Ed, are made in Cognito and all claim a ticket at the same moment.
# Ben reads the event's attendance. It passes when exactly 2 students got a ticket and the tier shows 2 sold.
# Clean up always runs. Each student deletes their own account, which deletes their ticket too, then Ben unpublishes and
# deletes the event. Anything left behind is removed by the next demo reset at 00:00 or 12:00 Philippine time.
# Exit code 0 is PASS, 1 is FAIL or an error, and 2 is WARNING: no oversell, but a claim was told to try again and a
# ticket stayed unsold.
#
# Sign in uses ADMIN_USER_PASSWORD_AUTH through admin-initiate-auth, signed with the local AWS credentials. The app client
# allows no public password flow, only SRP for the web app and this admin flow.

$ErrorActionPreference = "Stop"
$region = "ap-southeast-2"
$capacity = 2
$names = @("Ana", "Bo", "Cy", "Di", "Ed")
$repo = Split-Path -Parent $PSScriptRoot
# DEMO_IDS.codingOrg in services/api/src/lib/account/demo-seed.ts
$orgId = "d0000000-0000-4000-8000-000000000001"
$benEmail = "director@example.com"

# NOT NEAR A DEMO RESET
# The resets run at 04:00 and 16:00 UTC. A reset wipes the table and deletes every user who is not a demo account.
$utc = (Get-Date).ToUniversalTime()
$minute = $utc.Hour * 60 + $utc.Minute
foreach ($reset in @(240, 960)) {
  $gap = [Math]::Abs($minute - $reset)
  if ([Math]::Min($gap, 1440 - $gap) -lt 10) {
    Write-Host "STOPPED: the demo resets at 04:00 and 16:00 UTC. Run this more than 10 minutes away from a reset." -ForegroundColor Red
    exit 1
  }
}

# STACK IDS AND THE PUBLIC DEMO PASSWORD
$out = (terraform "-chdir=$repo\infra\envs\dev" output -json) -join "" | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { Write-Host "STOPPED: terraform output failed" -ForegroundColor Red; exit 1 }
$api = $out.api_url.value
$poolId = $out.user_pool_id.value
$clientId = $out.app_client_id.value
$readme = Get-Content (Join-Path $repo "README.md") -Raw
if ($readme -notmatch 'password \*\*([^*]+)\*\*') { Write-Host "STOPPED: no demo password found in README.md" -ForegroundColor Red; exit 1 }
$demoPassword = $Matches[1]

# HTTP
# One HttpClient for everything, so the five claims can be started together and awaited together.
Add-Type -AssemblyName System.Net.Http
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
# .NET Framework allows only 2 connections per host by default, which would queue the race.
[Net.ServicePointManager]::DefaultConnectionLimit = 20
$http = New-Object System.Net.Http.HttpClient

function New-ApiRequest([string]$method, [string]$path, [string]$token, $body) {
  $req = New-Object System.Net.Http.HttpRequestMessage ([System.Net.Http.HttpMethod]::new($method)), ($api + $path)
  $req.Headers.Authorization = New-Object System.Net.Http.Headers.AuthenticationHeaderValue "Bearer", $token
  if ($null -ne $body) {
    $req.Content = New-Object System.Net.Http.StringContent (ConvertTo-Json $body -Depth 6 -Compress), ([Text.Encoding]::UTF8), "application/json"
  }
  return $req
}

# Turns a finished response into its code and body. The body is the parsed JSON, or $null.
function Read-ApiAnswer($response) {
  $text = $response.Content.ReadAsStringAsync().Result
  $parsed = $null
  if ($text) { try { $parsed = $text | ConvertFrom-Json } catch { $parsed = $null } }
  return [pscustomobject]@{ code = [int]$response.StatusCode; body = $parsed; text = $text }
}

function Invoke-Api([string]$method, [string]$path, [string]$token, $body) {
  return Read-ApiAnswer ($http.SendAsync((New-ApiRequest $method $path $token $body)).Result)
}

function Get-AccessToken([string]$email, [string]$password) {
  $token = aws cognito-idp admin-initiate-auth --region $region --user-pool-id $poolId --client-id $clientId --auth-flow ADMIN_USER_PASSWORD_AUTH `
    --auth-parameters "USERNAME=$email,PASSWORD=$password" --query AuthenticationResult.AccessToken --output text
  if ($LASTEXITCODE -ne 0 -or -not $token) { throw "Sign-in failed for $email" }
  return $token
}

$students = @()
$eventId = $null
$benToken = $null
$result = 1

try {
  # BEN CREATES THE EVENT
  $benToken = Get-AccessToken $benEmail $demoPassword
  $startsAt = $utc.AddDays(7)
  $newEvent = @{
    title = "Race test (deleted in a minute)"
    description = "Made by scripts/race-last-ticket.ps1. It deletes this event when it ends."
    location = "Online"
    startsAt = $startsAt.ToString("yyyy-MM-ddTHH:mm:ssZ")
    endsAt = $startsAt.AddHours(2).ToString("yyyy-MM-ddTHH:mm:ssZ")
    visibility = "public"
    status = "published"
    tiers = @(@{ name = "General"; capacity = $capacity; nonMemberPriceCents = 0 })
  }
  $made = Invoke-Api "POST" "/orgs/$orgId/events" $benToken $newEvent
  if ($made.code -ne 201) { throw "Ben could not create the event: $($made.code) $($made.text)" }
  $eventId = $made.body.eventId
  $tierId = $made.body.tiers[0].tierId
  Write-Host "Ben made the event (capacity $capacity, free): $eventId"

  # FIVE THROWAWAY STUDENTS
  $stamp = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  foreach ($name in $names) {
    $email = "race-$stamp-$($name.ToLower())@example.com"
    $password = "Race-" + [guid]::NewGuid().ToString("N").Substring(0, 16) + "-Aa1"
    aws cognito-idp admin-create-user --region $region --user-pool-id $poolId --username $email `
      --user-attributes "Name=email,Value=$email" "Name=email_verified,Value=true" --message-action SUPPRESS | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Could not create $name" }
    $students += [pscustomobject]@{ name = $name; email = $email; token = $null; deleted = $false }
    aws cognito-idp admin-set-user-password --region $region --user-pool-id $poolId --username $email --password $password --permanent | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Could not set the password of $name" }
    aws cognito-idp admin-add-user-to-group --region $region --user-pool-id $poolId --username $email --group-name student | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Could not add $name to the student group" }
    $students[-1].token = Get-AccessToken $email $password
  }
  Write-Host "Made $($students.Count) students: $($names -join ', ')"

  # THE RACE
  # Every request is started first, then all are awaited.
  $requests = foreach ($s in $students) { New-ApiRequest "POST" "/events/$eventId/tickets" $s.token @{ tierId = $tierId } }
  $tasks = foreach ($r in $requests) { $http.SendAsync($r) }
  [System.Threading.Tasks.Task]::WaitAll([System.Threading.Tasks.Task[]]$tasks)

  $won = 0; $soldOut = 0; $busy = 0; $other = 0
  for ($i = 0; $i -lt $students.Count; $i++) {
    $answer = Read-ApiAnswer $tasks[$i].Result
    $who = $students[$i].name
    if ($answer.code -eq 201) { $won++; Write-Host "  ${who}: got a ticket" -ForegroundColor Green }
    elseif ($answer.code -eq 409 -and $answer.text -match "sold out") { $soldOut++; Write-Host "  ${who}: sold out" }
    elseif ($answer.code -eq 503) { $busy++; Write-Host "  ${who}: told to try again (503)" -ForegroundColor Yellow }
    else { $other++; Write-Host "  ${who}: unexpected $($answer.code) $($answer.text)" -ForegroundColor Red }
  }

  # WHAT THE DATABASE SAYS
  # Ben has dashboard.view.
  $att = Invoke-Api "GET" "/orgs/$orgId/events/$eventId/attendance" $benToken $null
  if ($att.code -ne 200) { throw "Ben could not read the attendance: $($att.code) $($att.text)" }
  $sold = $att.body.totals.sold
  $held = $att.body.totals.held
  $holders = @($att.body.holders).Count
  Write-Host "Attendance: $sold of $capacity sold, $held held, $holders ticket holders listed"

  if ($won -gt $capacity -or $sold -gt $capacity -or $sold -ne $won -or $holders -ne $won -or $held -ne 0 -or $other -gt 0) {
    Write-Host "FAIL: $won students got a ticket, $sold sold, capacity $capacity" -ForegroundColor Red
    $result = 1
  } elseif ($won -lt $capacity) {
    Write-Host "WARNING: no oversell, but only $won of $capacity tickets were sold ($busy told to try again). Run it again." -ForegroundColor Yellow
    $result = 2
  } else {
    Write-Host "PASS: $($students.Count) students raced for $capacity tickets; exactly $capacity got one." -ForegroundColor Green
    $result = 0
  }
} catch {
  Write-Host "ERROR: $($_.Exception.Message)" -ForegroundColor Red
  $result = 1
} finally {
  # CLEAN UP
  # Every part is tried even if an earlier one failed.
  Write-Host "Cleaning up..."
  foreach ($s in $students) {
    if ($s.token) {
      $gone = Invoke-Api "DELETE" "/me" $s.token $null
      if ($gone.code -eq 200) { $s.deleted = $true } else { Write-Host "  $($s.name): DELETE /me answered $($gone.code) $($gone.text)" -ForegroundColor Yellow }
    }
    if (-not $s.deleted) {
      aws cognito-idp admin-delete-user --region $region --user-pool-id $poolId --username $s.email | Out-Null
      if ($LASTEXITCODE -ne 0) { Write-Host "  LEFT: Cognito user $($s.email)" -ForegroundColor Yellow }
      elseif ($s.token) { Write-Host "  LEFT: the ticket of $($s.name) (Cognito user deleted)" -ForegroundColor Yellow }
    }
  }
  if ($eventId -and $benToken) {
    $draft = Invoke-Api "PUT" "/orgs/$orgId/events/$eventId/status" $benToken @{ status = "draft" }
    $removed = Invoke-Api "DELETE" "/orgs/$orgId/events/$eventId" $benToken $null
    if ($draft.code -ne 200 -or $removed.code -ne 200) {
      Write-Host "  LEFT: event $eventId (unpublish $($draft.code), delete $($removed.code)); the next demo reset removes it" -ForegroundColor Yellow
    }
  }
  $http.Dispose()
  Write-Host "Done."
}
exit $result
