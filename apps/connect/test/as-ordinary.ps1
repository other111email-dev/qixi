# For GitHub's throwaway Windows machines only: the trials once more as an account that is no administrator, made here for that.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true') { throw 'Only on a machine of GitHub that is thrown away afterwards' }
$root = (Resolve-Path "$PSScriptRoot\..\..\..").Path
$out = Join-Path $root 'ordinary-out.txt'
$name = 'qixitrial'
$word = ConvertTo-SecureString ('Aa1!' + [Guid]::NewGuid().ToString('N')) -AsPlainText -Force
New-LocalUser -Name $name -Password $word | Out-Null
Add-LocalGroupMember -SID 'S-1-5-32-545' -Member $name
icacls $root /grant "${name}:(OI)(CI)M" /Q | Out-Null
$node = Split-Path (Get-Command node).Path
icacls $node /grant "${name}:(OI)(CI)RX" /Q | Out-Null
$run = Join-Path $root 'ordinary-run.ps1'
@"
`$h = [Environment]::GetFolderPath('UserProfile'); `$l = [Environment]::GetFolderPath('LocalApplicationData')
`$env:USERPROFILE = `$h; `$env:LOCALAPPDATA = `$l; `$env:APPDATA = [Environment]::GetFolderPath('ApplicationData'); `$env:TEMP = `$env:TMP = "`$l\Temp"
New-Item -ItemType Directory -Force `$env:TEMP | Out-Null
# Else Windows PowerShell looks for its own commands among those of the newer PowerShell that started this.
`$env:PSModulePath = "`$env:ProgramFiles\WindowsPowerShell\Modules;`$env:SystemRoot\System32\WindowsPowerShell\v1.0\Modules"
`$env:PATH = "$node;`$env:SystemRoot\System32;`$env:SystemRoot;`$env:SystemRoot\System32\WindowsPowerShell\v1.0"
`$env:QIXI_CONNECT_TRIAL = '1'; `$env:QIXI_CONNECT_PROBE = '$env:QIXI_CONNECT_PROBE'; `$env:QIXI_CONNECT_TRIAL_WEB = '$env:QIXI_CONNECT_TRIAL_WEB'; `$env:GITHUB_ACTIONS = ''; `$env:QIXI_CONNECT_TRIAL_ADMIN = ''
Set-Location '$root\apps\connect'
& { whoami /groups /fo csv | Select-String 'S-1-16-|S-1-5-32-544'; node node_modules/vitest/vitest.mjs run --maxWorkers=1 --reporter=verbose src/breakout.test.ts; "breakout ended with `$LASTEXITCODE"; node test/trial.ts; "trial ended with `$LASTEXITCODE" } *> '$out'
"@ | Set-Content -Encoding utf8 $run
$p = Start-Process powershell.exe -Credential (New-Object Management.Automation.PSCredential($name, $word)) -LoadUserProfile -PassThru -WorkingDirectory $root -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$run`""
if (-not $p.WaitForExit(600000)) { 'It took more than 10 minutes.'; $p.Kill() }
if (Test-Path $out) { Get-Content $out } else { throw 'It said nothing.' }
if (@(Select-String -Path $out -Pattern 'ended with 0$').Count -ne 2) { exit 1 }
