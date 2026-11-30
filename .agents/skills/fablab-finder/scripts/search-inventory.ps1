param(
  [Parameter(Mandatory = $true)]
  [string]$Query,
  [string]$CsvPath = $null,
  [int]$Top = 10
)

if (-not $CsvPath) {
  $scriptDir = $PSScriptRoot
  if (-not $scriptDir) { $scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path }
  $CsvPath = Join-Path $scriptDir '..\references\makerspace_inventory.csv'
}

if (-not (Test-Path -LiteralPath $CsvPath)) {
  Write-Error "Inventory CSV not found: $CsvPath"
  exit 1
}

$rows = Import-Csv -LiteralPath $CsvPath
$q = $Query.Trim().ToLowerInvariant()
$tokens = $q -split '\s+' | Where-Object { $_ -ne '' }

# Score each row: full-phrase substring beats token matches, longer token overlap wins.
$scored = foreach ($r in $rows) {
  $item = "$($r.Item)".ToLowerInvariant()
  $loc = "$($r.Location) $($r.Section) $($r.Item)".ToLowerInvariant()
  if ($item.Contains($q)) {
    $score = 100
  } else {
    $score = 0
    foreach ($t in $tokens) {
      if ($t.Length -ge 3 -and $loc.Contains($t)) { $score += 10 }
      if ($t.Length -ge 2 -and $item.Contains($t)) { $score += 5 }
    }
    if ($score -eq 0) { continue }
  }
  [pscustomobject]@{
    Score = $score
    Item = $r.Item
    Location = $r.Location
    Section = $r.Section
    Row = $r.Row
    Column = $r.Column
  }
}

$scored = $scored | Sort-Object -Property @{Expression = 'Score'; Descending = $true}, @{Expression = 'Item'; Descending = $false}
if (-not $scored) {
  Write-Output "NO_MATCH for query: $Query"
  exit 0
}

$scored | Select-Object -First $Top | Format-Table Item, Location, Section, Row, Column, Score -AutoSize | Out-String -Width 300
