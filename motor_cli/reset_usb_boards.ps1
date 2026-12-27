param(
  [switch]$HubRestartOnly,
  [switch]$NoHubRestart
)

$ErrorActionPreference = 'Continue'

function Test-IsAdmin {
  ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator
  )
}

Write-Host "=== CDPR XIAO USB Soft-Reset & Recovery ==="

# 1. Clean up any stuck serial-bridge.ps1 handles that could lock COM ports in pending-delete state
$stale = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -eq 'powershell.exe' -and $_.CommandLine -match 'serial-bridge\.ps1' }
if ($stale) {
  Write-Host "Closing $($stale.Count) stale serial-bridge process(es)..."
  foreach ($p in $stale) {
    try { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue } catch {}
  }
  Start-Sleep -Milliseconds 300
}

# 2. Soft-reboot every currently reachable XIAO board sequentially (electrically detaches D+ for 350 ms)
if (-not $HubRestartOnly) {
  $ports = Get-CimInstance Win32_PnPEntity -Filter "PNPClass='Ports' AND Present=True" -ErrorAction SilentlyContinue |
    Where-Object { $_.DeviceID -match 'VID_2E8A&PID_(000A|8042|010A|800A|810A)' } |
    ForEach-Object { if ($_.Name -match '\b(COM\d+)\b') { $Matches[1].ToUpper() } } |
    Sort-Object { [int]($_ -replace '^COM', '') } -Unique

  if ($ports) {
    Write-Host "Sending USB soft-reset (REBOOT) to: $($ports -join ', ')"
    foreach ($port in $ports) {
      $sp = $null
      try {
        $sp = New-Object System.IO.Ports.SerialPort $port, 115200, 'None', 8, 'One'
        $sp.DtrEnable = $true
        $sp.RtsEnable = $true
        $sp.ReadTimeout = 500
        $sp.WriteTimeout = 1000
        $sp.Open()
        Start-Sleep -Milliseconds 60
        $sp.Write("REBOOT`n")
        Start-Sleep -Milliseconds 60
        Write-Host "  $port -> REBOOT sent"
      } catch {
        Write-Host "  $port -> skipped ($($_.Exception.Message))"
      } finally {
        if ($sp) {
          try { $sp.DtrEnable = $false } catch {}
          try { if ($sp.IsOpen) { $sp.Close() } } catch {}
          try { $sp.Dispose() } catch {}
        }
      }
      # Stagger re-enumeration so Single-TT hubs do not enumerate all 4 boards simultaneously
      Start-Sleep -Milliseconds 1500
    }
    Write-Host "Waiting 3.0 s for XIAO boards to settle on USB..."
    Start-Sleep -Milliseconds 3000
  }
}

# 3. Check if any XIAO is still missing (<4) or stuck in Code 43 (VID_0000 / Status != OK)
$livePorts = @(Get-CimInstance Win32_PnPEntity -Filter "PNPClass='Ports' AND Present=True" -ErrorAction SilentlyContinue |
  Where-Object { $_.DeviceID -match 'VID_2E8A&PID_(000A|8042|010A|800A|810A)' })
$usbErrors = @(Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue |
  Where-Object { $_.InstanceId -like '*VID_0000*' -or ($_.InstanceId -like '*VID_2E8A*' -and $_.Status -ne 'OK') })

if (-not $NoHubRestart -and ($HubRestartOnly -or $usbErrors.Count -gt 0 -or $livePorts.Count -lt 4)) {
  $targets = @()
  foreach ($e in $usbErrors) { $targets += $e.InstanceId }
  $hubs = @(Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue |
    Where-Object { $_.InstanceId -like 'USB\VID_05E3&PID_0610*' -or $_.InstanceId -like 'USB\VID_05E3&PID_0626*' })
  foreach ($h in $hubs) { $targets += $h.InstanceId }
  $targets = $targets | Select-Object -Unique

  if ($targets.Count -gt 0) {
    if (Test-IsAdmin) {
      Write-Host "Restarting USB hub / faulted device(s) via pnputil (no physical unplug needed)..."
      foreach ($id in $targets) {
        Write-Host "  pnputil /restart-device `"$id`""
        & pnputil.exe /restart-device "$id" | Out-Host
      }
      Start-Sleep -Milliseconds 2500
    } else {
      Write-Host "Found $($livePorts.Count)/4 boards ($($usbErrors.Count) USB error(s)). Requesting elevation to restart USB hub via pnputil..."
      $argList = "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -HubRestartOnly"
      Start-Process powershell.exe -Verb RunAs -Wait -ArgumentList $argList
    }
  }
}

$finalPorts = @(Get-CimInstance Win32_PnPEntity -Filter "PNPClass='Ports' AND Present=True" -ErrorAction SilentlyContinue |
  Where-Object { $_.DeviceID -match 'VID_2E8A&PID_(000A|8042|010A|800A|810A)' } |
  Select-Object Name, DeviceID, Status)
Write-Host ""
Write-Host "=== Present XIAO Boards ($($finalPorts.Count)/4) ==="
$finalPorts | Format-Table -AutoSize
