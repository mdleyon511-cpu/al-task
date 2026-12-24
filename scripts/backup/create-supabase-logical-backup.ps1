[CmdletBinding()]
param(
  [Parameter()]
  [ValidatePattern('^[a-z0-9]{20}
  [string]$ProjectRef = "wcflyotjvxekzfwgrzmr"
)

$ErrorActionPreference = "Stop"
$repoRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot "../.."))
$cli = Join-Path $repoRoot "node_modules/.bin/supabase.cmd"
$storageScript = Join-Path $PSScriptRoot "create-supabase-storage-backup.mjs"
$backupRoot = Join-Path $repoRoot "backups"
$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$destination = Join-Path $backupRoot "$ProjectRef-$timestamp"

if (-not (Test-Path -LiteralPath $cli -PathType Leaf)) {
  throw "Supabase CLI is not installed locally. Run npm ci in the AL Task project first."
}
if (-not (Test-Path -LiteralPath $storageScript -PathType Leaf)) {
  throw "Storage backup helper is missing."
}
New-Item -ItemType Directory -Path $destination -Force | Out-Null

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

$previousProjectRef = $env:SUPABASE_PROJECT_REF
$previousBackupDir = $env:AL_TASK_BACKUP_DIR
$previousUrl = $env:SUPABASE_URL

try {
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

  if (-not $env:SUPABASE_URL) { $env:SUPABASE_URL = "https://$ProjectRef.supabase.co" }
  $env:SUPABASE_PROJECT_REF = $ProjectRef
  $env:AL_TASK_BACKUP_DIR = $destination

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
      auth_users_and_auth_data = "included in data.sql per current Supabase platform restore guide; not independently restore-tested"
      storage_bucket_metadata = "database metadata included; bucket configuration also recorded in storage/manifest.json"
      storage_object_bytes = "exported separately under storage/files with per-object SHA-256"
      auth_storage_schema_source = "auth-storage.sql is for review/extraction of custom policies and triggers only; do not restore it wholesale"
      extension_managed_schemas = "filtered by Supabase CLI"
    }
    restore_drill = "not_performed"
  }
  $manifestPath = Join-Path $destination "manifest.json"
  $manifest | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $manifestPath -Encoding UTF8

  Write-Host ""
  Write-Host "Database + Storage export complete: $destination"
  Write-Host "Manifest: $manifestPath"
  Write-Warning "Exports are plaintext and contain sensitive Auth/database data. Encrypt before off-site storage. No restore drill has been performed."
}
catch {
  Write-Error $_.Exception.Message
  throw
}
finally {
  if ($null -eq $previousProjectRef) { Remove-Item Env:SUPABASE_PROJECT_REF -ErrorAction SilentlyContinue } else { $env:SUPABASE_PROJECT_REF = $previousProjectRef }
  if ($null -eq $previousBackupDir) { Remove-Item Env:AL_TASK_BACKUP_DIR -ErrorAction SilentlyContinue } else { $env:AL_TASK_BACKUP_DIR = $previousBackupDir }
  if ($null -eq $previousUrl) { Remove-Item Env:SUPABASE_URL -ErrorAction SilentlyContinue } else { $env:SUPABASE_URL = $previousUrl }
}
)]
  [string]$ProjectRef = "wcflyotjvxekzfwgrzmr"
)

$ErrorActionPreference = "Stop"
$repoRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot "../.."))
$cli = Join-Path $repoRoot "node_modules/.bin/supabase.cmd"
$storageScript = Join-Path $PSScriptRoot "create-supabase-storage-backup.mjs"
$backupRoot = Join-Path $repoRoot "backups"
$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$destination = Join-Path $backupRoot "$ProjectRef-$timestamp"

if (-not (Test-Path -LiteralPath $cli -PathType Leaf)) {
  throw "Supabase CLI is not installed locally. Run npm ci in the AL Task project first."
}
if (-not (Test-Path -LiteralPath $storageScript -PathType Leaf)) {
  throw "Storage backup helper is missing."
}
New-Item -ItemType Directory -Path $destination -Force | Out-Null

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

$previousProjectRef = $env:SUPABASE_PROJECT_REF
$previousBackupDir = $env:AL_TASK_BACKUP_DIR
$previousUrl = $env:SUPABASE_URL

try {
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

  if (-not $env:SUPABASE_URL) { $env:SUPABASE_URL = "https://$ProjectRef.supabase.co" }
  $env:SUPABASE_PROJECT_REF = $ProjectRef
  $env:AL_TASK_BACKUP_DIR = $destination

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
      auth_users_and_auth_data = "included in data.sql per current Supabase platform restore guide; not independently restore-tested"
      storage_bucket_metadata = "database metadata included; bucket configuration also recorded in storage/manifest.json"
      storage_object_bytes = "exported separately under storage/files with per-object SHA-256"
      auth_storage_schema_source = "auth-storage.sql is for review/extraction of custom policies and triggers only; do not restore it wholesale"
      extension_managed_schemas = "filtered by Supabase CLI"
    }
    restore_drill = "not_performed"
  }
  $manifestPath = Join-Path $destination "manifest.json"
  $manifest | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $manifestPath -Encoding UTF8

  Write-Host ""
  Write-Host "Database + Storage export complete: $destination"
  Write-Host "Manifest: $manifestPath"
  Write-Warning "Exports are plaintext and contain sensitive Auth/database data. Encrypt before off-site storage. No restore drill has been performed."
}
catch {
  Write-Error $_.Exception.Message
  throw
}
finally {
  if ($null -eq $previousProjectRef) { Remove-Item Env:SUPABASE_PROJECT_REF -ErrorAction SilentlyContinue } else { $env:SUPABASE_PROJECT_REF = $previousProjectRef }
  if ($null -eq $previousBackupDir) { Remove-Item Env:AL_TASK_BACKUP_DIR -ErrorAction SilentlyContinue } else { $env:AL_TASK_BACKUP_DIR = $previousBackupDir }
  if ($null -eq $previousUrl) { Remove-Item Env:SUPABASE_URL -ErrorAction SilentlyContinue } else { $env:SUPABASE_URL = $previousUrl }
}
