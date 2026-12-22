<#
.SYNOPSIS
Safely rotate the Gemini API key used by MappyAI across local Vite env files and AWS Amplify.

.DESCRIPTION
Reads a new Google AI Studio Gemini API key without echoing it to logs, validates it against
Google's Gemini models endpoint, updates frontend/.env and frontend/.env.local, and updates
AWS Amplify app d2wulygbam3mgk (preserving all existing env vars) before triggering a rebuild.
#>
param(
    [string]$AppId = "d2wulygbam3mgk",
    [string]$Branch = "main",
    [string]$Region = "us-east-1",
    [string]$Model = "gemini-4-hydrogen",
    [switch]$SkipAmplify
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot

$rawKey = $env:NEW_GEMINI_API_KEY
if ([string]::IsNullOrWhiteSpace($rawKey)) {
    $sec = Read-Host "Paste your new Google AI Studio Gemini API key (input hidden)" -AsSecureString
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
    try {
        $rawKey = [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    }
}

$NewKey = ($rawKey | ForEach-Object { $_.Trim() })
if ([string]::IsNullOrWhiteSpace($NewKey) -or $NewKey.Length -lt 20) {
    throw "A valid Gemini API key is required."
}

Write-Host "1/4 Validating new Gemini API key with Google AI Studio..." -ForegroundColor Cyan
$testUrl = "https://generativelanguage.googleapis.com/v1beta/models?key=$([uri]::EscapeDataString($NewKey))"
try {
    $resp = Invoke-RestMethod -Uri $testUrl -Method Get -TimeoutSec 15
    $count = ($resp.models | Measure-Object).Count
    Write-Host "   Key verified ($count Gemini models accessible)." -ForegroundColor Green
} catch {
    throw "Gemini rejected this key. Check that the key is active in Google AI Studio: $($_.Exception.Message)"
}

function Update-EnvKey {
    param([string]$FilePath, [string]$Key, [string]$Value)
    $lines = if (Test-Path $FilePath) { @(Get-Content $FilePath) } else { @() }
    $found = $false
    for ($i = 0; $i -lt $lines.Count; $i++) {
        if ($lines[$i] -match "^\s*$([regex]::Escape($Key))\s*=") {
            $lines[$i] = "$Key=$Value"
            $found = $true
        }
    }
    if (-not $found) {
        $lines += "$Key=$Value"
    }
    Set-Content -Path $FilePath -Value $lines -Encoding UTF8
}

Write-Host "2/4 Updating frontend/.env and frontend/.env.local..." -ForegroundColor Cyan
$dotEnv = Join-Path $RepoRoot "frontend\.env"
$dotEnvLocal = Join-Path $RepoRoot "frontend\.env.local"
Update-EnvKey -FilePath $dotEnv -Key "VITE_GEMINI_API_KEY" -Value $NewKey
Update-EnvKey -FilePath $dotEnvLocal -Key "VITE_GEMINI_API_KEY" -Value $NewKey
Update-EnvKey -FilePath $dotEnvLocal -Key "VITE_GEMINI_MODEL" -Value $Model
Write-Host "   Local Vite env files updated." -ForegroundColor Green

if (-not $SkipAmplify) {
    Write-Host "3/4 Updating AWS Amplify ($AppId) environment variables..." -ForegroundColor Cyan
    $appJson = aws amplify get-app --app-id $AppId --region $Region | ConvertFrom-Json
    $envTable = @{}
    if ($appJson.app.environmentVariables) {
        $appJson.app.environmentVariables.PSObject.Properties | ForEach-Object {
            $envTable[$_.Name] = [string]$_.Value
        }
    }
    $envTable["VITE_GEMINI_API_KEY"] = $NewKey
    $envTable["VITE_GEMINI_MODEL"] = $Model

    $tmpJson = [System.IO.Path]::GetTempFileName()
    try {
        $envTable | ConvertTo-Json -Depth 4 | Set-Content -Path $tmpJson -Encoding UTF8
        aws amplify update-app --app-id $AppId --environment-variables ("file://" + $tmpJson) --region $Region | Out-Null
    } finally {
        Remove-Item -Path $tmpJson -ErrorAction SilentlyContinue
    }

    Write-Host "4/4 Triggering AWS Amplify rebuild on branch '$Branch'..." -ForegroundColor Cyan
    $job = aws amplify start-job --app-id $AppId --branch-name $Branch --job-type RELEASE --region $Region | ConvertFrom-Json
    Write-Host "   Amplify job #$($job.jobSummary.jobId) started (status: $($job.jobSummary.status))." -ForegroundColor Green

    Write-Host "5/5 Storing server-side Gemini key in AWS SSM (/heatsafe/mappy/gemini-api-key)..." -ForegroundColor Cyan
    aws ssm put-parameter --name "/heatsafe/mappy/gemini-api-key" --value $NewKey --type "SecureString" --region $Region --overwrite | Out-Null
    Write-Host "   Updated /heatsafe/mappy/gemini-api-key for heat-safe-mappy Lambda." -ForegroundColor Green
} else {
    Write-Host "3/4 Skipped AWS Amplify update (-SkipAmplify set)." -ForegroundColor Yellow
}

Write-Host "`nDone! If you previously pasted an old key in Mappy's in-app key box, open Mappy -> Key icon -> 'USE ENV KEY'." -ForegroundColor Green
