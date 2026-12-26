$ErrorActionPreference = "Stop"
$proj = "C:\Users\aapoh\Desktop\cdpr-robot\07_Kitchen_Gripper_End_Effector"
$chrome = "C:\Program Files\Google\Chrome\Application\chrome.exe"
$baseUrl = "file:///" + ($proj -replace "\\", "/") + "/preview.html"
$outDir = Join-Path $proj "renders"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$tmpProfile = Join-Path $env:TEMP "chrome-cdpr10-renders"
New-Item -ItemType Directory -Force -Path $tmpProfile | Out-Null

$shots = @(
  @{ name = "assembly.png";        q = "?mode=tuna&view=assembly&u=0.30" },
  @{ name = "action_peel.png";     q = "?mode=tuna&view=action&u=0.84" },
  @{ name = "espcam_pulltab.png";  q = "?mode=tuna&view=espcam&u=0.58" },
  @{ name = "spoon_pesto_jar.png"; q = "?mode=spoon&view=assembly&u=0.65" },
  @{ name = "espcam_spoon.png";    q = "?mode=spoon&view=espcam&u=0.65" },
  @{ name = "tool_knife_lock.png"; q = "?mode=knife&view=action&u=0.42" },
  @{ name = "tall_tin.png";        q = "?mode=tin&view=assembly&u=0.30" },
  @{ name = "explode.png";         q = "?mode=tuna&view=explode&u=0.30" }
)

foreach ($s in $shots) {
  $out = Join-Path $outDir $s.name
  $url = $baseUrl + $s.q
  Write-Host "Capturing $($s.name)..."
  $p = Start-Process -FilePath $chrome -ArgumentList @(
    "--headless=new", "--user-data-dir=$tmpProfile", "--no-first-run", "--no-default-browser-check",
    "--use-gl=angle", "--use-angle=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist",
    "--window-size=1600,1000", "--virtual-time-budget=2200", "--screenshot=$out", $url
  ) -Wait -PassThru -NoNewWindow
  if (-not (Test-Path $out)) { throw "Failed to capture $out" }
}
Write-Host "All 8 CDPR renders captured successfully."
