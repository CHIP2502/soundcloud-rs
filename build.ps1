param(
    [switch]$Release = $true,
    [switch]$Run = $false
)

$ErrorActionPreference = "Stop"
$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path

$TcRoot = "$env:USERPROFILE\.rustup\toolchains\stable-x86_64-pc-windows-gnu"
$RustLibBin = "$TcRoot\lib\rustlib\x86_64-pc-windows-gnu\bin"
$ToolchainDir = "$RootDir\.toolchain"

if (Test-Path "$TcRoot\bin\cargo.exe") {
    $env:PATH = "$env:USERPROFILE\.cargo\bin;$TcRoot\bin;$RustLibBin;$RustLibBin\self-contained;$RustLibBin\gcc-ld;$ToolchainDir;$env:PATH"
    New-Item -ItemType Directory -Force -Path $ToolchainDir | Out-Null
    if (-not (Test-Path "$ToolchainDir\as.exe") -and (Test-Path "$ToolchainDir\as_wrapper.rs")) {
        rustc -O "$ToolchainDir\as_wrapper.rs" -o "$ToolchainDir\as.exe"
    }
    if (-not (Test-Path "$ToolchainDir\gnu-dlltool-shim.exe") -and (Test-Path "$ToolchainDir\dt_wrapper.rs")) {
        rustc -O "$ToolchainDir\dt_wrapper.rs" -o "$ToolchainDir\gnu-dlltool-shim.exe"
    }
    if ((Test-Path "$ToolchainDir\gnu-dlltool-shim.exe") -and -not (Test-Path "$RootDir\.cargo\config.toml")) {
        $env:CARGO_TARGET_X86_64_PC_WINDOWS_GNU_RUSTFLAGS = "-C dlltool=$ToolchainDir\gnu-dlltool-shim.exe"
    }
} else {
    $env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
}

Write-Host "[1/2] Building Frontend UI (Vite + React + Tailwind)..." -ForegroundColor Cyan
Push-Location "$RootDir\ui"
if (-not (Test-Path "node_modules")) {
    npm install
    if (Test-Path "node_modules\esbuild\install.js") { node "node_modules\esbuild\install.js" }
}
npm run build
Pop-Location

Write-Host "[2/2] Compiling Native Rust Binary (soundcloud-rs.exe)..." -ForegroundColor Cyan
Get-Process -Name "soundcloud-rs" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 300
Remove-Item "$RootDir\target\release\soundcloud-rs.prev.exe" -Force -ErrorAction SilentlyContinue
if (Test-Path "$RootDir\target\release\soundcloud-rs.exe") {
    Move-Item "$RootDir\target\release\soundcloud-rs.exe" "$RootDir\target\release\soundcloud-rs.prev.exe" -Force -ErrorAction SilentlyContinue
}
Push-Location $RootDir
if ($Release) {
    cargo build --release
    if ($LASTEXITCODE -ne 0) { Pop-Location; throw "cargo build --release failed" }
    $ExePath = "$RootDir\target\release\soundcloud-rs.exe"
} else {
    cargo build
    if ($LASTEXITCODE -ne 0) { Pop-Location; throw "cargo build failed" }
    $ExePath = "$RootDir\target\debug\soundcloud-rs.exe"
}
Pop-Location

Write-Host "Build completed: $ExePath" -ForegroundColor Green
if ($Run -and (Test-Path $ExePath)) {
    try {
        $null = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = "`"$ExePath`"" } -ErrorAction Stop
    } catch {
        Start-Process -FilePath $ExePath
    }
}
