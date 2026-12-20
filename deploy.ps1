<#
.SYNOPSIS
    Deploy ClearPort AI to Google Cloud Run (asia-south1 / Mumbai) via Cloud Build.
    - Reads GEMINI_API_KEY & GEMINI_MODEL silently from local .env (never prints or bakes secrets).
    - Enforces --min-instances 0 --max-instances 1 --concurrency 80 for $0 idle spend & SQLite consistency.
    - Offloads Docker image build to GCP Cloud Build (zero local Docker RAM/battery usage).

.EXAMPLE
    .\deploy.ps1 -ProjectId "clearport-ai-prod"
#>

param(
    [Parameter(Mandatory = $false)]
    [string]$ProjectId = $env:GOOGLE_CLOUD_PROJECT,

    [Parameter(Mandatory = $false)]
    [string]$Region = "asia-south1",

    [Parameter(Mandatory = $false)]
    [string]$ServiceName = "clearport-ai",

    [Parameter(Mandatory = $false)]
    [string]$GeminiApiKey = $env:GEMINI_API_KEY,

    [Parameter(Mandatory = $false)]
    [string]$GeminiModel = $env:GEMINI_MODEL
)

$ErrorActionPreference = "Stop"

# Silently load GEMINI_API_KEY and GEMINI_MODEL from local .env when not passed via env/params
$dotenvPath = Join-Path $PSScriptRoot ".env"
if (Test-Path $dotenvPath) {
    foreach ($line in Get-Content -Path $dotenvPath) {
        $trimmed = $line.Trim()
        if (-not $trimmed -or $trimmed.StartsWith("#")) { continue }
        $idx = $trimmed.IndexOf("=")
        if ($idx -lt 1) { continue }
        $k = $trimmed.Substring(0, $idx).Trim()
        $v = $trimmed.Substring($idx + 1).Trim().Trim('"').Trim("'")
        if ($k -eq "GEMINI_API_KEY" -and -not $GeminiApiKey) { $GeminiApiKey = $v }
        if ($k -eq "GEMINI_MODEL" -and -not $GeminiModel) { $GeminiModel = $v }
    }
}

if (-not $GeminiModel) { $GeminiModel = "gemini-4-helium" }

if (-not $ProjectId) {
    $ProjectId = (gcloud config get-value project 2>$null).Trim()
}
if (-not $ProjectId -or $ProjectId -eq "(unset)") {
    Write-Host "ERROR: Pass -ProjectId <your-gcp-project-id> or run 'gcloud config set project <id>' first." -ForegroundColor Red
    exit 1
}

$activeAccount = (gcloud config get-value account 2>$null).Trim()
$hasKey = [bool]($GeminiApiKey -and $GeminiApiKey -ne "your_key_here")

Write-Host "=== ClearPort AI — Cloud Run Deployment ($Region) ===" -ForegroundColor Cyan
Write-Host "Account : $activeAccount"
Write-Host "Project : $ProjectId"
Write-Host "Service : $ServiceName"
Write-Host "Model   : $GeminiModel"
Write-Host "Scaling : min-instances=0, max-instances=1, concurrency=80 (512Mi / 1 vCPU)"
Write-Host "API Key : $(if ($hasKey) { 'Loaded from env/.env (redacted)' } else { 'NOT SET — mock fallback only' })"

gcloud config set project $ProjectId | Out-Null
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "Enabling required Google Cloud APIs (Run, Cloud Build, Artifact Registry)..." -ForegroundColor Yellow
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

# Write ephemeral env-vars YAML file so GEMINI_API_KEY never appears in process argv/history
$envYamlPath = Join-Path ([System.IO.Path]::GetTempPath()) ("clearport-env-" + [guid]::NewGuid().ToString("N") + ".yaml")
$yamlLines = @(
    "GEMINI_MODEL: `"$GeminiModel`""
    "USE_MOCK_EXTRACTION: `"$(if ($hasKey) { 'false' } else { 'true' })`""
)
if ($hasKey) {
    $escapedKey = $GeminiApiKey.Replace('\', '\\').Replace('"', '\"')
    $yamlLines += "GEMINI_API_KEY: `"$escapedKey`""
}

try {
    [System.IO.File]::WriteAllLines($envYamlPath, $yamlLines, (New-Object System.Text.UTF8Encoding($false)))

    Write-Host "Deploying to Cloud Run via remote Cloud Build..." -ForegroundColor Green
    gcloud run deploy $ServiceName `
        --source . `
        --region $Region `
        --allow-unauthenticated `
        --memory 512Mi `
        --cpu 1 `
        --min-instances 0 `
        --max-instances 1 `
        --concurrency 80 `
        --timeout 120 `
        --env-vars-file $envYamlPath

    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
    if (Test-Path $envYamlPath) {
        Remove-Item -Path $envYamlPath -Force -ErrorAction SilentlyContinue
    }
}

$serviceUrl = (gcloud run services describe $ServiceName --region $Region --format "value(status.url)").Trim()
Write-Host "`nDeployment complete: $serviceUrl" -ForegroundColor Green
Write-Host "Verify health: $serviceUrl/health" -ForegroundColor Cyan
