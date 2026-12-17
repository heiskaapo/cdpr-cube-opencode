param(
  [string]$Port = "all"
)

$ErrorActionPreference = "Stop"
$cli = "C:\Users\aapoh\AppData\Local\Programs\Arduino IDE\resources\app\lib\backend\resources\arduino-cli.exe"
if (-not (Test-Path $cli)) {
  $cmd = Get-Command arduino-cli -ErrorAction SilentlyContinue
  if ($cmd) { $cli = $cmd.Source } else { throw "arduino-cli not found." }
}

$ports = @()
if ($Port -eq "all" -or $Port -eq "auto") {
  $found = Get-CimInstance Win32_PnPEntity -Filter "PNPClass='Ports' AND Present=True" |
    Where-Object { $_.DeviceID -match "VID_2E8A&PID_(000A|8042|010A|800A|810A)" } |
    ForEach-Object { if ($_.Name -match "\b(COM\d+)\b") { $Matches[1].ToUpper() } } |
    Sort-Object { [int]($_ -replace '^COM', '') } -Unique
  if (-not $found) { throw "No Seeed XIAO RP2040 COM port found on USB." }
  $ports = if ($Port -eq "auto") { @($found | Select-Object -First 1) } else { @($found) }
} else {
  $ports = @($Port.Split(",") | ForEach-Object { $_.Trim().ToUpper() } | Where-Object { $_ })
}

$sketch = Join-Path $PSScriptRoot "stepper_control"
$buildDir = Join-Path $env:TEMP "cdpr_xiao_rp2040_build"
New-Item -ItemType Directory -Force -Path $buildDir | Out-Null

Write-Host "Compiling stepper_control (rp2040:rp2040:seeed_xiao_rp2040)..."
& $cli compile --fqbn "rp2040:rp2040:seeed_xiao_rp2040" --output-dir $buildDir $sketch
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

foreach ($p in $ports) {
  Write-Host "Uploading stepper_control -> $p..."
  & $cli upload --fqbn "rp2040:rp2040:seeed_xiao_rp2040" --port $p --input-dir $buildDir $sketch
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  Write-Host "Flash complete on $p."
}
Write-Host "All $($ports.Count) XIAO RP2040 board(s) flashed: $($ports -join ', ')."
