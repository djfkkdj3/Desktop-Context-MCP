param(
  [Parameter(Mandatory = $true)]
  [string]$LogFile,

  [Parameter(Mandatory = $true)]
  [string]$Executable,

  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$CommandArguments
)

$ErrorActionPreference = 'Continue'
$logDirectory = Split-Path -Parent $LogFile
if ($logDirectory) {
  New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null
}

function Quote-CmdArgument([string]$Value) {
  if ($null -eq $Value) { return '""' }
  if ($Value.Length -eq 0) { return '""' }
  if ($Value -notmatch '[\s&()\[\]{}^=;!''+,`~|<>\"]') { return $Value }
  return '"' + ($Value -replace '([\\]*)"', '$1$1\"') + '"'
}

$parts = @((Quote-CmdArgument $Executable)) + ($CommandArguments | ForEach-Object { Quote-CmdArgument $_ })
$commandLine = ($parts -join ' ') + ' 2>&1'
Add-Content -Path $LogFile -Value "> $commandLine" -Encoding UTF8

& cmd.exe /d /s /c $commandLine | ForEach-Object {
  Write-Host $_
  Add-Content -Path $LogFile -Value $_ -Encoding UTF8
}
$code = $LASTEXITCODE
if ($null -eq $code) {
  $code = if ($?) { 0 } else { 1 }
}
exit [int]$code
