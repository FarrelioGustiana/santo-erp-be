<#
.SYNOPSIS
  Restores the Supabase backup into an EMPTY local PostgreSQL database for development.

.DESCRIPTION
  1. 01-prelude.sql  - roles, extensions, auth.users table, auth.uid()/auth.role() stand-ins
  2. pg_restore      - the 8 user accounts into auth.users (ids and password hashes unchanged)
  3. pg_restore      - the whole `public` schema: tables, data, functions, triggers, policies
  4. 02-row-counts.sql - compares every table's row count with the backup's 00-row-counts.txt

  Each of steps 1-3 runs in a single transaction, so a failed step leaves nothing half-written.
  Grants and object owners from Supabase are skipped: everything is owned by the user you connect as.

  The password is asked once and kept only in this process's memory.

.EXAMPLE
  .\restore-local.ps1
#>
[CmdletBinding()]
param(
  # Defaults to the santo-erp-supabase-backup folder beside the two repos.
  [string]$BackupDir = '',
  [string]$Database = 'santo_erp',
  [string]$DbHost = 'localhost',
  [int]$Port = 5432,
  [string]$User = 'postgres',
  # Skip the password prompt (trust authentication, or PGPASSWORD / pgpass already set).
  [switch]$NoPasswordPrompt
)

$ErrorActionPreference = 'Stop'

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $BackupDir) {
  $BackupDir = Join-Path $scriptDir '..\..\..\santo-erp-supabase-backup'
}

$dump = Join-Path $BackupDir 'full-database.dump'
$expectedFile = Join-Path $BackupDir '00-row-counts.txt'
$prelude = Join-Path $scriptDir '01-prelude.sql'
$countsSql = Join-Path $scriptDir '02-row-counts.sql'

foreach ($file in @($dump, $expectedFile, $prelude, $countsSql)) {
  if (-not (Test-Path -LiteralPath $file)) { throw "File not found: $file" }
}
foreach ($tool in @('psql', 'pg_restore')) {
  if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
    throw "$tool is not on PATH. Add C:\Program Files\PostgreSQL\17\bin to PATH and retry."
  }
}

$connection = @('-h', $DbHost, '-p', "$Port", '-U', $User, '-d', $Database)
$restoreFlags = @('--no-owner', '--no-privileges', '--single-transaction')

function Invoke-Step {
  param([string]$Name, [scriptblock]$Command)

  Write-Host "==> $Name" -ForegroundColor Cyan
  & $Command
  if ($LASTEXITCODE -ne 0) {
    throw "$Name failed (exit code $LASTEXITCODE). Nothing from this step was kept. " +
      "If an earlier step already ran, drop and re-create the database before retrying."
  }
}

$passwordSetHere = $false
if (-not $NoPasswordPrompt -and -not $env:PGPASSWORD) {
  $secure = Read-Host -AsSecureString "Password for PostgreSQL user '$User'"
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try {
    $env:PGPASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
  }
  finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
  }
  $passwordSetHere = $true
}

try {
  $started = Get-Date

  Invoke-Step '1/4 Prepare roles, extensions and auth.users' {
    psql @connection -v ON_ERROR_STOP=1 -q -f $prelude
  }

  Invoke-Step '2/4 Load the user accounts into auth.users' {
    pg_restore @connection @restoreFlags --data-only -n auth -t users $dump
  }

  Invoke-Step '3/4 Restore the public schema and its data (takes a few minutes)' {
    pg_restore @connection @restoreFlags -n public $dump
  }

  Write-Host '==> 4/4 Compare row counts with the backup' -ForegroundColor Cyan
  $actualLines = psql @connection -v ON_ERROR_STOP=1 -At -f $countsSql
  if ($LASTEXITCODE -ne 0) { throw 'Could not read row counts.' }

  $actual = @{}
  foreach ($line in $actualLines) {
    $parts = $line -split '\s*\|\s*'
    if ($parts.Count -eq 2) { $actual[$parts[0].Trim()] = $parts[1].Trim() }
  }

  $mismatches = @()
  $checked = 0
  foreach ($line in Get-Content -LiteralPath $expectedFile) {
    $parts = $line -split '\s*\|\s*'
    if ($parts.Count -ne 2) { continue }
    $table = $parts[0].Trim()
    if ($table -notlike 'public.*' -and $table -ne 'auth.users') { continue }

    $checked++
    $want = $parts[1].Trim()
    $got = if ($actual.ContainsKey($table)) { $actual[$table] } else { 'missing' }
    if ($got -ne $want) { $mismatches += "$table : expected $want, got $got" }
  }

  $minutes = [math]::Round(((Get-Date) - $started).TotalMinutes, 1)
  if ($mismatches.Count -gt 0) {
    $mismatches | ForEach-Object { Write-Host "  MISMATCH $_" -ForegroundColor Red }
    throw "$($mismatches.Count) of $checked tables do not match the backup."
  }

  Write-Host "Done in $minutes min: all $checked tables match the backup's row counts." -ForegroundColor Green
}
finally {
  if ($passwordSetHere) { Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue }
}
