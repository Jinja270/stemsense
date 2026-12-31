<#
.SYNOPSIS
    STEMSense All-in-One Windows Bootstrapper (keyboard & screen-reader accessible, fast parallel setup).

.DESCRIPTION
    Idempotently installs and configures STEMSense dependencies into the target install directory
    while sharing heavy runtimes and model caches across Teacher and Student editions:
      1. Python 3.11/3.12 (detect existing compatible Python or download official Python into STEMSense-Shared\python312)
      2. Node.js LTS >= 20 (detect existing Node >= 20 or download portable zip into STEMSense-Shared\node using curl.exe + tar.exe)
      3. Chromium browser check (skips Chrome for Testing download whenever Edge/Chrome/Brave is present)
      4. Shared .venv via uv (when available) or single batched pip install + prebuilt Next.js standalone fast path (falls back to npm ci + build + strips .next\cache)
      5. Edition-gated ML models (skipped by default on Teacher Edition) & Supertonic 3 offline TTS (Kokoro-82M only if Supertonic fails or -ForceKokoro)
      6. Desktop & Start Menu shortcuts pointing to Launch_STEMSense*.bat

    Supports flags: -Edition (both|teacher|student), -SkipShortcuts, -DryRun, -CheckOnly, -SkipLayoutModel, -ForceLayoutModel, -SkipSupertonic, -ForceSupertonic, -SkipKokoro, -ForceKokoro, -InstallDir
#>

[CmdletBinding()]
param(
    [ValidateSet("both", "teacher", "student")]
    [string]$Edition = "both",
    [switch]$SkipShortcuts,
    [switch]$DryRun,
    [switch]$CheckOnly,
    [switch]$SkipLayoutModel,
    [switch]$ForceLayoutModel,
    [switch]$SkipSupertonic,
    [switch]$ForceSupertonic,
    [switch]$SkipKokoro,
    [switch]$ForceKokoro,
    [string]$InstallDir = ""
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
} catch {
    # Ignore if TLS 1.2 cannot be toggled in restricted hosts.
}

if ([string]::IsNullOrWhiteSpace($InstallDir)) {
    $InstallDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
} else {
    $InstallDir = [System.IO.Path]::GetFullPath($InstallDir)
}

$RuntimeDir = Join-Path $InstallDir "runtime"
$SharedRootDir = if ($env:STEMSENSE_SHARED_DIR) {
    [System.IO.Path]::GetFullPath($env:STEMSENSE_SHARED_DIR)
} elseif ($env:LOCALAPPDATA) {
    Join-Path $env:LOCALAPPDATA "Programs\STEMSense-Shared"
} else {
    $RuntimeDir
}
$PythonRuntimeDir = Join-Path $RuntimeDir "python"
$SharedPythonDir = Join-Path $SharedRootDir "python312"
$NodeRuntimeDir = Join-Path $SharedRootDir "node"
$LocalNodeRuntimeDir = Join-Path $RuntimeDir "node"
$ChromeRuntimeDir = Join-Path $RuntimeDir "chrome"
$ChromeExePath = Join-Path $ChromeRuntimeDir "chrome-win64\chrome.exe"

# Prefer an existing local .venv inside $InstallDir (dev repo / legacy install);
# otherwise share a single .venv across Teacher & Student under STEMSense-Shared\.venv.
$LocalVenvDir = Join-Path $InstallDir ".venv"
$LocalVenvPython = Join-Path $LocalVenvDir "Scripts\python.exe"
if (Test-Path $LocalVenvPython) {
    $VenvDir = $LocalVenvDir
} else {
    $VenvDir = Join-Path $SharedRootDir ".venv"
}
$VenvPython = Join-Path $VenvDir "Scripts\python.exe"

$WebDir = Join-Path $InstallDir "web"
$StandaloneServerJs = Join-Path $WebDir ".next\standalone\server.js"
$ModelsDir = Join-Path $SharedRootDir "models"
$CacheModelsDir = Join-Path $SharedRootDir ".cache\models"
$LocalCacheModelsDir = Join-Path $InstallDir ".cache\models"
$KokoroDir = Join-Path $ModelsDir "kokoro"
$LocalKokoroDir = Join-Path $InstallDir "models\kokoro"
$EnvFile = Join-Path $InstallDir ".env"
$EnvExample = Join-Path $InstallDir ".env.example"
$ProbeScript = Join-Path $InstallDir "scripts\hardware_probe.py"
$FetchLayoutScript = Join-Path $InstallDir "scripts\fetch_layout_model.py"

$IsTeacherEdition = ($Edition -eq "teacher")
$EffectiveSkipLayout = [bool]$SkipLayoutModel -or ($IsTeacherEdition -and -not $ForceLayoutModel)
$EffectiveSkipSupertonic = [bool]$SkipSupertonic -or ($IsTeacherEdition -and -not $ForceSupertonic)
$EffectiveSkipKokoro = [bool]$SkipKokoro -or ($IsTeacherEdition -and -not $ForceKokoro)

switch ($Edition) {
    "teacher" {
        $LauncherFileName = "Launch_STEMSense_Teacher.bat"
        $ShortcutName = "STEMSense Teacher"
        $ShortcutDescription = "Launch STEMSense Teacher Edition"
        $BackendUrl = "http://127.0.0.1:8000"
    }
    "student" {
        $LauncherFileName = "Launch_STEMSense_Student.bat"
        $ShortcutName = "STEMSense Student"
        $ShortcutDescription = "Launch STEMSense Student Edition"
        $BackendUrl = "http://127.0.0.1:8001"
    }
    default {
        $LauncherFileName = "Launch_STEMSense.bat"
        $ShortcutName = "STEMSense"
        $ShortcutDescription = "Launch STEMSense Accessible STEM Reader"
        $BackendUrl = "http://127.0.0.1:8000"
    }
}
$LauncherBat = Join-Path $InstallDir $LauncherFileName

$PythonInstallerUrl = "https://www.python.org/ftp/python/3.12.8/python-3.12.8-amd64.exe"
$UvZipUrl = "https://github.com/astral-sh/uv/releases/latest/download/uv-x86_64-pc-windows-msvc.zip"
$NodeLtsVersion = "20.18.1"
$NodeExeUrl = "https://nodejs.org/dist/v$NodeLtsVersion/win-x64/node.exe"
$NodeZipUrl = "https://nodejs.org/dist/v$NodeLtsVersion/node-v$NodeLtsVersion-win-x64.zip"
$CftJsonUrl = "https://googlechromelabs.github.io/chrome-for-testing/last-known-good-versions-with-downloads.json"
$DocLayoutFilename = "doclayout_yolo_docstructbench_imgsz1024.onnx"
$DocLayoutUrl = "https://huggingface.co/wybxc/DocLayout-YOLO-DocStructBench-onnx/resolve/main/$DocLayoutFilename"
$KokoroOnnxUrl = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.int8.onnx"
$KokoroVoicesUrl = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin"

function Write-Status {
    param(
        [string]$Tag,
        [string]$Message
    )
    Write-Output "[$Tag] $Message"
}

function Find-UvExe {
    $cands = @(
        (Join-Path $RuntimeDir "uv.exe"),
        (Join-Path $SharedRootDir "uv.exe")
    )
    $sysUv = Get-Command "uv.exe" -ErrorAction SilentlyContinue
    if (-not $sysUv) { $sysUv = Get-Command "uv" -ErrorAction SilentlyContinue }
    if ($sysUv) { $cands += $sysUv.Source }
    foreach ($c in ($cands | Select-Object -Unique)) {
        if ($c -and (Test-Path $c)) { return $c }
    }
    return $null
}

function Ensure-UvExe {
    $existing = Find-UvExe
    if ($existing) { return $existing }
    if ($DryRun) {
        Write-Host "[DRY-RUN] Would fetch official uv.exe (~12 MB) into $SharedRootDir\uv.exe for fast Python 3.12 & parallel wheel installs."
        return $null
    }
    try {
        New-Item -ItemType Directory -Path $SharedRootDir -Force | Out-Null
        $uvZip = Join-Path $SharedRootDir "uv-win64.zip"
        $uvDest = Join-Path $SharedRootDir "uv.exe"
        $tmpZip = "$uvZip.tmp"
        Write-Host "[INFO] Downloading uv package manager..."
        $curl = Get-Command "curl.exe" -ErrorAction SilentlyContinue
        if ($curl) {
            & $curl.Source -L --retry 3 --retry-delay 1 -f -sS -o $tmpZip $UvZipUrl
            if ($LASTEXITCODE -ne 0) {
                Remove-Item -Path $tmpZip -Force -ErrorAction SilentlyContinue
                Invoke-WebRequest -Uri $UvZipUrl -OutFile $tmpZip -UseBasicParsing
            }
        } else {
            Invoke-WebRequest -Uri $UvZipUrl -OutFile $tmpZip -UseBasicParsing
        }
        if (-not (Test-Path $tmpZip) -or ((Get-Item $tmpZip).Length -lt 3000000)) {
            Remove-Item -Path $tmpZip -Force -ErrorAction SilentlyContinue
            throw "uv download missing or too small."
        }
        Move-Item -Path $tmpZip -Destination $uvZip -Force
        $extractTmp = Join-Path $SharedRootDir "_uv_extract"
        if (Test-Path $extractTmp) { Remove-Item -Path $extractTmp -Recurse -Force }
        Expand-ZipFast -ZipPath $uvZip -Destination $extractTmp | Out-Null
        $foundUv = Get-ChildItem -Path $extractTmp -Recurse -Filter "uv.exe" | Select-Object -First 1
        if (-not $foundUv) { throw "uv.exe not found inside archive." }
        Move-Item -Path $foundUv.FullName -Destination $uvDest -Force
        Remove-Item -Path $extractTmp -Recurse -Force -ErrorAction SilentlyContinue
        Remove-Item -Path $uvZip -Force -ErrorAction SilentlyContinue
        Write-Host "[OK] Cached uv.exe at $uvDest."
        return [string]$uvDest
    } catch {
        Write-Host "[WARN] Could not fetch uv.exe ($($_.Exception.Message)); falling back to Python MSI + pip."
        return $null
    }
}

function Find-SystemPython {
    $candidates = @()
    if (Test-Path $VenvPython) {
        $candidates += $VenvPython
    }
    $localPy = Join-Path $PythonRuntimeDir "python.exe"
    if (Test-Path $localPy) {
        $candidates += $localPy
    }
    $sharedPy = Join-Path $SharedPythonDir "python.exe"
    if (Test-Path $sharedPy) {
        $candidates += $sharedPy
    }
    $installParent = Split-Path -Parent $InstallDir
    if ($installParent) {
        foreach ($siblingName in @("STEMSense Teacher", "STEMSense Student")) {
            $siblingPy = Join-Path $installParent "$siblingName\runtime\python\python.exe"
            if (Test-Path $siblingPy) {
                $candidates += $siblingPy
            }
        }
    }
    foreach ($cmd in @("python.exe", "python", "py.exe")) {
        $found = Get-Command $cmd -ErrorAction SilentlyContinue
        if ($found) {
            $candidates += $found.Source
        }
    }

    foreach ($exe in ($candidates | Select-Object -Unique)) {
        try {
            if ($exe -like "*py.exe") {
                $out = & $exe "-3.12" "-c" "import sys; print(sys.executable)" 2>$null
                if ($LASTEXITCODE -eq 0 -and $out) {
                    $resolved = ($out | Select-Object -First 1).ToString().Trim()
                    if ($resolved -and (Test-Path $resolved)) {
                        return $resolved
                    }
                }
            } else {
                $out = & $exe "-c" "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}')" 2>$null
                if ($LASTEXITCODE -eq 0 -and $out) {
                    $verStr = ($out | Select-Object -First 1).ToString().Trim()
                    if ($verStr -eq "3.12") {
                        return $exe
                    }
                }
            }
        } catch {
            continue
        }
    }
    return $null
}

function Find-CompatibleNode {
    $candidates = @()
    foreach ($d in @($LocalNodeRuntimeDir, $NodeRuntimeDir)) {
        $n = Join-Path $d "node.exe"
        if (Test-Path $n) { $candidates += $n }
    }
    $sysNode = Get-Command "node.exe" -ErrorAction SilentlyContinue
    if (-not $sysNode) {
        $sysNode = Get-Command "node" -ErrorAction SilentlyContinue
    }
    if ($sysNode) {
        $candidates += $sysNode.Source
    }

    foreach ($exe in ($candidates | Select-Object -Unique)) {
        try {
            $out = & $exe "-v" 2>$null
            if ($LASTEXITCODE -eq 0 -and $out) {
                $clean = $out.Trim().TrimStart("v")
                $major = [int]($clean.Split(".")[0])
                if ($major -ge 20) {
                    return $exe
                }
            }
        } catch {
            continue
        }
    }
    return $null
}

function Test-SupertonicCacheReady {
    $cacheCandidates = @()
    if ($env:USERPROFILE) {
        $cacheCandidates += (Join-Path $env:USERPROFILE ".cache\supertonic3")
    }
    if ($env:LOCALAPPDATA) {
        $cacheCandidates += (Join-Path $env:LOCALAPPDATA "supertonic\supertonic-3")
    }
    foreach ($dir in ($cacheCandidates | Select-Object -Unique)) {
        if ((Test-Path $dir) -and ((Get-ChildItem -Path $dir -Recurse -File -Filter "*.onnx" -ErrorAction SilentlyContinue | Measure-Object).Count -ge 1)) {
            return $true
        }
    }
    return $false
}

function Get-FallbackProbeJson {
    param([string]$TargetPath)

    $archRaw = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
    $arch = switch ($archRaw.ToLowerInvariant()) {
        "amd64" { "x64" }
        "x86_64" { "x64" }
        "arm64" { "ARM64" }
        "x86" { "x86" }
        default { "UNKNOWN" }
    }
    $is64 = [Environment]::Is64BitOperatingSystem
    $logicalCores = [Environment]::ProcessorCount
    $physicalCores = [Math]::Max(1, [int]([Math]::Floor($logicalCores / 2)))
    $totalRamGb = 0.0
    $availRamGb = 0.0
    try {
        $osInfo = Get-CimInstance -ClassName Win32_OperatingSystem -ErrorAction Stop
        $totalRamGb = [Math]::Round($osInfo.TotalVisibleMemorySize / 1MB, 2)
        $availRamGb = [Math]::Round($osInfo.FreePhysicalMemory / 1MB, 2)
    } catch {
        $totalRamGb = 0.0
        $availRamGb = 0.0
    }

    $freeDiskGb = 0.0
    try {
        $root = [System.IO.Path]::GetPathRoot($TargetPath)
        $drive = New-Object System.IO.DriveInfo($root)
        $freeDiskGb = [Math]::Round($drive.AvailableFreeSpace / 1GB, 2)
    } catch {
        $freeDiskGb = 0.0
    }

    $archOk = ($arch -eq "x64" -or $arch -eq "ARM64") -and $is64
    $cpuOk = $logicalCores -ge 4
    $totalRamOk = $totalRamGb -ge 4.0
    $availRamOk = $availRamGb -ge 1.5
    $diskOk = $freeDiskGb -ge 2.5

    $reasons = @()
    if (-not $archOk) { $reasons += "Unsupported architecture '$arch' (Windows x64 or ARM64 required)" }
    if (-not $cpuOk) { $reasons += "CPU logical cores $logicalCores < 4" }
    if (-not $totalRamOk) { $reasons += "Total RAM $totalRamGb GB < 4.0 GB" }
    if (-not $availRamOk) { $reasons += "Available RAM $availRamGb GB < 1.5 GB" }
    if (-not $diskOk) { $reasons += "Free disk $freeDiskGb GB < 2.5 GB" }

    $supported = ($reasons.Count -eq 0)
    $tier = if (-not $supported) { "fallback_recommended" } elseif ($totalRamGb -ge 8.0 -and $availRamGb -ge 3.0) { "optimal" } else { "compatible" }
    $reason = if ($supported) {
        "Hardware meets Kokoro INT8 requirements ($arch, $logicalCores logical cores, $totalRamGb GB RAM, $freeDiskGb GB free disk)."
    } else {
        "Kokoro offline TTS not recommended: " + ($reasons -join "; ") + "."
    }

    $layoutCacheFile = Join-Path $CacheModelsDir $DocLayoutFilename
    $layoutLocalFile = Join-Path $LocalCacheModelsDir $DocLayoutFilename
    $layoutReady = ((Test-Path $layoutCacheFile) -and ((Get-Item $layoutCacheFile).Length -ge 10000000)) -or ((Test-Path $layoutLocalFile) -and ((Get-Item $layoutLocalFile).Length -ge 10000000))
    $layoutPathVal = if (Test-Path $layoutCacheFile) { $layoutCacheFile } elseif (Test-Path $layoutLocalFile) { $layoutLocalFile } else { $null }

    $obj = [ordered]@{
        os                 = [Environment]::OSVersion.VersionString
        platform           = "win32"
        arch               = $arch
        is_64bit           = $is64
        cpu_logical_cores  = $logicalCores
        cpu_physical_cores = $physicalCores
        avx2_supported     = $false
        total_ram_gb       = $totalRamGb
        avail_ram_gb       = $availRamGb
        free_disk_gb       = $freeDiskGb
        target_dir           = $TargetPath
        supertonic_supported = $supported
        supertonic_tier      = $tier
        kokoro_supported     = $supported
        kokoro_tier          = $tier
        layout_model_ready   = $layoutReady
        layout_model_path    = $layoutPathVal
        reason               = $reason
        checks             = [ordered]@{
            arch_ok      = $archOk
            cpu_ok       = $cpuOk
            total_ram_ok = $totalRamOk
            avail_ram_ok = $availRamOk
            disk_ok      = $diskOk
            avx2_ok      = $false
        }
        benchmark          = $null
    }
    return ($obj | ConvertTo-Json -Depth 4)
}

function Invoke-HardwareProbe {
    param(
        [string]$PythonExe,
        [switch]$BenchKokoro
    )
    if ($PythonExe -and (Test-Path $ProbeScript)) {
        $probeArgs = @($ProbeScript, "--installer-check", "--target-dir", $InstallDir)
        if ($BenchKokoro) {
            $probeArgs += "--bench-kokoro"
        }
        $raw = & $PythonExe @probeArgs 2>$null
        if ($LASTEXITCODE -eq 0 -and -not [string]::IsNullOrWhiteSpace(($raw -join "`n"))) {
            return ($raw -join "`n")
        }
    }
    return (Get-FallbackProbeJson -TargetPath $InstallDir)
}

function Update-EnvKey {
    param(
        [string]$Key,
        [string]$Value,
        [string]$Path
    )
    if ($DryRun) {
        Write-Status "DRY-RUN" "Would set $Key=$Value in $Path (preserving existing keys)."
        return
    }
    if (-not (Test-Path $Path) -and (Test-Path $EnvExample)) {
        Copy-Item -Path $EnvExample -Destination $Path -Force
    }
    $newLine = "$Key=$Value"
    if (Test-Path $Path) {
        $lines = Get-Content -Path $Path -Encoding UTF8
        $updated = $false
        $outLines = @()
        foreach ($line in $lines) {
            if ($line -match "^$([regex]::Escape($Key))=") {
                if (-not $updated) {
                    $outLines += $newLine
                    $updated = $true
                }
            } else {
                $outLines += $line
            }
        }
        if (-not $updated) {
            $outLines += $newLine
        }
        Set-Content -Path $Path -Value $outLines -Encoding UTF8
    } else {
        Set-Content -Path $Path -Value @($newLine) -Encoding UTF8
    }
}

function Test-SafePublicSupabaseKey {
    param([string]$Key)
    if ([string]::IsNullOrWhiteSpace($Key)) { return $false }
    $clean = $Key.Trim()
    if ($clean.ToLowerInvariant().Contains("service_role")) { return $false }
    $parts = $clean.Split(".")
    if ($parts.Count -eq 3) {
        try {
            $b64 = $parts[1].Replace("-", "+").Replace("_", "/")
            $pad = (4 - ($b64.Length % 4)) % 4
            if ($pad -gt 0) { $b64 = $b64 + ("=" * $pad) }
            $json = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b64))
            $payload = $json | ConvertFrom-Json
            if ($null -ne $payload.role -and $payload.role.ToString().ToLowerInvariant() -eq "service_role") {
                return $false
            }
            return $true
        } catch {
            return $false
        }
    }
    return $clean.StartsWith("sb_publishable_")
}

function Read-DotEnvMap {
    param([string]$Path)
    $map = @{}
    if (-not (Test-Path $Path)) { return $map }
    foreach ($rawLine in (Get-Content -Path $Path -Encoding UTF8)) {
        $line = $rawLine.Trim()
        if ([string]::IsNullOrWhiteSpace($line) -or $line.StartsWith("#") -or -not $line.Contains("=")) {
            continue
        }
        $idx = $line.IndexOf("=")
        $k = $line.Substring(0, $idx).Trim()
        $v = $line.Substring($idx + 1).Trim().Trim('"').Trim("'")
        if (-not [string]::IsNullOrWhiteSpace($k)) {
            $map[$k] = $v
        }
    }
    return $map
}

function Resolve-PublicSupabaseConfig {
    $url = if ($env:NEXT_PUBLIC_SUPABASE_URL) { $env:NEXT_PUBLIC_SUPABASE_URL.Trim() } else { "" }
    $key = if ($env:NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) { $env:NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.Trim() } else { "" }

    $webEnvLocal = Join-Path $WebDir ".env.local"
    foreach ($p in @($EnvFile, $webEnvLocal)) {
        if (-not [string]::IsNullOrWhiteSpace($url) -and -not [string]::IsNullOrWhiteSpace($key)) { break }
        $vals = Read-DotEnvMap -Path $p
        if ([string]::IsNullOrWhiteSpace($url) -and $vals.ContainsKey("NEXT_PUBLIC_SUPABASE_URL")) {
            $url = $vals["NEXT_PUBLIC_SUPABASE_URL"]
        }
        if ([string]::IsNullOrWhiteSpace($key) -and $vals.ContainsKey("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY")) {
            $key = $vals["NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"]
        }
    }

    $cloudCfgPath = Join-Path $InstallDir "data\cloud_public_config.json"
    if (([string]::IsNullOrWhiteSpace($url) -or [string]::IsNullOrWhiteSpace($key)) -and (Test-Path $cloudCfgPath)) {
        try {
            $cfg = Get-Content -Path $cloudCfgPath -Raw -Encoding UTF8 | ConvertFrom-Json
            if ([string]::IsNullOrWhiteSpace($url) -and $cfg.supabase_url) {
                $url = $cfg.supabase_url.ToString().Trim()
            }
            if ([string]::IsNullOrWhiteSpace($key) -and $cfg.supabase_publishable_key) {
                $key = $cfg.supabase_publishable_key.ToString().Trim()
            }
        } catch {
            # Ignore unreadable optional public cloud config.
        }
    }

    if (-not ($url -match "^https?://")) { $url = "" }
    if (-not (Test-SafePublicSupabaseKey -Key $key)) { $key = "" }
    return @{ Url = $url.TrimEnd("/"); Key = $key }
}

function Download-FileFast {
    param(
        [string]$Url,
        [string]$Destination,
        [string]$Label,
        [long]$MinBytes = 1024
    )
    if ((Test-Path $Destination) -and ((Get-Item $Destination).Length -ge $MinBytes)) {
        Write-Status "SKIP" "$Label already downloaded at $Destination."
        return $true
    }
    if ($DryRun) {
        Write-Status "DRY-RUN" "Would download $Label from $Url to $Destination."
        return $true
    }
    $destDir = Split-Path -Parent $Destination
    if (-not (Test-Path $destDir)) {
        New-Item -ItemType Directory -Path $destDir -Force | Out-Null
    }
    $tmpFile = "$Destination.tmp"
    Write-Status "INFO" "Downloading $Label..."
    $curlExe = Get-Command "curl.exe" -ErrorAction SilentlyContinue
    if ($curlExe) {
        & $curlExe.Source -L --retry 3 --retry-delay 1 -f -sS -o $tmpFile $Url
        if ($LASTEXITCODE -ne 0) {
            Remove-Item -Path $tmpFile -Force -ErrorAction SilentlyContinue
            Write-Status "WARN" "curl.exe failed ($LASTEXITCODE); retrying $Label via Invoke-WebRequest..."
            Invoke-WebRequest -Uri $Url -OutFile $tmpFile -UseBasicParsing
        }
    } else {
        Invoke-WebRequest -Uri $Url -OutFile $tmpFile -UseBasicParsing
    }
    if (-not (Test-Path $tmpFile) -or ((Get-Item $tmpFile).Length -lt $MinBytes)) {
        Remove-Item -Path $tmpFile -Force -ErrorAction SilentlyContinue
        throw "Downloaded file for $Label was missing or smaller than expected ($MinBytes bytes)."
    }
    Move-Item -Path $tmpFile -Destination $Destination -Force
    Write-Status "OK" "Downloaded $Label."
    return $true
}

function Expand-ZipFast {
    param(
        [string]$ZipPath,
        [string]$Destination
    )
    if (-not (Test-Path $Destination)) {
        New-Item -ItemType Directory -Path $Destination -Force | Out-Null
    }
    $tarExe = Get-Command "tar.exe" -ErrorAction SilentlyContinue
    if ($tarExe) {
        & $tarExe.Source -xf $ZipPath -C $Destination
        if ($LASTEXITCODE -eq 0) {
            return
        }
    }
    Expand-Archive -Path $ZipPath -DestinationPath $Destination -Force
}

function Sync-StandaloneAssets {
    param([string]$TargetWebDir)
    $standaloneDir = Join-Path $TargetWebDir ".next\standalone"
    if (-not (Test-Path (Join-Path $standaloneDir "server.js"))) {
        return
    }
    $staticSrc = Join-Path $TargetWebDir ".next\static"
    $staticDst = Join-Path $standaloneDir ".next\static"
    if (Test-Path $staticSrc) {
        if (-not (Test-Path $staticDst)) {
            New-Item -ItemType Directory -Path $staticDst -Force | Out-Null
        }
        Copy-Item -Path (Join-Path $staticSrc "*") -Destination $staticDst -Recurse -Force
    }
    $publicSrc = Join-Path $TargetWebDir "public"
    $publicDst = Join-Path $standaloneDir "public"
    if (Test-Path $publicSrc) {
        if (-not (Test-Path $publicDst)) {
            New-Item -ItemType Directory -Path $publicDst -Force | Out-Null
        }
        Copy-Item -Path (Join-Path $publicSrc "*") -Destination $publicDst -Recurse -Force
    }
}

# --- CheckOnly fast path: emit strictly valid JSON and exit 0 ---
$detectedPython = Find-SystemPython
if ($CheckOnly) {
    $probeJson = Invoke-HardwareProbe -PythonExe $detectedPython
    Write-Output $probeJson
    exit 0
}

Write-Status "INFO" "STEMSense Windows Installer (edition=$Edition, shared=$SharedRootDir)"
Write-Status "INFO" "Install directory: $InstallDir"
if ($DryRun) {
    Write-Status "INFO" "Mode: DRY-RUN (no files, downloads, or shortcuts will be modified)."
}
if ($IsTeacherEdition) {
    Write-Status "INFO" "Teacher Edition fast path: skipping heavy Reader ML/TTS downloads unless -Force* is passed."
}
if (Test-Path $StandaloneServerJs) {
    Write-Status "INFO" "Prebuilt Next.js standalone bundle detected; will skip npm ci and next build."
}

$bgJobs = @()

# --- Step 1: Python 3.11/3.12 (shared across editions; prefers uv standalone Python, falls back to MSI) ---
Write-Status "STEP 1/6" "Checking Python 3.11/3.12 runtime..."
$uvExe = Find-UvExe
if (-not $uvExe -and -not $detectedPython) {
    $uvExe = Ensure-UvExe
}
if ($detectedPython) {
    Write-Status "OK" "Found compatible Python: $detectedPython"
} else {
    Write-Status "INFO" "No compatible system Python found. Preparing shared runtime in $SharedPythonDir..."
    if ($DryRun) {
        Write-Status "DRY-RUN" "Would install Python 3.12 via uv (no MSI) or fall back to python-3.12.8-amd64.exe in $SharedPythonDir."
    } elseif ($uvExe) {
        New-Item -ItemType Directory -Path $SharedPythonDir -Force | Out-Null
        $prevUvPyDir = $env:UV_PYTHON_INSTALL_DIR
        try {
            $env:UV_PYTHON_INSTALL_DIR = $SharedPythonDir
            Write-Status "INFO" "Installing standalone Python 3.12 via uv (fast zip, no MSI)..."
            & $uvExe python install 3.12
            if ($LASTEXITCODE -ne 0) { throw "uv python install exited with code $LASTEXITCODE" }
            $uvPy = (& $uvExe python find --managed-python --no-project 3.12 2>$null | Select-Object -First 1)
            if ($uvPy -and (Test-Path $uvPy.Trim())) {
                $detectedPython = $uvPy.Trim()
                Write-Status "OK" "Shared Python runtime ready via uv at $detectedPython."
            } else {
                throw "uv could not locate installed Python 3.12 binary."
            }
        } catch {
            Write-Status "WARN" "uv Python install failed ($($_.Exception.Message)); falling back to official MSI installer."
        } finally {
            if ($null -eq $prevUvPyDir) { Remove-Item Env:UV_PYTHON_INSTALL_DIR -ErrorAction SilentlyContinue } else { $env:UV_PYTHON_INSTALL_DIR = $prevUvPyDir }
        }
    }
    if (-not $DryRun -and -not $detectedPython) {
        New-Item -ItemType Directory -Path $RuntimeDir -Force | Out-Null
        New-Item -ItemType Directory -Path $SharedPythonDir -Force | Out-Null
        $pyInstaller = Join-Path $RuntimeDir "python-3.12.8-amd64.exe"
        Download-FileFast -Url $PythonInstallerUrl -Destination $pyInstaller -Label "Python 3.12.8 installer" -MinBytes 15000000 | Out-Null
        Write-Status "INFO" "Running silent Python 3.12.8 installation into $SharedPythonDir..."
        $pyArgs = @(
            "/quiet",
            "InstallAllUsers=0",
            "PrependPath=0",
            "Include_launcher=0",
            "Include_test=0",
            "Include_doc=0",
            "Include_tcltk=0",
            "TargetDir=`"$SharedPythonDir`""
        )
        $pyProc = Start-Process -FilePath $pyInstaller -ArgumentList $pyArgs -Wait -PassThru
        Remove-Item -Path $pyInstaller -Force -ErrorAction SilentlyContinue
        if ($pyProc.ExitCode -ne 0) {
            throw "Python 3.12.8 silent installer failed with exit code $($pyProc.ExitCode)."
        }
        $detectedPython = Join-Path $SharedPythonDir "python.exe"
        if (-not (Test-Path $detectedPython)) {
            throw "Failed to install Python 3.12.8 runtime into $SharedPythonDir."
        }
        Write-Status "OK" "Shared Python runtime ready at $detectedPython."
    }
}

# --- Step 2: Node.js LTS >= 20 (bare node.exe when prebuilt standalone exists; zip only when npm build needed) ---
Write-Status "STEP 2/6" "Checking Node.js LTS (>= 20)..."
$hasPrebuiltStandalone = Test-Path $StandaloneServerJs
$detectedNode = Find-CompatibleNode
$nodeBinDir = $null
$nodeJob = $null
if ($detectedNode) {
    $nodeBinDir = Split-Path -Parent $detectedNode
    Write-Status "OK" "Found compatible Node.js: $detectedNode"
} elseif ($hasPrebuiltStandalone) {
    Write-Status "INFO" "No system Node.js >= 20 found. Downloading bare node.exe (no npm needed for standalone) in parallel..."
    if ($DryRun) {
        Write-Status "DRY-RUN" "Would download bare node.exe from $NodeExeUrl to $NodeRuntimeDir\node.exe."
    } else {
        $nodeJob = Start-Job -Name "node_exe_download" -ArgumentList $NodeExeUrl, $NodeRuntimeDir -ScriptBlock {
            param($Url, $DestDir)
            $ErrorActionPreference = "Stop"
            New-Item -ItemType Directory -Path $DestDir -Force | Out-Null
            $dest = Join-Path $DestDir "node.exe"
            $tmp = "$dest.tmp"
            $curl = Get-Command "curl.exe" -ErrorAction SilentlyContinue
            if ($curl) {
                & $curl.Source -L --retry 3 --retry-delay 1 -f -sS -o $tmp $Url
                if ($LASTEXITCODE -ne 0) {
                    Remove-Item $tmp -Force -ErrorAction SilentlyContinue
                    Invoke-WebRequest -Uri $Url -OutFile $tmp -UseBasicParsing
                }
            } else {
                Invoke-WebRequest -Uri $Url -OutFile $tmp -UseBasicParsing
            }
            if ((Get-Item $tmp).Length -lt 20000000) {
                Remove-Item $tmp -Force -ErrorAction SilentlyContinue
                throw "node.exe download too small."
            }
            Move-Item $tmp $dest -Force
            return $dest
        }
        $bgJobs += $nodeJob
    }
} else {
    Write-Status "INFO" "No compatible system Node.js >= 20 found. Downloading portable Node.js in parallel into $NodeRuntimeDir..."
    if ($DryRun) {
        Write-Status "DRY-RUN" "Would download Node.js v$NodeLtsVersion zip via curl.exe and extract via tar.exe to $NodeRuntimeDir."
    } else {
        $nodeJob = Start-Job -Name "node_download" -ArgumentList $NodeZipUrl, $SharedRootDir, $NodeRuntimeDir, $NodeLtsVersion -ScriptBlock {
            param($Url, $SharedDir, $DestDir, $Ver)
            $ErrorActionPreference = "Stop"
            New-Item -ItemType Directory -Path $SharedDir -Force | Out-Null
            $zip = Join-Path $SharedDir "node-v$Ver-win-x64.zip"
            $tmp = "$zip.tmp"
            $curl = Get-Command "curl.exe" -ErrorAction SilentlyContinue
            if ($curl) {
                & $curl.Source -L --retry 3 --retry-delay 1 -f -sS -o $tmp $Url
                if ($LASTEXITCODE -ne 0) {
                    Remove-Item $tmp -Force -ErrorAction SilentlyContinue
                    Invoke-WebRequest -Uri $Url -OutFile $tmp -UseBasicParsing
                }
            } else {
                Invoke-WebRequest -Uri $Url -OutFile $tmp -UseBasicParsing
            }
            Move-Item $tmp $zip -Force
            $extractTmp = Join-Path $SharedDir "_node_extract"
            if (Test-Path $extractTmp) { Remove-Item $extractTmp -Recurse -Force }
            New-Item -ItemType Directory -Path $extractTmp -Force | Out-Null
            $tar = Get-Command "tar.exe" -ErrorAction SilentlyContinue
            if ($tar) {
                & $tar.Source -xf $zip -C $extractTmp
                if ($LASTEXITCODE -ne 0) { Expand-Archive -Path $zip -DestinationPath $extractTmp -Force }
            } else {
                Expand-Archive -Path $zip -DestinationPath $extractTmp -Force
            }
            $inner = Get-ChildItem -Path $extractTmp -Directory | Select-Object -First 1
            if (-not $inner) { throw "Node.js archive missing top-level directory." }
            if (Test-Path $DestDir) { Remove-Item $DestDir -Recurse -Force }
            Move-Item $inner.FullName $DestDir -Force
            Remove-Item $extractTmp -Recurse -Force -ErrorAction SilentlyContinue
            Remove-Item $zip -Force -ErrorAction SilentlyContinue
            return (Join-Path $DestDir "node.exe")
        }
        $bgJobs += $nodeJob
    }
}

# --- Step 3: Chromium browser check (only download Chrome for Testing if NO system browser exists) ---
Write-Status "STEP 3/6" "Checking Chromium browser availability..."
$systemBrowser = $null
$pf = if ($env:ProgramFiles) { $env:ProgramFiles } else { "C:\Program Files" }
$pfx86 = if (${env:ProgramFiles(x86)}) { ${env:ProgramFiles(x86)} } else { "C:\Program Files (x86)" }
$browserCandidates = @(
    (Join-Path $pfx86 "Microsoft\Edge\Application\msedge.exe"),
    (Join-Path $pf "Microsoft\Edge\Application\msedge.exe"),
    (Join-Path $pf "Google\Chrome\Application\chrome.exe"),
    (Join-Path $pfx86 "Google\Chrome\Application\chrome.exe"),
    (Join-Path $env:LOCALAPPDATA "Google\Chrome\Application\chrome.exe"),
    (Join-Path $pf "BraveSoftware\Brave-Browser\Application\brave.exe"),
    (Join-Path $env:LOCALAPPDATA "BraveSoftware\Brave-Browser\Application\brave.exe")
)
foreach ($cand in $browserCandidates) {
    if ($cand -and (Test-Path $cand)) {
        $systemBrowser = $cand
        break
    }
}
$chromeJob = $null
if ($systemBrowser) {
    Write-Status "SKIP" "Found system browser ($systemBrowser); skipping Chrome for Testing download."
} elseif (Test-Path $ChromeExePath) {
    Write-Status "SKIP" "Dedicated Chromium already installed at $ChromeExePath."
} elseif ($DryRun) {
    Write-Status "DRY-RUN" "Would query Chrome for Testing metadata and download chrome-win64.zip in parallel into $ChromeRuntimeDir."
} else {
    Write-Status "INFO" "No system Edge/Chrome/Brave found. Downloading Chrome for Testing in parallel..."
    $chromeJob = Start-Job -Name "chrome_download" -ArgumentList $CftJsonUrl, $ChromeRuntimeDir, $RuntimeDir, $ChromeExePath -ScriptBlock {
        param($MetaUrl, $DestDir, $RtDir, $ExePath)
        $ErrorActionPreference = "Stop"
        $meta = Invoke-RestMethod -Uri $MetaUrl -UseBasicParsing -TimeoutSec 10
        $win64 = $meta.channels.Stable.downloads.chrome | Where-Object { $_.platform -eq "win64" } | Select-Object -First 1
        if (-not $win64 -or -not $win64.url) { throw "No win64 URL in Chrome for Testing metadata." }
        New-Item -ItemType Directory -Path $DestDir -Force | Out-Null
        $zip = Join-Path $RtDir "chrome-win64.zip"
        $tmp = "$zip.tmp"
        $curl = Get-Command "curl.exe" -ErrorAction SilentlyContinue
        if ($curl) {
            & $curl.Source -L --retry 3 --retry-delay 1 -f -sS -o $tmp $win64.url
            if ($LASTEXITCODE -ne 0) {
                Remove-Item $tmp -Force -ErrorAction SilentlyContinue
                Invoke-WebRequest -Uri $win64.url -OutFile $tmp -UseBasicParsing
            }
        } else {
            Invoke-WebRequest -Uri $win64.url -OutFile $tmp -UseBasicParsing
        }
        Move-Item $tmp $zip -Force
        $tar = Get-Command "tar.exe" -ErrorAction SilentlyContinue
        if ($tar) {
            & $tar.Source -xf $zip -C $DestDir
            if ($LASTEXITCODE -ne 0) { Expand-Archive -Path $zip -DestinationPath $DestDir -Force }
        } else {
            Expand-Archive -Path $zip -DestinationPath $DestDir -Force
        }
        Remove-Item $zip -Force -ErrorAction SilentlyContinue
        if (-not (Test-Path $ExePath)) { throw "Expected binary missing: $ExePath" }
        return $ExePath
    }
    $bgJobs += $chromeJob
}

# Start DocLayout-YOLO download in background (only when enabled & missing!)
$layoutJob = $null
$docLayoutCacheDest = Join-Path $CacheModelsDir $DocLayoutFilename
$docLayoutLocalDest = Join-Path $LocalCacheModelsDir $DocLayoutFilename
$layoutAlreadyPresent = ((Test-Path $docLayoutCacheDest) -and ((Get-Item $docLayoutCacheDest).Length -ge 10000000)) -or ((Test-Path $docLayoutLocalDest) -and ((Get-Item $docLayoutLocalDest).Length -ge 10000000))
if (-not $DryRun -and -not $EffectiveSkipLayout -and (-not $layoutAlreadyPresent -or $ForceLayoutModel)) {
    $layoutJob = Start-Job -Name "layout_download" -ArgumentList $DocLayoutUrl, $docLayoutCacheDest -ScriptBlock {
        param($Url, $Dest)
        $ErrorActionPreference = "Stop"
        $dir = Split-Path -Parent $Dest
        if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
        $tmp = "$Dest.tmp"
        $curl = Get-Command "curl.exe" -ErrorAction SilentlyContinue
        if ($curl) {
            & $curl.Source -L --retry 3 --retry-delay 1 -f -sS -o $tmp $Url
            if ($LASTEXITCODE -ne 0) {
                Remove-Item $tmp -Force -ErrorAction SilentlyContinue
                Invoke-WebRequest -Uri $Url -OutFile $tmp -UseBasicParsing
            }
        } else {
            Invoke-WebRequest -Uri $Url -OutFile $tmp -UseBasicParsing
        }
        if ((Get-Item $tmp).Length -lt 10000000) {
            Remove-Item $tmp -Force -ErrorAction SilentlyContinue
            throw "DocLayout-YOLO download too small."
        }
        Move-Item $tmp $Dest -Force
        return $Dest
    }
    $bgJobs += $layoutJob
}

# --- Step 4: Shared .venv (uv preferred, non-editable when shared!) + Prebuilt Standalone or parallel npm ci ---
Write-Status "STEP 4/6" "Setting up backend virtual environment and frontend..."
$isUsingSharedVenv = ($VenvDir -ne $LocalVenvDir)
if ($DryRun) {
    $uvFound = if ($uvExe) { $uvExe } else { Find-UvExe }
    $pkgTool = if ($uvFound) { "uv ($uvFound)" } else { "pip --prefer-binary --no-cache-dir (auto-fetching uv first)" }
    $instMode = if ($isUsingSharedVenv) { "non-editable" } else { "editable (-e)" }
    Write-Status "DRY-RUN" "Would prepare .venv at $VenvDir using $pkgTool [$instMode $InstallDir]."
    if ($hasPrebuiltStandalone) {
        Write-Status "DRY-RUN" "Would reuse prebuilt standalone bundle at $StandaloneServerJs (skipping npm ci & next build)."
    } else {
        Write-Status "DRY-RUN" "Would run 'npm ci' in parallel with Python setup, then 'npm run build' and remove web\.next\cache."
    }
} else {
    if (-not $uvExe) { $uvExe = Ensure-UvExe }
    $npmJob = $null
    if (-not $hasPrebuiltStandalone -and $nodeBinDir) {
        $npmCmdBg = Join-Path $nodeBinDir "npm.cmd"
        if (-not (Test-Path $npmCmdBg)) { $npmCmdBg = "npm.cmd" }
        Write-Status "INFO" "Starting frontend package install (npm ci) in parallel with backend setup..."
        $npmJob = Start-Job -Name "npm_ci" -ArgumentList $WebDir, $nodeBinDir, $npmCmdBg -ScriptBlock {
            param($Dir, $NodeDir, $Npm)
            $ErrorActionPreference = "Stop"
            if ($env:PATH -notlike "*$NodeDir*") { $env:PATH = "$NodeDir;$env:PATH" }
            Set-Location $Dir
            & $Npm ci --no-audit --no-fund
            if ($LASTEXITCODE -ne 0) { throw "npm ci exited with code $LASTEXITCODE" }
            return "ok"
        }
        $bgJobs += $npmJob
    }

    if (-not (Test-Path $VenvPython)) {
        New-Item -ItemType Directory -Path (Split-Path -Parent $VenvDir) -Force | Out-Null
        if ($uvExe) {
            Write-Status "INFO" "Creating shared Python venv via uv at $VenvDir..."
            & $uvExe venv --python $detectedPython $VenvDir
        } else {
            Write-Status "INFO" "Creating shared Python venv at $VenvDir..."
            & $detectedPython -m venv $VenvDir
        }
        if ($LASTEXITCODE -ne 0 -or -not (Test-Path $VenvPython)) {
            throw "Failed to create Python virtual environment."
        }
    }

    # Use non-editable install + --no-cache inside STEMSense-Shared\.venv so uninstalling Teacher never leaves a dangling .pth and uv leaves zero 1 GB wheel cache!
    if ($uvExe) {
        Write-Status "INFO" "Installing backend dependencies into .venv via uv (parallel, --no-cache)..."
        if ($isUsingSharedVenv) {
            & $uvExe pip install --no-cache --python $VenvPython $InstallDir
        } else {
            & $uvExe pip install --no-cache --python $VenvPython -e $InstallDir
        }
    } else {
        Write-Status "INFO" "Installing backend dependencies into .venv (single batched pip call)..."
        if ($isUsingSharedVenv) {
            & $VenvPython -m pip install --prefer-binary --no-cache-dir $InstallDir
        } else {
            & $VenvPython -m pip install --prefer-binary --no-cache-dir -e $InstallDir
        }
    }
    if ($LASTEXITCODE -ne 0) {
        throw "Backend dependency installation failed."
    }
    $detectedPython = $VenvPython

    # Wait for Node.js job before frontend build (verify target file directly to avoid PS 5.1 Receive-Job quirks)
    if ($nodeJob) {
        Wait-Job $nodeJob | Out-Null
        $expectedNode = Join-Path $NodeRuntimeDir "node.exe"
        if (Test-Path $expectedNode) {
            $detectedNode = $expectedNode
            $nodeBinDir = $NodeRuntimeDir
            Write-Status "OK" "Portable Node.js ready at $detectedNode."
        } else {
            $jobErr = Receive-Job $nodeJob 2>&1 | Out-String
            throw "Portable Node.js download failed: $jobErr"
        }
    }
    if ($nodeBinDir -and ($env:PATH -notlike "*$nodeBinDir*")) {
        $env:PATH = "$nodeBinDir;$env:PATH"
    }

    if ($hasPrebuiltStandalone) {
        Write-Status "SKIP" "Using prebuilt Next.js standalone bundle (skipped npm ci & next build)."
    } else {
        $npmCmd = if ($nodeBinDir -and (Test-Path (Join-Path $nodeBinDir "npm.cmd"))) {
            Join-Path $nodeBinDir "npm.cmd"
        } else {
            "npm.cmd"
        }
        if ($npmJob) {
            Wait-Job $npmJob | Out-Null
            try {
                Receive-Job $npmJob -ErrorAction Stop | Out-Null
                Write-Status "OK" "Frontend packages installed (parallel npm ci)."
            } catch {
                throw "Frontend npm ci failed: $($_.Exception.Message)"
            }
        } else {
            Write-Status "INFO" "Installing frontend packages (npm ci)..."
            Push-Location $WebDir
            try {
                & $npmCmd ci --no-audit --no-fund
                if ($LASTEXITCODE -ne 0) { throw "Frontend npm ci failed." }
            } finally {
                Pop-Location
            }
        }

        $supaCfg = Resolve-PublicSupabaseConfig
        Write-Status "INFO" "Building frontend (npm run build, edition=$Edition, BACKEND_URL=$BackendUrl)..."
        Push-Location $WebDir
        $prevEditionEnv = $env:NEXT_PUBLIC_STEMSENSE_EDITION
        $prevBackendUrlEnv = $env:BACKEND_URL
        $prevSupabaseUrlEnv = $env:NEXT_PUBLIC_SUPABASE_URL
        $prevSupabaseKeyEnv = $env:NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
        try {
            $env:NEXT_PUBLIC_STEMSENSE_EDITION = $Edition
            $env:BACKEND_URL = $BackendUrl
            if (-not [string]::IsNullOrWhiteSpace($supaCfg.Url) -and -not [string]::IsNullOrWhiteSpace($supaCfg.Key)) {
                $env:NEXT_PUBLIC_SUPABASE_URL = $supaCfg.Url
                $env:NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = $supaCfg.Key
                Write-Status "INFO" "Forwarding public Supabase URL and publishable key into frontend build."
            }
            & $npmCmd run build
            if ($LASTEXITCODE -ne 0) { throw "Frontend npm run build failed." }
            Sync-StandaloneAssets -TargetWebDir $WebDir
            $nextCacheDir = Join-Path $WebDir ".next\cache"
            if (Test-Path $nextCacheDir) {
                Remove-Item -Path $nextCacheDir -Recurse -Force -ErrorAction SilentlyContinue
                Write-Status "OK" "Cleared web\.next\cache to save disk space."
            }
        } finally {
            if ($null -eq $prevEditionEnv) { Remove-Item Env:NEXT_PUBLIC_STEMSENSE_EDITION -ErrorAction SilentlyContinue } else { $env:NEXT_PUBLIC_STEMSENSE_EDITION = $prevEditionEnv }
            if ($null -eq $prevBackendUrlEnv) { Remove-Item Env:BACKEND_URL -ErrorAction SilentlyContinue } else { $env:BACKEND_URL = $prevBackendUrlEnv }
            if ($null -eq $prevSupabaseUrlEnv) { Remove-Item Env:NEXT_PUBLIC_SUPABASE_URL -ErrorAction SilentlyContinue } else { $env:NEXT_PUBLIC_SUPABASE_URL = $prevSupabaseUrlEnv }
            if ($null -eq $prevSupabaseKeyEnv) { Remove-Item Env:NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY -ErrorAction SilentlyContinue } else { $env:NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = $prevSupabaseKeyEnv }
            Pop-Location
        }
    }
    Write-Status "OK" "Backend and frontend setup complete."
}

# --- Step 5: Edition-gated ML Models & Supertonic 3 (Kokoro only on fallback / -ForceKokoro) ---
Write-Status "STEP 5/6" "Checking ML models and offline speech engines..."
if ($chromeJob) {
    Wait-Job $chromeJob | Out-Null
    if (Test-Path $ChromeExePath) {
        Write-Status "OK" "Dedicated Chromium installed at $ChromeExePath."
    } else {
        $chErr = Receive-Job $chromeJob 2>&1 | Out-String
        Write-Status "WARN" "Could not download Chrome for Testing ($chErr). Launcher will use system Edge/Chrome/Brave if available."
    }
}

if ($EffectiveSkipLayout) {
    $why = if ($IsTeacherEdition -and -not $ForceLayoutModel) { "Teacher Edition default" } else { "-SkipLayoutModel" }
    Write-Status "SKIP" "Skipping DocLayout-YOLO ONNX download ($why)."
} elseif ($layoutAlreadyPresent -and -not $ForceLayoutModel) {
    Write-Status "SKIP" "DocLayout-YOLO ONNX weights already present."
} elseif ($DryRun) {
    Write-Status "DRY-RUN" "Would download DocLayout-YOLO ONNX to shared cache $docLayoutCacheDest."
} elseif ($layoutJob) {
    Wait-Job $layoutJob | Out-Null
    if ((Test-Path $docLayoutCacheDest) -and ((Get-Item $docLayoutCacheDest).Length -ge 10000000)) {
        Write-Status "OK" "DocLayout-YOLO ONNX cached at $docLayoutCacheDest."
    } else {
        $lyErr = Receive-Job $layoutJob 2>&1 | Out-String
        Write-Status "WARN" "DocLayout-YOLO download failed ($lyErr). Deterministic offline layout fallback remains available."
    }
}

$probeJsonText = Invoke-HardwareProbe -PythonExe $detectedPython
$probeObj = $probeJsonText | ConvertFrom-Json
$supertonicSupported = if ($null -ne $probeObj.supertonic_supported) { [bool]$probeObj.supertonic_supported } else { [bool]$probeObj.kokoro_supported }
$supertonicTier = if ($probeObj.supertonic_tier) { $probeObj.supertonic_tier } else { $probeObj.kokoro_tier }
Write-Status "INFO" "Hardware probe: supertonic_tier=$supertonicTier, supertonic_supported=$supertonicSupported, kokoro_tier=$($probeObj.kokoro_tier), kokoro_supported=$($probeObj.kokoro_supported)."

$supertonicReady = $false
if ($EffectiveSkipSupertonic) {
    $why = if ($IsTeacherEdition -and -not $ForceSupertonic) { "Teacher Edition default" } else { "-SkipSupertonic" }
    Write-Status "SKIP" "Skipping Supertonic 3 pre-cache ($why)."
} elseif ($supertonicSupported -or $ForceSupertonic) {
    if ($DryRun) {
        $supertonicReady = $true
        Write-Status "DRY-RUN" "Would reuse %USERPROFILE%\.cache\supertonic3 or pre-cache Supertonic 3 weights once (never duplicated per edition)."
    } elseif (-not $ForceSupertonic -and (Test-SupertonicCacheReady)) {
        $supertonicReady = $true
        Update-EnvKey -Key "TTS_PREFERRED_PROVIDER" -Value "supertonic" -Path $EnvFile
        Write-Status "SKIP" "Supertonic 3 weights already cached globally in user cache."
    } else {
        try {
            & $detectedPython -c "from supertonic import TTS; TTS(model='supertonic-3', auto_download=True)"
            if ($LASTEXITCODE -ne 0) {
                throw "Supertonic 3 weight pre-cache failed."
            }
            $supertonicReady = $true
            Update-EnvKey -Key "TTS_PREFERRED_PROVIDER" -Value "supertonic" -Path $EnvFile
            Write-Status "OK" "Supertonic 3 offline TTS weights cached (TTS_PREFERRED_PROVIDER=supertonic)."
        } catch {
            Write-Status "WARN" "Supertonic 3 setup failed ($($_.Exception.Message)). Will evaluate Kokoro fallback."
        }
    }
} else {
    Write-Status "SKIP" "Skipping Supertonic 3 pre-cache: $($probeObj.reason)"
}

# Only install/download Kokoro-82M when explicitly requested (-ForceKokoro) OR when Supertonic 3 failed/was unavailable.
$needKokoro = (-not $EffectiveSkipKokoro) -and ($ForceKokoro -or (-not $EffectiveSkipSupertonic -and -not $supertonicReady -and $probeObj.kokoro_supported))
$kokoroReady = $false
if ($EffectiveSkipKokoro) {
    $why = if ($IsTeacherEdition -and -not $ForceKokoro) { "Teacher Edition default" } else { "-SkipKokoro" }
    Write-Status "SKIP" "Skipping Kokoro-82M fallback ($why)."
    Update-EnvKey -Key "KOKORO_ENABLED" -Value "false" -Path $EnvFile
} elseif (-not $needKokoro) {
    Write-Status "SKIP" "Skipping Kokoro-82M (~115 MB) because Supertonic 3 is ready. Pass -ForceKokoro to install it anyway."
    Update-EnvKey -Key "KOKORO_ENABLED" -Value "false" -Path $EnvFile
} else {
    $kokoroOnnxDest = Join-Path $KokoroDir "kokoro-v1.0.int8.onnx"
    $kokoroVoicesDest = Join-Path $KokoroDir "voices-v1.0.bin"
    $localOnnxExists = (Test-Path (Join-Path $LocalKokoroDir "kokoro-v1.0.int8.onnx")) -and (Test-Path (Join-Path $LocalKokoroDir "voices-v1.0.bin"))
    if ($DryRun) {
        Write-Status "DRY-RUN" "Would install kokoro-onnx + soundfile and cache Kokoro-82M INT8 in shared $KokoroDir."
    } elseif ($localOnnxExists -and -not $ForceKokoro) {
        $kokoroReady = $true
        Update-EnvKey -Key "KOKORO_ENABLED" -Value "true" -Path $EnvFile
        Write-Status "SKIP" "Kokoro-82M INT8 already present locally."
    } else {
        try {
    $uvFound = if ($uvExe) { $uvExe } else { Find-UvExe }
    if ($uvFound) {
        & $uvFound pip install --no-cache --python $detectedPython kokoro-onnx soundfile
    } else {
        & $detectedPython -m pip install --prefer-binary --no-cache-dir kokoro-onnx soundfile
    }
            if ($LASTEXITCODE -ne 0) { throw "kokoro-onnx install failed." }
            Download-FileFast -Url $KokoroOnnxUrl -Destination $kokoroOnnxDest -Label "Kokoro-82M INT8 ONNX" -MinBytes 20000000 | Out-Null
            Download-FileFast -Url $KokoroVoicesUrl -Destination $kokoroVoicesDest -Label "Kokoro voices-v1.0.bin" -MinBytes 5000000 | Out-Null
            $kokoroReady = $true
            Update-EnvKey -Key "KOKORO_ENABLED" -Value "true" -Path $EnvFile
            Write-Status "OK" "Kokoro offline TTS fallback configured in $KokoroDir."
        } catch {
            Write-Status "WARN" "Kokoro setup failed ($($_.Exception.Message)). Falling back to cloud / Web Speech TTS."
            Update-EnvKey -Key "KOKORO_ENABLED" -Value "false" -Path $EnvFile
            Update-EnvKey -Key "TTS_FALLBACK" -Value "web_speech" -Path $EnvFile
        }
    }
}

if (-not $DryRun -and -not $supertonicReady) {
    if ($kokoroReady) {
        Update-EnvKey -Key "TTS_PREFERRED_PROVIDER" -Value "kokoro" -Path $EnvFile
    } else {
        Update-EnvKey -Key "TTS_PREFERRED_PROVIDER" -Value "auto" -Path $EnvFile
    }
}

# Clean up completed background jobs
foreach ($j in $bgJobs) {
    if ($j) { Remove-Job -Job $j -Force -ErrorAction SilentlyContinue }
}

# --- Step 6: Desktop & Start Menu shortcuts ---
Write-Status "STEP 6/6" "Configuring Desktop and Start Menu shortcuts..."
if ($SkipShortcuts) {
    Write-Status "SKIP" "Skipping shortcut creation because -SkipShortcuts was specified."
} elseif ($DryRun) {
    Write-Status "DRY-RUN" "Would create Desktop and Start Menu shortcuts named '$ShortcutName.lnk' pointing to $LauncherBat."
} elseif (-not (Test-Path $LauncherBat)) {
    Write-Status "WARN" "Launcher not found at $LauncherBat; skipping shortcut creation."
} else {
    $ws = New-Object -ComObject WScript.Shell
    $desktopLnk = Join-Path ([Environment]::GetFolderPath("Desktop")) "$ShortcutName.lnk"
    $startMenuDir = Join-Path ([Environment]::GetFolderPath("Programs")) $ShortcutName
    if (-not (Test-Path $startMenuDir)) {
        New-Item -ItemType Directory -Path $startMenuDir -Force | Out-Null
    }
    $startMenuLnk = Join-Path $startMenuDir "$ShortcutName.lnk"

    foreach ($lnkPath in @($desktopLnk, $startMenuLnk)) {
        $shortcut = $ws.CreateShortcut($lnkPath)
        $shortcut.TargetPath = $LauncherBat
        $shortcut.WorkingDirectory = $InstallDir
        $shortcut.Description = $ShortcutDescription
        $iconPath = Join-Path $InstallDir "assets\stemsense.ico"
        if (Test-Path $iconPath) {
            $shortcut.IconLocation = "$iconPath,0"
        }
        $shortcut.Save()
        Write-Status "OK" "Created shortcut: $lnkPath"
    }
}

Write-Status "DONE" "STEMSense installer finished."
exit 0
