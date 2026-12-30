$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$temp = Join-Path $root '.tmp'
New-Item -ItemType Directory -Path $temp -Force | Out-Null
$exe = (Resolve-Path (Join-Path $root 'node_modules\electron\dist\electron.exe')).Path
$previous = @{}
foreach ($key in @('ELECTRON_RUN_AS_NODE','CARDFORGE_DATA_DIR','CARDFORGE_RESTART_CHECK')) {
  $previous[$key] = [Environment]::GetEnvironmentVariable($key,'Process')
}
function Invoke-StudyCheck([string]$stage) {
  $log = Join-Path $temp "l01-$stage.log"
  $errors = Join-Path $temp "l01-$stage-errors.log"
  $params = @('study/main.cjs','--check')
  if ($stage -eq 'mcp') { $params += '--mcp-check' }
  if ($stage -eq 'demo') { $params += '--demo-check' }
  if ($stage -eq 'keys') { $params += '--keys-check' }
  if ($stage -eq 'find') { $params += '--find-check' }
  if ($stage -eq 'width') { $params += '--width-check' }
  if ($stage -eq 'markdown') { $params += '--markdown-check' }
  if ($stage -eq 'excerpt') { $params += '--excerpt-check' }
  if ($stage -eq 'structure') { $params += '--structure-check' }
  $process = Start-Process -FilePath $exe -WorkingDirectory $root -ArgumentList $params -WindowStyle Hidden -Wait -PassThru -RedirectStandardOutput $log -RedirectStandardError $errors
  Get-Content -LiteralPath $log,$errors -Encoding UTF8 | ForEach-Object { Write-Host $_ }
  if ($process.ExitCode -ne 0) { throw "Check exit code $($process.ExitCode)" }
  return (Get-Content -LiteralPath $log -Raw -Encoding UTF8)
}
try {
  $env:CARDFORGE_DATA_DIR = Join-Path $temp 'study-check'
  Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
  Remove-Item Env:CARDFORGE_RESTART_CHECK -ErrorAction SilentlyContinue
  $log = Invoke-StudyCheck 'full'
  if ($log -notmatch 'PASS L01 ready for restart') { throw 'First run incomplete' }
  if ($log -notmatch 'CHECK_PROFILE [^\r\n]+[\\/](study-check-[a-zA-Z0-9]{6})') { throw 'Cannot find test profile' }
  $env:CARDFORGE_RESTART_CHECK = $Matches[1]
  $log = Invoke-StudyCheck 'restart'
  if ([regex]::Matches($log,'PASS cold restart').Count -ne 2) { throw 'Restart check incomplete' }
  Remove-Item Env:CARDFORGE_RESTART_CHECK
  $log = Invoke-StudyCheck 'structure'
  if ($log -notmatch 'PASS structure end-to-end') { throw 'Structure check incomplete' }
  $log = Invoke-StudyCheck 'mcp'
  if ($log -notmatch 'PASS MCP end-to-end') { throw 'MCP check incomplete' }
  $log = Invoke-StudyCheck 'demo'
  if ([regex]::Matches($log,'PASS demo ').Count -ne 2) { throw 'Demo check incomplete' }
  $log = Invoke-StudyCheck 'keys'
  if ($log -notmatch 'PASS keys media') { throw 'Card shortcuts check incomplete' }
  $log = Invoke-StudyCheck 'find'
  if ($log -notmatch 'PASS linked card') { throw 'Find and links check incomplete' }
  $log = Invoke-StudyCheck 'width'
  if ($log -notmatch 'PASS adaptive widths' -or $log -notmatch 'PASS resize at zoom' -or $log -notmatch 'PASS group widths') { throw 'Card width check incomplete' }
  $log = Invoke-StudyCheck 'excerpt'
  if ($log -notmatch 'PASS PDF excerpts') { throw 'PDF excerpt check incomplete' }
  $log = Invoke-StudyCheck 'markdown'
  if ($log -notmatch 'PASS Markdown') { throw 'Markdown check incomplete' }
} finally {
  foreach ($key in $previous.Keys) {
    [Environment]::SetEnvironmentVariable($key,$previous[$key],'Process')
  }
}
