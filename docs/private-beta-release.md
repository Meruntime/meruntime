# Private beta release checklist

This process builds artifacts locally. Do not run `npm publish` or upload artifacts from CI.

## Build

1. Update the root `package.json` version and matching `package-lock.json` version fields.
2. Run `npm ci` and `npm.cmd test`.
3. On Windows x64, run `npm.cmd run build:windows`.
4. Run `npm.cmd pack` to create `meruntime-<version>.tgz`.

The Windows installer is named `dist/windows/MeRuntime-Setup-<version>-win-x64.exe`. Both build outputs are ignored by Git.

## Verify

Install the `.tgz` in a clean test profile, then check the installed CLI, setup, and local UI:

```powershell
$version = (Get-Content .\package.json | ConvertFrom-Json).version
$testRoot = Join-Path $env:TEMP ("meruntime-release-" + [guid]::NewGuid().ToString("N"))
$prefix = Join-Path $testRoot "npm"
$env:MERUNTIME_HOME = Join-Path $testRoot "home"
npm.cmd install --global --prefix $prefix ".\meruntime-$version.tgz"
$cli = Join-Path $prefix "meruntime.cmd"
if ((& $cli --version) -ne $version) { throw "Installed CLI version mismatch." }
& $cli init --profile payments-ask
& $cli doctor
& $cli ui --no-open
```

Open the complete URL printed by `ui --no-open`; verify that it shows the protected state and the expected version. Separately test the Windows installer in a clean Windows account or Windows Sandbox, because the tarball smoke test does not exercise shortcut creation or the installer script.

Compute hashes to send through the same trusted channel as the files:

```powershell
$version = (Get-Content .\package.json | ConvertFrom-Json).version
Get-FileHash ".\meruntime-$version.tgz" -Algorithm SHA256
Get-FileHash ".\dist\windows\MeRuntime-Setup-$version-win-x64.exe" -Algorithm SHA256
```

The Windows installer is currently unsigned. Tell beta recipients that Windows may warn before running it, and provide the SHA-256 values for comparison. Keep the `.tgz` and `.exe` out of commits; distribute them only through the approved private-beta channel.