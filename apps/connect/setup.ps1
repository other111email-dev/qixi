# Qixi Connect: your own Codex (or Claude Code, where your Qixi offers that) answers in your Qixi chat. This one file is the program and what installs it.
#
# Copyright the Qixi authors. AGPL-3.0-or-later, without any warranty: https://www.gnu.org/licenses/agpl-3.0.html
# Its source: apps/connect in Qixi's, linked from https://qixi.app
#
# It writes in your own folders only, needs no administrator, and starts nothing by itself until you say yes:
#   %LOCALAPPDATA%\qixi-connect                             the program, what it keeps (and Node.js, if you have none and say yes to it)
#   %LOCALAPPDATA%\Microsoft\WindowsApps\qixi-connect.cmd   its command
# "qixi-connect remove" takes all of it away again.
#
# Below this script stand, each line after "#|": a small program in C# that keeps your files out of the AI's reach, which is made here by the compiler
# that is part of Windows; and Qixi Connect itself, in JavaScript. Nothing of either was made ready elsewhere: you can read all of it.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue' # Else Windows PowerShell shows the way and takes far longer.
Set-StrictMode -Version 2
function No($why) { [Console]::Error.WriteLine($why); exit 1 }

$NodeIs = '24.24.0'
$NodeSum = '48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e'

$me = $MyInvocation.MyCommand.Path
$lines = [IO.File]::ReadAllLines($me, [Text.Encoding]::UTF8)
if ((Split-Path $me -Leaf) -eq 'qixi-connect-setup.ps1') { Remove-Item -LiteralPath $me -Force -ErrorAction SilentlyContinue }

# Only in its trials, until the wall has passed on Windows (docs/decisions/0480).
if ($env:QIXI_CONNECT_TRIAL -ne '1') { No "Qixi Connect runs on Linux only for now. Nothing was changed." }
if ($ExecutionContext.SessionState.LanguageMode -ne 'FullLanguage') { No "Your organisation doesn't allow programs like this one on this computer. Nothing was changed." }
if (-not [Environment]::Is64BitOperatingSystem -or $env:PROCESSOR_ARCHITECTURE -ne 'AMD64') { No "Qixi Connect doesn't run on this kind of computer ($env:PROCESSOR_ARCHITECTURE) yet. Nothing was changed." }
if ([Environment]::OSVersion.Version.Build -lt 17763) { No "Qixi Connect needs a newer Windows. Nothing was changed." }
$admin = (New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if ($admin -and -not $env:QIXI_CONNECT_TRIAL_ADMIN) { No "Paste it into an ordinary PowerShell window, not one that was opened as administrator. Nothing was changed." }

$csc = "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path -LiteralPath $csc)) { No "A part of Windows that Qixi Connect needs is missing (.NET Framework 4). Nothing was changed." }
$whole = "$env:LOCALAPPDATA\qixi-connect"
$to = "$whole\program"
$command = "$env:LOCALAPPDATA\Microsoft\WindowsApps\qixi-connect.cmd"
$mark = "# Qixi Connect's own command"
if ((Test-Path -LiteralPath $command) -and -not (Select-String -LiteralPath $command -SimpleMatch $mark -Quiet)) { No "$command is there already and isn't from here, so nothing was changed. Move it away, then copy a new line in Qixi." }

function Good($node) {
  if (-not $node -or -not (Test-Path -LiteralPath $node)) { return $false }
  try { & $node -e 'process.exit(Number(process.versions.node.split(String.fromCharCode(46))[0]) >= 22 && process.arch.length === 3 && process.arch[0] !== String.fromCharCode(97) ? 0 : 1)' 2>$null; return $LASTEXITCODE -eq 0 } catch { return $false }
}
# For the command file: a full path, since cmd looks for a bare name in the current folder first. The person's own folders by variables, as cmd reads its files in
# another alphabet than this one writes; what can't be written so isn't used.
function Written($path) {
  if (-not $path -or $path -notmatch '^[A-Za-z]:\\') { return $null }
  foreach ($v in 'LOCALAPPDATA', 'APPDATA', 'USERPROFILE') {
    $at = [Environment]::GetEnvironmentVariable($v)
    if ($at -and $path.StartsWith("$at\", [StringComparison]::OrdinalIgnoreCase)) { $rest = $path.Substring($at.Length); if ($rest -match '[^ -~]|[%"]') { return $null }; return '%' + $v + '%' + $rest }
  }
  if ($path -match '[^ -~]|[%"]') { return $null }
  return $path
}
$node = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1 | ForEach-Object { $_.Path }
if (-not (Written $node) -or -not (Good $node)) { $node = "$to\node.exe" }
if (-not (Good $node)) {
  Write-Host "Qixi Connect needs Node.js 22 or newer, a free program that runs it, and it isn't here."
  # Not by Read-Host: where its input has ended that gives nothing at all, and nothing compared with yes counts as neither yes nor no.
  Write-Host -NoNewline 'Fetch it from nodejs.org, for Qixi Connect alone? About 90 MB. (yes/no) '
  $answer = [string][Console]::In.ReadLine()
  if (-not ($answer -match '^\s*(y|yes)\s*$')) { No "Nothing was changed." }
  New-Item -ItemType Directory -Force -Path $to | Out-Null
  $new = "$to\node.new"
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor 3072 # TLS 1.2, which an older Windows 10 has but does not offer by itself.
  try { Invoke-WebRequest -UseBasicParsing -Uri "https://nodejs.org/dist/v$NodeIs/win-x64/node.exe" -OutFile $new } catch { Remove-Item -LiteralPath $new -Force -ErrorAction SilentlyContinue; No "It couldn't be fetched. Copy a new line in Qixi and try again." }
  if ((Get-FileHash -LiteralPath $new -Algorithm SHA256).Hash -ne $NodeSum) { Remove-Item -LiteralPath $new -Force; No "What came isn't the Node.js that it should be, so it was thrown away." }
  Move-Item -LiteralPath $new -Destination "$to\node.exe" -Force
  $node = "$to\node.exe"
  if (-not (Good $node)) { No "Node.js doesn't start on this computer. Install Node.js 22 or newer from nodejs.org, then copy a new line in Qixi." }
}

New-Item -ItemType Directory -Force -Path $to, (Split-Path $command) | Out-Null
$utf8 = New-Object Text.UTF8Encoding($false)
function Part($name) {
  $from = [Array]::IndexOf($lines, "#=$name") + 1
  if ($from -lt 1) { No "This file isn't whole. Copy a new line in Qixi." }
  $all = New-Object Text.StringBuilder
  for ($i = $from; $i -lt $lines.Length -and $lines[$i].StartsWith('#|'); $i++) { [void]$all.Append($lines[$i].Substring(2)).Append("`n") }
  return $all.ToString()
}
[IO.File]::WriteAllText("$to\qixi-wall.cs", (Part 'WALL'), $utf8)
Remove-Item -LiteralPath "$to\qixi-wall.new.exe" -Force -ErrorAction SilentlyContinue
$said = & $csc /nologo /target:winexe /platform:x64 /optimize+ "/out:$to\qixi-wall.new.exe" "$to\qixi-wall.cs" 2>&1
if ($LASTEXITCODE -ne 0) { $said | ForEach-Object { Write-Host $_ }; No "The part that keeps your files out of the AI's reach couldn't be made here, so Qixi Connect isn't installed." }
# Tried once: where Windows' "Smart App Control" is on, or an organisation decides what may run, it is refused here and not later.
try { $try = Start-Process -FilePath "$to\qixi-wall.new.exe" -ArgumentList 'startup', 'show' -Wait -PassThru -WindowStyle Hidden; $ok = $try.ExitCode -eq 0 } catch { $ok = $false }
if (-not $ok) { Remove-Item -LiteralPath "$to\qixi-wall.new.exe" -Force -ErrorAction SilentlyContinue; No "This Windows doesn't let the part run that keeps your files out of the AI's reach (Smart App Control, perhaps). Without it no AI is started, so Qixi Connect isn't installed." }
# One that runs now can't be overwritten, but it can be given another name.
Remove-Item -Path "$to\qixi-wall.old-*.exe" -Force -ErrorAction SilentlyContinue
if (Test-Path -LiteralPath "$to\qixi-wall.exe") { Move-Item -LiteralPath "$to\qixi-wall.exe" -Destination "$to\qixi-wall.old-$PID.exe" -Force }
Move-Item -LiteralPath "$to\qixi-wall.new.exe" -Destination "$to\qixi-wall.exe"
[IO.File]::WriteAllText("$to\qixi-connect.mjs.new", (Part 'PROGRAM'), $utf8)
Move-Item -LiteralPath "$to\qixi-connect.mjs.new" -Destination "$to\qixi-connect.mjs" -Force
# All in one line, so that it can take itself away.
$short = Written $node
[IO.File]::WriteAllText($command, "@rem $mark (it is made anew with each install)`r`n@`"$short`" `"%LOCALAPPDATA%\qixi-connect\program\qixi-connect.mjs`" %* & exit /b`r`n", [Text.Encoding]::ASCII)
[IO.File]::WriteAllText("$to\installed", '')
if (-not (($env:PATH -split ';') -contains (Split-Path $command))) { Write-Host "(Its command is $command.)" }
& $node "$to\qixi-connect.mjs" setup
exit $LASTEXITCODE
#=END
