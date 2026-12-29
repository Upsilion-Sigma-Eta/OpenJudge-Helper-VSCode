param([switch]$WithFolder, [switch]$Restricted, [switch]$Download, [switch]$Prepare, [switch]$Packaged, [switch]$UI, [switch]$DebugExamples)
$ErrorActionPreference='Stop'
$project = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$hostRoot = Join-Path $project '.vscode-test\vs-host'
$workspace = Join-Path $hostRoot 'workspace'
$codePath = (Get-Command code.cmd -ErrorAction Stop).Source
$exe = (Resolve-Path -LiteralPath (Join-Path (Split-Path -Parent $codePath) '..\Code.exe')).Path
if ($Prepare) {
    & node (Join-Path $PSScriptRoot 'portable.cjs') --host
    if ($LASTEXITCODE -ne 0) { throw 'Portable 환경을 준비하지 못했습니다.' }
    $options = @('--user-data-dir',(Join-Path $hostRoot 'data'),'--extensions-dir',(Join-Path $hostRoot 'extensions'))
    foreach ($extension in @('ms-vscode.cpptools','ms-dotnettools.csharp','ms-python.debugpy','redhat.java','vscjava.vscode-java-debug')) {
        & $codePath @options --install-extension $extension
        if ($LASTEXITCODE -ne 0) { throw $extension }
    }
}
$env:OPENJUDGE_TEST_PROFILE = $hostRoot
New-Item -ItemType Directory -Force -Path $workspace | Out-Null
$profileRoot = $hostRoot
$development = $project
if ($Packaged) {
    $profileRoot = Join-Path $hostRoot 'package'
    $development = Join-Path $profileRoot 'runner'
    New-Item -ItemType Directory -Force -Path $development | Out-Null
    $runner = '{"name":"runner","publisher":"openjudge-test","version":"0.0.1","engines":{"vscode":"^1.100.0"}}'
    Set-Content -LiteralPath (Join-Path $development 'package.json') -Value $runner -Encoding ascii
    $version = (Get-Content -LiteralPath (Join-Path $project 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
    $options = @('--user-data-dir',(Join-Path $profileRoot 'data'),'--extensions-dir',(Join-Path $profileRoot 'extensions'))
    & $codePath @options --install-extension (Join-Path $project "openjudge-helper-$version.vsix") --force
    if ($LASTEXITCODE -ne 0) { throw 'VSIX를 설치하지 못했습니다.' }
}
$arguments = @(
    '--new-window','--skip-welcome','--skip-release-notes','--disable-telemetry','--disable-updates',
    ('--user-data-dir="' + $profileRoot + '\data"'),
    ('--extensions-dir="' + $profileRoot + '\extensions"'),
    ('--extensionDevelopmentPath="' + $development + '"'),
    ('--extensionTestsPath="' + $PSScriptRoot + '\host.cjs"')
)
if ($WithFolder -or $Restricted) {
    $arguments += ('"' + $workspace + '"')
    # 신뢰하는 테스트용 폴더와 전용 인스턴스에만 적용한다.
    if ($WithFolder -and -not $Restricted) { $arguments += '--disable-workspace-trust' }
}
$env:OPENJUDGE_RESTRICTED_TEST = if ($Restricted) { 'yes' } else { 'no' }
$env:OPENJUDGE_DOWNLOAD_TEST = if ($Download) { 'yes' } else { 'no' }
$env:OPENJUDGE_PACKAGED_TEST = if ($Packaged) { 'yes' } else { 'no' }
if ($UI) {
    $arguments += '--remote-debugging-port=0'
    $arguments += '--remote-debugging-address=127.0.0.1'
}
$env:OPENJUDGE_UI_TEST = if ($UI) { 'yes' } else { 'no' }
$env:OPENJUDGE_DEBUG_TEST = if ($DebugExamples) { 'yes' } else { 'no' }
$process = Start-Process -FilePath $exe -ArgumentList $arguments -WindowStyle Hidden -PassThru
if (!$process.WaitForExit(720000)) { throw "VS Code 시간 초과 ($($process.Id))" }
Get-Content -LiteralPath (Join-Path $hostRoot 'host.log') -Encoding UTF8
if ($process.ExitCode -ne 0) { throw "VS Code 테스트 실패 ($($process.ExitCode))" }
