# Add Fablab Finder to Google Antigravity

Fablab Finder checks the local makerspace inventory snapshot and returns the cabinet, section, row, and column for matching items. It is a folder-based [Antigravity agent skill](https://antigravity.google/docs/skills/), not an MCP server or an extension. No npm install or live inventory connection is needed.

## Source files

On this PC, the original OpenCode skill is at `C:\Users\aapoh\.config\opencode\skills\fablab-finder`:

| File under that folder | What it does |
| --- | --- |
| `SKILL.md` | Tells the agent when to use the skill, how to search, and how to report matches and storage locations. |
| `references/makerspace_inventory.csv` | Inventory snapshot. Its fields are `Location`, `Section`, `Row`, `Column`, and `Item`. |
| `scripts/search-inventory.ps1` | Optional ranked PowerShell search. By default it finds the CSV relative to itself. The agent can read the CSV directly if the script cannot run. |

## Install for this workspace (recommended)

1. Open `C:\Users\aapoh\Desktop\cdpr-cube-opencode` in Antigravity as the workspace root.
2. Copy the **whole** `fablab-finder` folder into `.agents\skills\` under that root, preserving `references` and `scripts`. The expected layout is:

   ```text
   cdpr-cube-opencode/
     .agents/skills/fablab-finder/
       SKILL.md
       references/makerspace_inventory.csv
       scripts/search-inventory.ps1
   ```

3. In the **copied** `SKILL.md`, change the YAML line `name: Fablab Finder` to `name: fablab-finder` to match Antigravity's lowercase, hyphenated identifier format. Leave the `description:` and the `# Fablab Finder` heading intact. The original OpenCode files can stay unchanged.

To do the copy in PowerShell from the workspace root (first install only; if the destination already exists, compare files before replacing anything):

```powershell
$source = Join-Path $HOME '.config\opencode\skills\fablab-finder'
$skills = Join-Path (Get-Location).Path '.agents\skills'
$destination = Join-Path $skills 'fablab-finder'
if (Test-Path -LiteralPath $destination) { throw "Already exists: $destination" }
New-Item -ItemType Directory -Force -Path $skills | Out-Null
Copy-Item -LiteralPath $source -Destination $destination -Recurse
```

For use across all your projects instead, put the same folder at `C:\Users\aapoh\.gemini\config\skills\fablab-finder` and apply the same manifest edit. Choose one scope unless you deliberately want different versions. Avoid publishing the inventory CSV with the project unless it is approved for sharing.

## Verify the installation

In Antigravity, ask: **“Use the fablab-finder skill. Where are the Arduino Nano boards in the fablab? Search the CSV and list their storage slots.”** The current snapshot lists both boards in the `Active Components Cabinet`, section `1.5 Center-Center Section`: `ARDUINO NANO 33 IOT` at row **1**, column **1** and `ARDUINO NANO SENSE` at row **3**, column **1**.

If you want to test the script separately, run this from the workspace root after installing the workspace copy:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File '.\.agents\skills\fablab-finder\scripts\search-inventory.ps1' -Query 'arduino nano' -Top 5
```

If it does not show up, start a new Antigravity conversation and check that `SKILL.md` sits directly inside `.agents/skills/fablab-finder/` with the YAML frontmatter at the top. In the IDE, active skills are listed under **Customizations** in the agent panel; in the Antigravity CLI, run `/skills reload` if it was already open. If PowerShell execution is unavailable, ask Antigravity to search `references/makerspace_inventory.csv` directly. The CSV is a snapshot: **Not listed** means no match in the file, not definitely out of stock.
