<#
.SYNOPSIS
    Deploy ClearPort AI to Google Cloud Run (asia-south1 / Mumbai) using Cloud Build.
    Offloads container build to GCP Cloud Build so no local Docker daemon is required.

.EXAMPLE
    .\deploy.ps1 -ProjectId "your-gcp-project-id" -GeminiApiKey "AIza..."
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
    [string]$GeminiModel = "gemini-4-hydrogen"
)

$ErrorActionPreference = "Stop"

if (-not $ProjectId) {
    Write-Host "ERROR: Pass -ProjectId <your-gcp-project-id> or set `$env:GOOGLE_CLOUD_PROJECT first." -ForegroundColor Red
    exit 1
}

Write-Host "=== ClearPort AI — Cloud Run Deployment ($Region) ===" -ForegroundColor Cyan
Write-Host "Project : $ProjectId"
Write-Host "Service : $ServiceName"
Write-Host "Model   : $GeminiModel"

gcloud config set project $ProjectId
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "Enabling required Google Cloud APIs (Run, Cloud Build, Artifact Registry)..." -ForegroundColor Yellow
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$envVars = "GEMINI_MODEL=$GeminiModel,USE_MOCK_EXTRACTION=false"
if ($GeminiApiKey -and $GeminiApiKey -ne "your_key_here") {
    $envVars = "GEMINI_API_KEY=$GeminiApiKey,$envVars"
} else {
    Write-Host "WARNING: GEMINI_API_KEY not supplied — deploying with USE_MOCK_EXTRACTION=true fallback." -ForegroundColor Yellow
    $envVars = "GEMINI_MODEL=$GeminiModel,USE_MOCK_EXTRACTION=true"
}

Write-Host "Deploying to Cloud Run via remote Cloud Build..." -ForegroundColor Green
gcloud run deploy $ServiceName `
    --source . `
    --region $Region `
    --allow-unauthenticated `
    --memory 512Mi `
    --cpu 1 `
    --max-instances 5 `
    --set-env-vars $envVars

if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$serviceUrl = gcloud run services describe $ServiceName --region $Region --format "value(status.url)"
Write-Host "`nDeployment complete: $serviceUrl" -ForegroundColor Green
Write-Host "Verify health: $serviceUrl/health" -ForegroundColor Cyan
