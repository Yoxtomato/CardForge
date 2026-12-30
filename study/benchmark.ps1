param(
  [ValidateSet(100,1000,5000,10000)][int[]]$Sizes = @(100,1000),
  [ValidateSet('plain','markdown')][string[]]$Modes = @('plain','markdown'),
  [ValidateRange(30,600)][int]$TimeoutSeconds = 120
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$temp = Join-Path $root '.tmp'
$exe = (Resolve-Path -LiteralPath (Join-Path $root 'node_modules\electron\dist\electron.exe')).Path
$run = Join-Path $temp ('benchmark-' + [guid]::NewGuid().ToString('N').Substring(0,10))
New-Item -ItemType Directory -Path $run -Force | Out-Null
$results = Join-Path $run 'results.json'
Write-Host "Benchmark results $results"
$previous = @{}
foreach ($key in @('ELECTRON_RUN_AS_NODE','CARDFORGE_RESTART_CHECK','CARDFORGE_DATA_DIR','CARDFORGE_BENCH_SIZE','CARDFORGE_BENCH_MODE')) {
  $previous[$key] = [Environment]::GetEnvironmentVariable($key,'Process')
}
$rows = @()
try {
  Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
  Remove-Item Env:CARDFORGE_RESTART_CHECK -ErrorAction SilentlyContinue
  $env:CARDFORGE_DATA_DIR = $run
  foreach ($size in $Sizes) {
    foreach ($mode in $Modes) {
      $env:CARDFORGE_BENCH_SIZE = "$size"
      $env:CARDFORGE_BENCH_MODE = $mode
      $base = Join-Path $run "$size-$mode"
      $proc = Start-Process -FilePath $exe -WorkingDirectory $root -ArgumentList @('study/main.cjs','--check','--performance-check') -WindowStyle Hidden -PassThru -RedirectStandardOutput "$base.log" -RedirectStandardError "$base-errors.log"
      if (!$proc.WaitForExit($TimeoutSeconds*1000)) {
        if (!$proc.HasExited) { $proc.Kill() }
        throw "$size $mode timeout after $TimeoutSeconds seconds. See $base.log"
      }
      $proc.WaitForExit()
      $log = Get-Content -LiteralPath "$base.log" -Encoding UTF8
      $line = $log | Where-Object { $_ -like 'BENCH_RESULT *' } | Select-Object -Last 1
      if ($proc.ExitCode -ne 0 -or !$line) {
        Get-Content -LiteralPath "$base-errors.log" -Tail 15 -Encoding UTF8 | Write-Host
        throw "Failed $size $mode. See $base.log"
      }
      Write-Host $line
      $rows += ($line.Substring(13) | ConvertFrom-Json)
      ConvertTo-Json -InputObject $rows -Depth 6 | Set-Content -LiteralPath $results -Encoding UTF8
    }
  }
} finally {
  foreach ($key in $previous.Keys) {
    [Environment]::SetEnvironmentVariable($key,$previous[$key],'Process')
  }
}
