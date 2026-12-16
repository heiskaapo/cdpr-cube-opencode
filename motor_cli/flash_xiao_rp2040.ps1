param(
  [string]$Port = "auto"
)

$ErrorActionPreference = "Stop"
$cli = "C:\Users\aapoh\AppData\Local\Programs\Arduino IDE\resources\app\lib\backend\resources\arduino-cli.exe"
if (-not (Test-Path $cli)) {
  $cmd = Get-Command arduino-cli -ErrorAction SilentlyContinue
  if ($cmd) { $cli = $cmd.Source } else { throw "arduino-cli not found." }
}

if ($Port -eq "auto") {
  $p = Get-CimInstance Win32_PnPEntity -Filter "PNPClass='Ports' AND Present=True" |
    Where-Object { $_.DeviceID -match "VID_2E8A&PID_(000A|8042|010A|800A|810A)" } |
    Select-Object -First 1
  if (-not $p) { throw "No Seeed XIAO RP2040 COM port found on USB." }
  if ($p.Name -match "\b(COM\d+)\b") { $Port = $Matches[1] } else { throw "Could not parse COM port from $($p.Name)" }
}

$sketch = Join-Path $PSScriptRoot "stepper_control"
Write-Host "Compiling & flashing stepper_control -> $Port (rp2040:rp2040:seeed_xiao_rp2040)..."
& $cli compile --upload --fqbn "rp2040:rp2040:seeed_xiao_rp2040" --port $Port $sketch
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Write-Host "Flash complete on $Port."
