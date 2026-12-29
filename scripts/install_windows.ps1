<#
.SYNOPSIS
    STEMSense All-in-One Windows Bootstrapper (100% keyboard & screen-reader accessible).

.DESCRIPTION
    Idempotently installs and configures STEMSense dependencies into the target install directory:
      1. Python 3.11/3.12 (detect existing compatible Python or download official Python into runtime\python\)
      2. Node.js LTS >= 20 (detect existing Node >= 20 or download portable zip into runtime\node\)
      3. Dedicated Chrome for Testing / Chromium binary into runtime\chrome\
      4. Backend .venv & pip install + Frontend npm ci & npm run build
      5. ML Models (DocLayout-YOLO ONNX + hardware-gated Kokoro-82M INT8 ONNX & voices)
      6. Desktop & Start Menu shortcuts pointing to Launch_STEMSense.bat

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
$PythonRuntimeDir = Join-Path $RuntimeDir "python"
$SharedPythonDir = if ($env:LOCALAPPDATA) {
    Join-Path $env:LOCALAPPDATA "Programs\STEMSense-Shared\python312"
} else {
    $PythonRuntimeDir
}
$NodeRuntimeDir = Join-Path $RuntimeDir "node"
$ChromeRuntimeDir = Join-Path $RuntimeDir "chrome"
$ChromeExePath = Join-Path $ChromeRuntimeDir "chrome-win64\chrome.exe"
$VenvDir = Join-Path $InstallDir ".venv"
$VenvPython = Join-Path $VenvDir "Scripts\python.exe"
$WebDir = Join-Path $InstallDir "web"
$ModelsDir = Join-Path $InstallDir "models"
$CacheModelsDir = Join-Path $InstallDir ".cache\models"
$KokoroDir = Join-Path $ModelsDir "kokoro"
$EnvFile = Join-Path $InstallDir ".env"
$EnvExample = Join-Path $InstallDir ".env.example"
$ProbeScript = Join-Path $InstallDir "scripts\hardware_probe.py"
$FetchLayoutScript = Join-Path $InstallDir "scripts\fetch_layout_model.py"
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
$NodeLtsVersion = "20.18.1"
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

function Find-SystemPython {
    $candidates = @()
    if (Test-Path $VenvPython) {
        $candidates += $VenvPython
    }
    $localPy = Join-Path $PythonRuntimeDir "python.exe"
    if (Test-Path $localPy) {
        $candidates += $localPy
    }
    if ($SharedPythonDir) {
        $sharedPy = Join-Path $SharedPythonDir "python.exe"
        if (Test-Path $sharedPy) {
            $candidates += $sharedPy
        }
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
            $verArgs = @("-c", "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}')")
            if ($exe -like "*py.exe") {
                $verArgs = @("-3.12", "-c", "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}')")
                $out = & $exe @verArgs 2>$null
                if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($out)) {
                    $verArgs = @("-3.11", "-c", "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}')")
                    $out = & $exe @verArgs 2>$null
                }
            } else {
                $out = & $exe @verArgs 2>$null
            }
            if ($LASTEXITCODE -eq 0 -and $out) {
                $verStr = $out.Trim()
                $parts = $verStr.Split(".")
                if ($parts.Count -ge 2) {
                    $maj = [int]$parts[0]
                    $min = [int]$parts[1]
                    if ($maj -eq 3 -and ($min -eq 11 -or $min -eq 12 -or $min -ge 13)) {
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
    $localNode = Join-Path $NodeRuntimeDir "node.exe"
    if (Test-Path $localNode) {
        $candidates += $localNode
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
    $layoutReady = (Test-Path $layoutCacheFile) -and ((Get-Item $layoutCacheFile).Length -ge 10000000)
    $layoutPathVal = if ($layoutReady) { $layoutCacheFile } else { $null }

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

function Download-FileWithFallback {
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
    Invoke-WebRequest -Uri $Url -OutFile $tmpFile -UseBasicParsing
    if (-not (Test-Path $tmpFile) -or ((Get-Item $tmpFile).Length -lt $MinBytes)) {
        Remove-Item -Path $tmpFile -Force -ErrorAction SilentlyContinue
        throw "Downloaded file for $Label was missing or smaller than expected ($MinBytes bytes)."
    }
    Move-Item -Path $tmpFile -Destination $Destination -Force
    Write-Status "OK" "Downloaded $Label."
    return $true
}

# --- CheckOnly fast path: emit strictly valid JSON and exit 0 ---
$detectedPython = Find-SystemPython
if ($CheckOnly) {
    $probeJson = Invoke-HardwareProbe -PythonExe $detectedPython
    Write-Output $probeJson
    exit 0
}

Write-Status "INFO" "STEMSense Windows Installer (edition=$Edition)"
Write-Status "INFO" "Install directory: $InstallDir"
if ($DryRun) {
    Write-Status "INFO" "Mode: DRY-RUN (no files, downloads, or shortcuts will be modified)."
}
if ($SkipLayoutModel) {
    Write-Status "INFO" "Layout model option: -SkipLayoutModel enabled."
} elseif ($ForceLayoutModel) {
    Write-Status "INFO" "Layout model option: -ForceLayoutModel enabled."
}
if ($SkipKokoro) {
    Write-Status "INFO" "Kokoro option: -SkipKokoro enabled."
} elseif ($ForceKokoro) {
    Write-Status "INFO" "Kokoro option: -ForceKokoro enabled."
}

# --- Step 1: Python 3.11/3.12 ---
Write-Status "STEP 1/6" "Checking Python 3.11/3.12 runtime..."
if ($detectedPython) {
    Write-Status "OK" "Found compatible Python: $detectedPython"
} else {
    Write-Status "INFO" "No compatible system Python found. Preparing standalone runtime in $SharedPythonDir..."
    if ($DryRun) {
        Write-Status "DRY-RUN" "Would download official Python 3.12.8 installer to $RuntimeDir and install silently into $SharedPythonDir (with venv and pip)."
    } else {
        New-Item -ItemType Directory -Path $RuntimeDir -Force | Out-Null
        New-Item -ItemType Directory -Path $SharedPythonDir -Force | Out-Null
        $pyInstaller = Join-Path $RuntimeDir "python-3.12.8-amd64.exe"
        Download-FileWithFallback -Url $PythonInstallerUrl -Destination $pyInstaller -Label "Python 3.12.8 installer" -MinBytes 15000000 | Out-Null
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
        Write-Status "OK" "Standalone Python runtime ready at $detectedPython."
    }
}

# --- Step 2: Node.js LTS >= 20 ---
Write-Status "STEP 2/6" "Checking Node.js LTS (>= 20)..."
$detectedNode = Find-CompatibleNode
$nodeBinDir = $null
if ($detectedNode) {
    $nodeBinDir = Split-Path -Parent $detectedNode
    Write-Status "OK" "Found compatible Node.js: $detectedNode"
} else {
    Write-Status "INFO" "No compatible system Node.js >= 20 found. Preparing portable Node.js in $NodeRuntimeDir..."
    if ($DryRun) {
        Write-Status "DRY-RUN" "Would download Node.js v$NodeLtsVersion portable zip to $NodeRuntimeDir."
    } else {
        New-Item -ItemType Directory -Path $RuntimeDir -Force | Out-Null
        $nodeZip = Join-Path $RuntimeDir "node-v$NodeLtsVersion-win-x64.zip"
        Download-FileWithFallback -Url $NodeZipUrl -Destination $nodeZip -Label "Node.js v$NodeLtsVersion LTS" -MinBytes 15000000 | Out-Null
        $extractTmp = Join-Path $RuntimeDir "_node_extract"
        if (Test-Path $extractTmp) {
            Remove-Item -Path $extractTmp -Recurse -Force
        }
        Expand-Archive -Path $nodeZip -DestinationPath $extractTmp -Force
        $innerDir = Get-ChildItem -Path $extractTmp -Directory | Select-Object -First 1
        if (-not $innerDir) {
            throw "Node.js archive did not contain an expected top-level directory."
        }
        if (Test-Path $NodeRuntimeDir) {
            Remove-Item -Path $NodeRuntimeDir -Recurse -Force
        }
        Move-Item -Path $innerDir.FullName -Destination $NodeRuntimeDir -Force
        Remove-Item -Path $extractTmp -Recurse -Force -ErrorAction SilentlyContinue
        Remove-Item -Path $nodeZip -Force -ErrorAction SilentlyContinue
        $detectedNode = Join-Path $NodeRuntimeDir "node.exe"
        $nodeBinDir = $NodeRuntimeDir
        if (-not (Test-Path $detectedNode)) {
            throw "Failed to install portable Node.js into $NodeRuntimeDir."
        }
        Write-Status "OK" "Portable Node.js ready at $detectedNode."
    }
}

if ($nodeBinDir -and ($env:PATH -notlike "*$nodeBinDir*")) {
    $env:PATH = "$nodeBinDir;$env:PATH"
}

# --- Step 3: Dedicated Chrome for Testing / Chromium binary ---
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
if ($systemBrowser) {
    Write-Status "SKIP" "Found system browser ($systemBrowser); skipping Chrome for Testing download."
} elseif (Test-Path $ChromeExePath) {
    Write-Status "SKIP" "Dedicated Chromium already installed at $ChromeExePath."
} else {
    if ($DryRun) {
        Write-Status "DRY-RUN" "Would query Chrome for Testing metadata ($CftJsonUrl) and download chrome-win64.zip into $ChromeRuntimeDir."
    } else {
        try {
            Write-Status "INFO" "No system Edge/Chrome/Brave found. Querying official Chrome for Testing stable channel..."
            $cftMeta = Invoke-RestMethod -Uri $CftJsonUrl -UseBasicParsing -TimeoutSec 10
            $chromeDownloads = $cftMeta.channels.Stable.downloads.chrome
            $win64Entry = $chromeDownloads | Where-Object { $_.platform -eq "win64" } | Select-Object -First 1
            if (-not $win64Entry -or -not $win64Entry.url) {
                throw "No win64 download URL found in Chrome for Testing metadata."
            }
            New-Item -ItemType Directory -Path $ChromeRuntimeDir -Force | Out-Null
            $chromeZip = Join-Path $RuntimeDir "chrome-win64.zip"
            Download-FileWithFallback -Url $win64Entry.url -Destination $chromeZip -Label "Chrome for Testing (win64)" -MinBytes 50000000 | Out-Null
            Expand-Archive -Path $chromeZip -DestinationPath $ChromeRuntimeDir -Force
            Remove-Item -Path $chromeZip -Force -ErrorAction SilentlyContinue
            if (-not (Test-Path $ChromeExePath)) {
                throw "Expected binary not found after extraction: $ChromeExePath"
            }
            Write-Status "OK" "Dedicated Chromium installed at $ChromeExePath."
        } catch {
            Write-Status "WARN" "Could not download Chrome for Testing ($($_.Exception.Message)). Launcher will fall back to system Edge/Chrome/Brave."
        }
    }
}

# --- Step 4: Backend .venv + pip install & Frontend npm ci + build ---
Write-Status "STEP 4/6" "Setting up backend virtual environment and frontend build..."
if ($DryRun) {
    if (Test-Path $VenvPython) {
        Write-Status "DRY-RUN" "Existing .venv detected at $VenvDir; would run pip install -e $InstallDir."
    } else {
        Write-Status "DRY-RUN" "Would create .venv at $VenvDir and run pip install -e $InstallDir."
    }
    Write-Status "DRY-RUN" "Would run 'npm ci' and 'npm run build' in $WebDir with NEXT_PUBLIC_STEMSENSE_EDITION=$Edition and BACKEND_URL=$BackendUrl."
} else {
    if (-not (Test-Path $VenvPython)) {
        Write-Status "INFO" "Creating Python virtual environment at $VenvDir..."
        & $detectedPython -m venv $VenvDir
        if ($LASTEXITCODE -ne 0 -or -not (Test-Path $VenvPython)) {
            throw "Failed to create Python virtual environment."
        }
    }
    Write-Status "INFO" "Installing backend dependencies into .venv..."
    & $VenvPython -m pip install -e $InstallDir
    if ($LASTEXITCODE -ne 0) {
        throw "Backend pip install failed."
    }
    $detectedPython = $VenvPython

    $npmCmd = if ($nodeBinDir -and (Test-Path (Join-Path $nodeBinDir "npm.cmd"))) {
        Join-Path $nodeBinDir "npm.cmd"
    } else {
        "npm.cmd"
    }
    Write-Status "INFO" "Installing frontend packages (npm ci)..."
    Push-Location $WebDir
    $prevEditionEnv = $env:NEXT_PUBLIC_STEMSENSE_EDITION
    $prevBackendUrlEnv = $env:BACKEND_URL
    $prevSupabaseUrlEnv = $env:NEXT_PUBLIC_SUPABASE_URL
    $prevSupabaseKeyEnv = $env:NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    try {
        & $npmCmd ci
        if ($LASTEXITCODE -ne 0) {
            throw "Frontend npm ci failed."
        }
        $supaCfg = Resolve-PublicSupabaseConfig
        Write-Status "INFO" "Building frontend (npm run build, edition=$Edition, BACKEND_URL=$BackendUrl)..."
        $env:NEXT_PUBLIC_STEMSENSE_EDITION = $Edition
        $env:BACKEND_URL = $BackendUrl
        if (-not [string]::IsNullOrWhiteSpace($supaCfg.Url) -and -not [string]::IsNullOrWhiteSpace($supaCfg.Key)) {
            $env:NEXT_PUBLIC_SUPABASE_URL = $supaCfg.Url
            $env:NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = $supaCfg.Key
            Write-Status "INFO" "Forwarding public Supabase URL and publishable key into frontend build."
        }
        & $npmCmd run build
        if ($LASTEXITCODE -ne 0) {
            throw "Frontend npm run build failed."
        }
    } finally {
        if ($null -eq $prevEditionEnv) { Remove-Item Env:NEXT_PUBLIC_STEMSENSE_EDITION -ErrorAction SilentlyContinue } else { $env:NEXT_PUBLIC_STEMSENSE_EDITION = $prevEditionEnv }
        if ($null -eq $prevBackendUrlEnv) { Remove-Item Env:BACKEND_URL -ErrorAction SilentlyContinue } else { $env:BACKEND_URL = $prevBackendUrlEnv }
        if ($null -eq $prevSupabaseUrlEnv) { Remove-Item Env:NEXT_PUBLIC_SUPABASE_URL -ErrorAction SilentlyContinue } else { $env:NEXT_PUBLIC_SUPABASE_URL = $prevSupabaseUrlEnv }
        if ($null -eq $prevSupabaseKeyEnv) { Remove-Item Env:NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY -ErrorAction SilentlyContinue } else { $env:NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = $prevSupabaseKeyEnv }
        Pop-Location
    }
    Write-Status "OK" "Backend and frontend setup complete."
}

# --- Step 5: ML Models & Hardware-Gated Kokoro TTS ---
Write-Status "STEP 5/6" "Checking ML models and Kokoro TTS compatibility..."
$docLayoutCacheDest = Join-Path $CacheModelsDir $DocLayoutFilename
if ($SkipLayoutModel) {
    Write-Status "SKIP" "Skipping DocLayout-YOLO ONNX download because -SkipLayoutModel was specified."
} elseif (-not $ForceLayoutModel -and (Test-Path $docLayoutCacheDest) -and ((Get-Item $docLayoutCacheDest).Length -ge 10000000)) {
    Write-Status "SKIP" "DocLayout-YOLO ONNX weights already present at $docLayoutCacheDest."
} elseif ($DryRun) {
    Write-Status "DRY-RUN" "Would run scripts\fetch_layout_model.py to download and SHA256-verify DocLayout-YOLO ONNX to $docLayoutCacheDest."
} else {
    try {
        if ($detectedPython -and (Test-Path $FetchLayoutScript)) {
            $fetchArgs = @($FetchLayoutScript, "--dest", $docLayoutCacheDest)
            if ($ForceLayoutModel) {
                $fetchArgs += "--force"
            }
            & $detectedPython @fetchArgs
            if ($LASTEXITCODE -ne 0) {
                throw "fetch_layout_model.py exited with code $LASTEXITCODE"
            }
        } else {
            Download-FileWithFallback -Url $DocLayoutUrl -Destination $docLayoutCacheDest -Label "DocLayout-YOLO ONNX" -MinBytes 10000000 | Out-Null
        }
    } catch {
        Write-Status "WARN" "DocLayout-YOLO download failed ($($_.Exception.Message)). Deterministic offline layout fallback remains available."
    }
}

$probeJsonText = Invoke-HardwareProbe -PythonExe $detectedPython
$probeObj = $probeJsonText | ConvertFrom-Json
$supertonicSupported = if ($null -ne $probeObj.supertonic_supported) { [bool]$probeObj.supertonic_supported } else { [bool]$probeObj.kokoro_supported }
$supertonicTier = if ($probeObj.supertonic_tier) { $probeObj.supertonic_tier } else { $probeObj.kokoro_tier }
Write-Status "INFO" "Hardware probe result: supertonic_tier=$supertonicTier, supertonic_supported=$supertonicSupported, tier=$($probeObj.kokoro_tier), kokoro_supported=$($probeObj.kokoro_supported)."
Write-Status "INFO" $probeObj.reason

$supertonicReady = $false
if ($SkipSupertonic) {
    Write-Status "SKIP" "Skipping Supertonic 3 pre-cache because -SkipSupertonic was specified."
} elseif ($supertonicSupported -or $ForceSupertonic) {
    if ($ForceSupertonic -and -not $supertonicSupported) {
        Write-Status "WARN" "Proceeding with Supertonic 3 pre-cache despite hardware check because -ForceSupertonic was specified."
    }
    if ($DryRun) {
        Write-Status "DRY-RUN" "Would ensure supertonic, onnxruntime, soundfile packages are installed."
        Write-Status "DRY-RUN" "Would pre-cache Supertonic 3 ONNX weights into the user cache and set TTS_PREFERRED_PROVIDER=supertonic in $EnvFile."
    } else {
        try {
            & $detectedPython -m pip install supertonic onnxruntime soundfile
            if ($LASTEXITCODE -ne 0) {
                throw "pip install for supertonic failed."
            }
            & $detectedPython -c "from supertonic import TTS; TTS(model='supertonic-3', auto_download=True)"
            if ($LASTEXITCODE -ne 0) {
                throw "Supertonic 3 weight pre-cache failed."
            }
            $supertonicReady = $true
            Update-EnvKey -Key "TTS_PREFERRED_PROVIDER" -Value "supertonic" -Path $EnvFile
            Write-Status "OK" "Supertonic 3 offline TTS weights cached (TTS_PREFERRED_PROVIDER=supertonic)."
        } catch {
            Write-Status "WARN" "Supertonic 3 setup failed ($($_.Exception.Message)). Falling back to Kokoro / cloud / Web Speech TTS."
        }
    }
} else {
    Write-Status "SKIP" "Skipping Supertonic 3 pre-cache: $($probeObj.reason)"
}

if ($SkipLayoutModel) {
    Write-Status "INFO" "Layout model option: -SkipLayoutModel enabled."
} elseif ($ForceLayoutModel) {
    Write-Status "INFO" "Layout model option: -ForceLayoutModel enabled."
}
$kokoroReady = $false
if ($SkipKokoro) {
    Write-Status "SKIP" "Skipping Kokoro-82M download because -SkipKokoro was specified."
    Update-EnvKey -Key "KOKORO_ENABLED" -Value "false" -Path $EnvFile
    Update-EnvKey -Key "TTS_FALLBACK" -Value "web_speech" -Path $EnvFile
} elseif ($probeObj.kokoro_supported -or $ForceKokoro) {
    if ($ForceKokoro -and -not $probeObj.kokoro_supported) {
        Write-Status "WARN" "Proceeding with Kokoro installation despite hardware check because -ForceKokoro was specified."
    }
    $kokoroOnnxDest = Join-Path $KokoroDir "kokoro-v1.0.int8.onnx"
    $kokoroVoicesDest = Join-Path $KokoroDir "voices-v1.0.bin"
    if ($DryRun) {
        Write-Status "DRY-RUN" "Would ensure kokoro-onnx, onnxruntime, soundfile packages are installed."
        Write-Status "DRY-RUN" "Would download Kokoro-82M INT8 ONNX to $kokoroOnnxDest and voices to $kokoroVoicesDest."
        Write-Status "DRY-RUN" "Would run Kokoro self-check and set KOKORO_ENABLED=true in $EnvFile."
    } else {
        try {
            & $detectedPython -m pip install kokoro-onnx onnxruntime soundfile
            if ($LASTEXITCODE -ne 0) {
                throw "pip install for kokoro-onnx failed."
            }
            Download-FileWithFallback -Url $KokoroOnnxUrl -Destination $kokoroOnnxDest -Label "Kokoro-82M INT8 ONNX" -MinBytes 20000000 | Out-Null
            Download-FileWithFallback -Url $KokoroVoicesUrl -Destination $kokoroVoicesDest -Label "Kokoro voices-v1.0.bin" -MinBytes 5000000 | Out-Null
            $selfCheckRaw = Invoke-HardwareProbe -PythonExe $detectedPython -BenchKokoro
            $selfCheck = $selfCheckRaw | ConvertFrom-Json
            if ($selfCheck.benchmark -and $selfCheck.benchmark.ran) {
                Write-Status "INFO" "Kokoro self-check RTF: $($selfCheck.benchmark.rtf) (passed=$($selfCheck.benchmark.passed))"
            }
            $kokoroReady = $true
            Update-EnvKey -Key "KOKORO_ENABLED" -Value "true" -Path $EnvFile
            Write-Status "OK" "Kokoro offline TTS configured."
        } catch {
            Write-Status "WARN" "Kokoro setup failed ($($_.Exception.Message)). Falling back to Web Speech / cloud TTS."
            Update-EnvKey -Key "KOKORO_ENABLED" -Value "false" -Path $EnvFile
            Update-EnvKey -Key "TTS_FALLBACK" -Value "web_speech" -Path $EnvFile
        }
    }
} else {
    Write-Status "SKIP" "Skipping Kokoro-82M download: $($probeObj.reason)"
    Update-EnvKey -Key "KOKORO_ENABLED" -Value "false" -Path $EnvFile
    Update-EnvKey -Key "TTS_FALLBACK" -Value "web_speech" -Path $EnvFile
}

if (-not $DryRun -and -not $supertonicReady) {
    if ($kokoroReady) {
        Update-EnvKey -Key "TTS_PREFERRED_PROVIDER" -Value "kokoro" -Path $EnvFile
    } else {
        Update-EnvKey -Key "TTS_PREFERRED_PROVIDER" -Value "auto" -Path $EnvFile
    }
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
