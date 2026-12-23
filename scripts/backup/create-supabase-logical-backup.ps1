[CmdletBinding()]
param(
  [Parameter()]
  [ValidatePattern('^[a-z0-9]{20}$')]
  [string]$ProjectRef = "wcflyotjvxekzfwgrzmr"
)

$ErrorActionPreference = "Stop"
$repoRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot "../.."))
$cli = Join-Path $repoRoot "node_modules/.bin/supabase.cmd"
$backupRoot = Join-Path $repoRoot "backups"
$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$destination = Join-Path $backupRoot "$ProjectRef-$timestamp"

if (-not (Test-Path -LiteralPath $cli -PathType Leaf)) {
  throw "Supabase CLI is not installed locally. Run npm ci in the AL Task project first."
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
  if ($LASTEXITCODE -ne 0) { throw "$Name failed (exit code $LASTEXITCODE). No manifest was written." }
  if (-not (Test-Path -LiteralPath $OutputFile -PathType Leaf)) { throw "$Name did not create its expected output file." }
  $item = Get-Item -LiteralPath $OutputFile
  if ($item.Length -le 0) { throw "$Name produced an empty file." }
  Write-Host "$Name saved ($([math]::Round($item.Length / 1KB, 1)) KB)."
}

$rolesFile = Join-Path $destination "roles.sql"
$schemaFile = Join-Path $destination "schema.sql"
$dataFile = Join-Path $destination "data.sql"

try {
  # CLI authentication and database-password prompts are handled by Supabase CLI.
  # Credentials are never embedded in this script or written to the repository.
  Invoke-SupabaseDump -Name "Database roles export" -Arguments @(
    "db", "dump", "--remote=$ProjectRef", "--file=$rolesFile", "--role-only"
  ) -OutputFile $rolesFile

  Invoke-SupabaseDump -Name "Database schema export" -Arguments @(
    "db", "dump", "--remote=$ProjectRef", "--file=$schemaFile"
  ) -OutputFile $schemaFile

  Invoke-SupabaseDump -Name "Database data export" -Arguments @(
    "db", "dump", "--remote=$ProjectRef", "--file=$dataFile", "--data-only", "--use-copy"
  ) -OutputFile $dataFile

  $files = @($rolesFile, $schemaFile, $dataFile) | ForEach-Object {
    $item = Get-Item -LiteralPath $_
    $hash = Get-FileHash -LiteralPath $_ -Algorithm SHA256
    [ordered]@{ file = $item.Name; bytes = $item.Length; sha256 = $hash.Hash.ToLowerInvariant() }
  }
  $manifest = [ordered]@{
    project_ref = $ProjectRef
    created_at_utc = [DateTime]::UtcNow.ToString("o")
    verification_status = "created_not_restore_verified"
    files = $files
    scope = [ordered]@{
      database_schema_and_data = "included"
      custom_roles = "separate roles.sql export"
      auth_users = "not included by db dump; export and protect separately"
      storage_objects = "not included by db dump; export objects separately"
      extension_managed_schemas = "excluded by Supabase CLI"
    }
    restore_drill = "not_performed"
  }
  $manifestPath = Join-Path $destination "manifest.json"
  $manifest | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $manifestPath -Encoding UTF8

  Write-Host ""
  Write-Host "Logical export complete: $destination"
  Write-Host "Manifest: $manifestPath"
  Write-Warning "This is not a complete Supabase backup. Auth/Storage data are separate, and no restore drill has been performed."
}
catch {
  Write-Error $_.Exception.Message
  throw
}
