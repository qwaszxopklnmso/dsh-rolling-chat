param(
  [Alias('Profile')]
  [string]$DshProfile,
  [string]$DshHome,
  [switch]$DryRun,
  [switch]$Force
)

$ErrorActionPreference = 'Stop'
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  [Console]::Error.WriteLine('dsh-rolling-chat: Node.js is required (Node 22 or newer recommended). Install Node.js and run this script again.')
  exit 1
}

$nodeArgs = @((Join-Path $PSScriptRoot 'install.mjs'))
if ($DshProfile) { $nodeArgs += @('--profile', $DshProfile) }
if ($DshHome) { $nodeArgs += @('--dsh-home', $DshHome) }
if ($DryRun) { $nodeArgs += '--dry-run' }
if ($Force) { $nodeArgs += '--force' }

& $node.Source @nodeArgs
exit $LASTEXITCODE
