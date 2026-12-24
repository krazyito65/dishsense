<#
.SYNOPSIS
  Interactive helper to connect DishSense to your dedicated Firebase project (Blaze free tier).
#>
param(
  [string]$ProjectId
)

$ErrorActionPreference = "Stop"

Write-Host "=== DishSense Firebase Setup Helper ===" -ForegroundColor Cyan
Write-Host ""
Write-Host "Free-tier checklist before continuing:"
Write-Host "  1. Create a dedicated Firebase project (separate from other apps)."
Write-Host "  2. Upgrade to Blaze and set a `$2/month Google Cloud billing budget alert."
Write-Host "  3. Provision Cloud Storage in us-central1 (required for 5 GB Always Free tier)."
Write-Host "  4. Enable Authentication -> Google Sign-In (disable Anonymous & Email/Password)."
Write-Host "  5. Enable Cloud Firestore, Cloud Functions (nodejs24), and Firebase Hosting."
Write-Host "  6. Obtain a free USDA FoodData Central key at https://fdc.nal.usda.gov/api-key-signup"
Write-Host "  7. Optional: build the offline USDA FTS5 database (cd worker; uv run python scripts/build_usda_db.py)"
Write-Host "     and pull a dedicated vision model (OLLAMA_VISION_MODEL=qwen3.5:9b) for hybrid photo analysis."
Write-Host ""

if (-not $ProjectId) {
  $ProjectId = Read-Host "Enter your Firebase Project ID (e.g. my-dishsense-app)"
}

if ([string]::IsNullOrWhiteSpace($ProjectId)) {
  throw "Project ID is required."
}

$firebaserc = @{
  projects = @{
    default = $ProjectId
  }
  targets = @{
    $ProjectId = @{
      hosting = @{
        app = @($ProjectId)
      }
    }
  }
} | ConvertTo-Json -Depth 5
Set-Content -Path ".firebaserc" -Value $firebaserc -Encoding UTF8
Write-Host "Created .firebaserc targeting '$ProjectId'." -ForegroundColor Green

foreach ($target in @(
  @{ Src = ".env.example"; Dst = "apps/web/.env" },
  @{ Src = ".env.example"; Dst = "apps/mobile/.env" },
  @{ Src = "worker/.env.example"; Dst = "worker/.env" }
)) {
  if ((Test-Path $target.Src) -and -not (Test-Path $target.Dst)) {
    Copy-Item -Path $target.Src -Destination $target.Dst
    Write-Host "Created $($target.Dst) from template. Fill in real values locally." -ForegroundColor Yellow
  }
}

$saPath = "worker/secrets/service-account.json"
if (-not (Test-Path "worker/secrets")) {
  New-Item -ItemType Directory -Path "worker/secrets" | Out-Null
}
if (-not (Test-Path $saPath)) {
  Write-Host "Next: Download a Firebase Admin Service Account JSON and save it to: $saPath" -ForegroundColor Yellow
} else {
  Write-Host "Found worker service account key at $saPath" -ForegroundColor Green
}

Write-Host ""
Write-Host "Then run: npx firebase-tools login; npx firebase-tools deploy" -ForegroundColor Cyan
