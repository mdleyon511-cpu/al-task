[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidatePattern('^[a-z0-9]{20}$')]
  [string]$ProjectRef
)

$ErrorActionPreference = "Stop"
$previousProjectRef = $env:SUPABASE_PROJECT_REF
$previousBackupDir = $env:AL_TASK_BACKUP_DIR
$previousUrl = $env:SUPABASE_URL

# Never silently export whichever project happens to be configured in the shell.
if (-not $env:SUPABASE_SERVICE_ROLE_KEY) {
  throw "SUPABASE_SERVICE_ROLE_KEY must be configured in the protected operator session; never paste it into chat or source control."
}
if ($env:SUPABASE_PROJECT_REF -and $env:SUPABASE_PROJECT_REF -cne $ProjectRef) {
  throw "The existing SUPABASE_PROJECT_REF does not match -ProjectRef. Refusing to mix projects."
}

$expectedHost = "$ProjectRef.supabase.co"
$expectedUrl = "https://$expectedHost"
$backupSupabaseUrl = if ([string]::IsNullOrWhiteSpace($env:SUPABASE_URL)) {
  $expectedUrl
} else {
  $env:SUPABASE_URL
}
try {
  $supabaseUri = [System.Uri]$backupSupabaseUrl
}
catch {
  throw "SUPABASE_URL is not a valid absolute URL."
}
if (
  $supabaseUri.Scheme -cne "https" -or
  $supabaseUri.Host -cne $expectedHost -or
  $supabaseUri.UserInfo -or
  $supabaseUri.AbsolutePath -ne "/" -or
  $supabaseUri.Query -or
  $supabaseUri.Fragment
) {
  throw "SUPABASE_URL must be the HTTPS project URL for -ProjectRef ($expectedUrl). Refusing a cross-project backup."
}

$confirmation = Read-Host "Type BACKUP SOURCE $ProjectRef to confirm the exact source project"
if ($confirmation -cne "BACKUP SOURCE $ProjectRef") {
  throw "Backup cancelled: source-project confirmation did not match."
}

$repoRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot "../.."))
$cli = Join-Path $repoRoot "node_modules/.bin/supabase.cmd"
$storageScript = Join-Path $PSScriptRoot "create-supabase-storage-backup.mjs"
$backupRoot = Join-Path $repoRoot "backups"
$timestamp = Get-Date -Format "yyyyMMdd-HHmmss-fff"
$destination = Join-Path $backupRoot "$ProjectRef-$timestamp"

if (-not (Test-Path -LiteralPath $cli -PathType Leaf)) {
  throw "Supabase CLI is not installed locally. Run npm ci in the AL Task project first."
}
if (-not (Test-Path -LiteralPath $storageScript -PathType Leaf)) {
  throw "Storage backup helper is missing."
}
if (Test-Path -LiteralPath $destination) {
  throw "Backup destination already exists; refusing to reuse or overwrite it."
}

function Invoke-SupabaseDump {
  param(
    [Parameter(Mandatory = $true)][string]$Name,
    [Parameter(Mandatory = $true)][string[]]$Arguments,
    [Parameter(Mandatory = $true)][string]$OutputFile
  )
  Write-Host "Creating $Name ..."
  & $cli @Arguments
  if ($LASTEXITCODE -ne 0) { throw "$Name failed (exit code $LASTEXITCODE). No complete backup manifest was written." }
  if (-not (Test-Path -LiteralPath $OutputFile -PathType Leaf)) { throw "$Name did not create its expected output file." }
  $item = Get-Item -LiteralPath $OutputFile
  if ($item.Length -le 0) { throw "$Name produced an empty file." }
  Write-Host "$Name saved ($([math]::Round($item.Length / 1KB, 1)) KB)."
}

$rolesFile = Join-Path $destination "roles.sql"
$schemaFile = Join-Path $destination "schema.sql"
$dataFile = Join-Path $destination "data.sql"
$authStorageFile = Join-Path $destination "auth-storage.sql"

$completed = $false

try {
  $env:SUPABASE_URL = $backupSupabaseUrl
  New-Item -ItemType Directory -Path $destination | Out-Null
  $env:SUPABASE_PROJECT_REF = $ProjectRef
  $env:AL_TASK_BACKUP_DIR = $destination

  Invoke-SupabaseDump -Name "Database roles export" -Arguments @(
    "db", "dump", "--remote=$ProjectRef", "--file=$rolesFile", "--role-only"
  ) -OutputFile $rolesFile

  Invoke-SupabaseDump -Name "Database schema export" -Arguments @(
    "db", "dump", "--remote=$ProjectRef", "--file=$schemaFile"
  ) -OutputFile $schemaFile

  Invoke-SupabaseDump -Name "Database data export" -Arguments @(
    "db", "dump", "--remote=$ProjectRef", "--file=$dataFile", "--data-only", "--use-copy"
  ) -OutputFile $dataFile

  # This file is a source for extracting custom policies/triggers only. Never restore it wholesale:
  # the auth and storage service schemas are managed by Supabase.
  Invoke-SupabaseDump -Name "Auth and Storage policy/trigger source export" -Arguments @(
    "db", "dump", "--remote=$ProjectRef", "--file=$authStorageFile", "--schema=auth,storage"
  ) -OutputFile $authStorageFile

  Write-Host "Exporting Storage objects and verifying local SHA-256 checksums ..."
  & node $storageScript
  if ($LASTEXITCODE -ne 0) { throw "Storage object backup failed (exit code $LASTEXITCODE). No complete backup manifest was written." }

  $files = @($rolesFile, $schemaFile, $dataFile, $authStorageFile) | ForEach-Object {
    $item = Get-Item -LiteralPath $_
    $hash = Get-FileHash -LiteralPath $_ -Algorithm SHA256
    [ordered]@{ file = $item.Name; bytes = $item.Length; sha256 = $hash.Hash.ToLowerInvariant() }
  }
  $storageManifest = Join-Path $destination "storage/manifest.json"
  if (-not (Test-Path -LiteralPath $storageManifest -PathType Leaf)) {
    throw "Storage helper did not create storage/manifest.json."
  }
  $storage = Get-Content -LiteralPath $storageManifest -Raw | ConvertFrom-Json
  if ($storage.source_project_ref -cne $ProjectRef) {
    throw "Storage manifest source project does not match the database export project. Refusing to write a combined manifest."
  }

  $manifest = [ordered]@{
    project_ref = $ProjectRef
    created_at_utc = [DateTime]::UtcNow.ToString("o")
    verification_status = "created_checksums_verified_restore_not_verified"
    files = $files
    storage_manifest = [ordered]@{
      file = "storage/manifest.json"
      bucket_count = $storage.bucket_count
      object_count = $storage.object_count
    }
    scope = [ordered]@{
      database_schema_and_data = "included"
      custom_roles = "separate roles.sql export"
      auth_users_and_auth_data = "included in data.sql (Auth data includes auth.users, password hashes, MFA factor secrets, and active refresh tokens); managed schema definitions and custom policies/triggers require separate handling"
      storage_bucket_metadata = "Storage schema metadata included in data.sql; bucket configuration is also inventoried in storage/manifest.json"
      storage_object_bytes = "exported separately under storage/files with per-object SHA-256"
      auth_storage_schema_source = "auth-storage.sql is for review/extraction of custom policies and triggers only; do not restore it wholesale"
      extension_managed_schemas = "filtered by Supabase CLI"
    }
    restore_drill = "not_performed"
  }
  $manifestPath = Join-Path $destination "manifest.json"
  $manifest | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $manifestPath -Encoding UTF8

  Write-Host ""
  $completed = $true
  Write-Host "Database + Storage export complete: $destination"
  Write-Host "Manifest: $manifestPath"
  Write-Warning "Exports are plaintext and contain sensitive Auth/database data. Encrypt before off-site storage. No restore drill has been performed."
}
catch {
  $failure = $_
  if (-not $completed -and (Test-Path -LiteralPath $destination)) {
    try {
      Remove-Item -LiteralPath $destination -Recurse -Force -ErrorAction Stop
      Write-Warning "Removed incomplete backup output after failure."
    }
    catch {
      Write-Warning "Could not remove incomplete backup output automatically; treat it as sensitive and delete it securely after investigation."
    }
  }
  throw $failure
}
finally {
  if ($null -eq $previousProjectRef) { Remove-Item Env:SUPABASE_PROJECT_REF -ErrorAction SilentlyContinue } else { $env:SUPABASE_PROJECT_REF = $previousProjectRef }
  if ($null -eq $previousBackupDir) { Remove-Item Env:AL_TASK_BACKUP_DIR -ErrorAction SilentlyContinue } else { $env:AL_TASK_BACKUP_DIR = $previousBackupDir }
  if ($null -eq $previousUrl) { Remove-Item Env:SUPABASE_URL -ErrorAction SilentlyContinue } else { $env:SUPABASE_URL = $previousUrl }
}
