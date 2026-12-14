# Runs a second development copy of Tinkr beside the one in use, from this folder:
# its own settings and plugins folder, page port and a DevTools port for
# e2e/snapshot.ts (bun e2e/snapshot.ts out.png 9333).
param([string]$ConfigDir = "$HOME\tinkr-redesign\config")
# A copy started from inside a Claude Code session must not think it is part of it.
Get-ChildItem env: | Where-Object { $_.Name -like 'CLAUDE*' -and $_.Name -ne 'CLAUDE_CONFIG_DIR' } | ForEach-Object { Remove-Item "env:$($_.Name)" }
$env:TINKR_CONFIG_DIR = $ConfigDir
$env:TINKR_DEV_PORT = '1421'
Set-Location $PSScriptRoot
bun run app --remote-debugging-port=9333
