# Build a production Android APK locally.
#
# DO NOT run:  npx eas-cli login   /   eas login   /   expo login
# This script never uses EAS cloud. It builds with Gradle on this PC.
#
# Stages sources to C:\bagnos-build (short path, no spaces) because Windows
# CMake/Ninja fails under deep Desktop paths like "SYSTEMS HABER\DTI SYSTEM\...".
#
# Usage:
#   cd mobile_app
#   .\build-apk.ps1
#   .\build-apk.ps1 -ApiUrl "https://cis-developer.tail5a8193.ts.net:8443"
#   .\build-apk.ps1 -Clean
#
# Output (copied back to your project):
#   mobile_app\dist\coop-kiosk-mobile-<version>-release.apk
param(
    [string]$ApiUrl = '',

    [switch]$SkipUrlSync,
    [switch]$SkipIconSync,
    [switch]$SkipInstall,
    [switch]$SkipPrebuild,
    [switch]$Clean,
    [switch]$DebugApk,
    [switch]$InStage
)

$ErrorActionPreference = 'Stop'

$SourceRoot = $PSScriptRoot
# Keep stage path extremely short — Ninja/CMake object paths embed full source paths (Win 260 limit).
$StageRoot = 'C:\b'
$KeyAlias = 'bagnos-release'
$KeyPass = 'bagnos-release'

function Write-Step($msg) {
    Write-Host ""
    Write-Host "==> $msg" -ForegroundColor Cyan
}

function Test-LongPathsEnabled {
    try {
        $v = (Get-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem' -Name LongPathsEnabled -ErrorAction Stop).LongPathsEnabled
        return ([int]$v -eq 1)
    } catch {
        return $false
    }
}

function Ensure-WindowsLongPaths {
    if (Test-LongPathsEnabled) {
        Write-Host "Windows long paths: ON"
        return
    }
    Write-Step "Windows long paths OFF — will use short-path CMake workaround (no Admin required)"
    Write-Host "Optional (Admin, once): enable long paths for fewer native build issues." -ForegroundColor DarkYellow
}

function Add-CmakeFlatSourcesHelper([string]$cmakePath) {
    # Insert a helper + rewrite add_library(... ${VAR} ...) sources to flat copies under _s/
    # so Ninja object paths stay under Windows 260 chars without Admin long-paths.
    if (-not (Test-Path $cmakePath)) { return $false }
    $text = [IO.File]::ReadAllText($cmakePath)
    if ($text -match 'BAGNOS_FLAT_SOURCES_V2') {
        Write-Host "Already patched: $cmakePath"
        return $true
    }

    # If an older patch was applied, restore from npm package on next install instead.
    if ($text -match 'BAGNOS_FLAT_SOURCES_V1') {
        Write-Host "Old flat patch present — will rely on package reinstall before V2 patch: $cmakePath"
        return $false
    }

    $helper = @'

# BAGNOS_FLAT_SOURCES_V2 — flatten source paths for Windows MAX_PATH
function(bagnos_flatten_sources out_var)
  set(_dir "${CMAKE_CURRENT_BINARY_DIR}/_s")
  file(MAKE_DIRECTORY "${_dir}")
  set(_out "")
  set(_i 0)
  foreach(_f ${ARGN})
    if(EXISTS "${_f}")
      math(EXPR _i "${_i}+1")
      get_filename_component(_ext "${_f}" EXT)
      get_filename_component(_srcdir "${_f}" DIRECTORY)
      # Keep quoted #include "Foo.h" working by copying sibling headers
      file(GLOB _hdrs "${_srcdir}/*.h" "${_srcdir}/*.hpp")
      foreach(_h ${_hdrs})
        get_filename_component(_hbn "${_h}" NAME)
        configure_file("${_h}" "${_dir}/${_hbn}" COPYONLY)
      endforeach()
      if(_ext STREQUAL "")
        set(_ext ".cpp")
      endif()
      set(_dst "${_dir}/f${_i}${_ext}")
      configure_file("${_f}" "${_dst}" COPYONLY)
      list(APPEND _out "${_dst}")
    endif()
  endforeach()
  include_directories("${_dir}")
  set(${out_var} "${_out}" PARENT_SCOPE)
endfunction()

'@

    # After cmake_minimum_required(...) insert helper
    if ($text -match '(?m)^cmake_minimum_required\([^\)]*\)\s*') {
        $text = [regex]::Replace($text, '(?m)^cmake_minimum_required\([^\)]*\)\s*', { param($m) $m.Value + $helper }, 1)
    } else {
        $text = $helper + $text
    }

    # Replace add_library( NAME TYPE ${A} ${B} ) source vars with flattened copies
    # Matches common RN codegen patterns with SHARED/OBJECT and ${var} lists
    $text = [regex]::Replace(
        $text,
        '(?s)(add_library\s*\(\s*[^\s\)]+\s+(?:SHARED|OBJECT|STATIC)\s+)((?:\$\{[A-Za-z0-9_]+\}|\s)+)(\s*\))',
        {
            param($m)
            $head = $m.Groups[1].Value
            $vars = $m.Groups[2].Value
            $tail = $m.Groups[3].Value
            $varNames = [regex]::Matches($vars, '\$\{([A-Za-z0-9_]+)\}') | ForEach-Object { $_.Groups[1].Value }
            if (-not $varNames -or $varNames.Count -eq 0) { return $m.Value }
            $expand = ($varNames | ForEach-Object { '${' + $_ + '}' }) -join ' '
            return ("bagnos_flatten_sources(_BAGNOS_FLAT_SRCS $expand)`r`n" + $head + '${_BAGNOS_FLAT_SRCS}' + $tail)
        }
    )

    [IO.File]::WriteAllText($cmakePath, $text, (New-Object Text.UTF8Encoding $false))
    Write-Host "Patched flat sources: $cmakePath"
    return $true
}

function Patch-NativeCmakeForShortPaths([string]$root) {
    $targets = @(
        'node_modules\react-native-gesture-handler\android\CMakeLists.txt',
        'node_modules\react-native-safe-area-context\android\src\main\jni\CMakeLists.txt',
        'node_modules\react-native-screens\android\src\main\jni\CMakeLists.txt',
        'node_modules\react-native-svg\android\src\main\jni\CMakeLists.txt',
        'node_modules\@react-native-async-storage\async-storage\android\build\generated\source\codegen\jni\CMakeLists.txt',
        'node_modules\@react-native-async-storage\async-storage\android\src\main\jni\CMakeLists.txt'
    )
    foreach ($rel in $targets) {
        $p = Join-Path $root $rel
        if (Test-Path $p) { [void](Add-CmakeFlatSourcesHelper $p) }
    }

    # Also force CMAKE_OBJECT_PATH_MAX in RN default app setup
    $appCmake = Join-Path $root 'node_modules\react-native\ReactAndroid\cmake-utils\default-app-setup\CMakeLists.txt'
    if (Test-Path $appCmake) {
        $t = [IO.File]::ReadAllText($appCmake)
        if ($t -notmatch 'BAGNOS_OBJECT_PATH_MAX') {
            $t = "set(CMAKE_OBJECT_PATH_MAX 128 CACHE STRING `"BAGNOS_OBJECT_PATH_MAX`" FORCE)`r`n" + $t
            [IO.File]::WriteAllText($appCmake, $t, (New-Object Text.UTF8Encoding $false))
            Write-Host "Patched RN default-app-setup CMAKE_OBJECT_PATH_MAX"
        }
    }
}

function Require-Command($name) {
    $cmd = Get-Command $name -ErrorAction SilentlyContinue
    if (-not $cmd) { throw "'$name' not found on PATH." }
    return $cmd
}

function Get-ConfigProductionUrl([string]$configJs) {
    $text = [IO.File]::ReadAllText($configJs)
    $m = [regex]::Match($text, "const\s+PRODUCTION_URL\s*=\s*['""]([^'""]+)['""]")
    if (-not $m.Success) { throw "Could not find PRODUCTION_URL in config.js" }
    return $m.Groups[1].Value.Trim().TrimEnd('/')
}

function Set-ConfigApiUrls([string]$configJs, [string]$appConfigJs, [string]$url) {
    $url = $url.Trim().TrimEnd('/')
    if (-not ($url -match '^https?://')) {
        throw "API URL must start with http:// or https:// (got: $url)"
    }

    $text = [IO.File]::ReadAllText($configJs)
    $updated = [regex]::Replace($text, "const\s+LOCAL_IP\s*=\s*['""][^'""]*['""]", "const LOCAL_IP = '$url'")
    $updated = [regex]::Replace($updated, "const\s+PRODUCTION_URL\s*=\s*['""][^'""]*['""]", "const PRODUCTION_URL = '$url'")
    if ($updated -ne $text) {
        [IO.File]::WriteAllText($configJs, $updated, (New-Object Text.UTF8Encoding $false))
        Write-Host "Updated config.js -> $url"
    } else {
        Write-Host "config.js already uses $url"
    }

    if (Test-Path $appConfigJs) {
        $appText = [IO.File]::ReadAllText($appConfigJs)
        $appUpdated = [regex]::Replace($appText, "apiBaseUrl\s*:\s*['""][^'""]*['""]", "apiBaseUrl: `"$url`"")
        if ($appUpdated -ne $appText) {
            [IO.File]::WriteAllText($appConfigJs, $appUpdated, (New-Object Text.UTF8Encoding $false))
            Write-Host "Updated app.config.js apiBaseUrl -> $url"
        }
    }
}

function Resolve-ApiUrl([string]$configJs, [string]$publicUrlFile) {
    if ($ApiUrl) { return $ApiUrl.Trim().TrimEnd('/') }
    if ($SkipUrlSync) { return (Get-ConfigProductionUrl $configJs) }
    if (Test-Path $publicUrlFile) {
        $fromSelfhost = (Get-Content -Raw $publicUrlFile).Trim().TrimEnd('/')
        if ($fromSelfhost) {
            Write-Host "Using selfhost public URL: $fromSelfhost"
            return $fromSelfhost
        }
    }
    return (Get-ConfigProductionUrl $configJs)
}

function Ensure-AndroidEnv {
    if (-not $env:ANDROID_HOME -or -not (Test-Path $env:ANDROID_HOME)) {
        $sdk = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
        if (-not (Test-Path $sdk)) { throw "Android SDK not found at $sdk. Install Android Studio / SDK first." }
        $env:ANDROID_HOME = $sdk
    }
    $env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
    Write-Host "ANDROID_HOME=$env:ANDROID_HOME"

    $jdkCandidates = @(
        'C:\Program Files\Java\jdk-17.0.2',
        'C:\Program Files\Android\Android Studio\jbr',
        'C:\Program Files\Java\jdk-17',
        $env:JAVA_HOME
    ) | Where-Object { $_ -and (Test-Path $_) }

    $javaHome = $null
    foreach ($c in $jdkCandidates) {
        if (Test-Path (Join-Path $c 'bin\java.exe')) { $javaHome = $c; break }
    }
    if (-not $javaHome) { throw "JDK 17 not found. Install at C:\Program Files\Java\jdk-17.0.2" }
    $env:JAVA_HOME = $javaHome
    $env:Path = "$(Join-Path $javaHome 'bin');$env:ANDROID_HOME\platform-tools;$env:Path"
    Write-Host "JAVA_HOME=$env:JAVA_HOME"
    cmd /c "`"$(Join-Path $javaHome 'bin\java.exe')`" -version"
}

function Sync-StageFromSource {
    Write-Step "Stage project to $StageRoot (short path, no spaces)"
    New-Item -ItemType Directory -Force -Path $StageRoot | Out-Null

    # Copy sources; exclude heavy/generated dirs (fresh npm install + prebuild in stage)
    # robocopy 0-7 = success with various copy stats; >=8 = error
    & robocopy $SourceRoot $StageRoot /MIR /R:2 /W:2 /NFL /NDL /NJH /NJS /NP `
        /XD node_modules android .expo .metro dist android-signing | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "robocopy failed (exit $LASTEXITCODE)" }

    # Keep existing release keystore if present in source
    $srcKey = Join-Path $SourceRoot 'android-signing'
    $dstKey = Join-Path $StageRoot 'android-signing'
    if (Test-Path $srcKey) {
        New-Item -ItemType Directory -Force -Path $dstKey | Out-Null
        Copy-Item -Force (Join-Path $srcKey '*') $dstKey -ErrorAction SilentlyContinue
    }
}

function Ensure-ReleaseKeystore([string]$root) {
    $keystoreDir = Join-Path $root 'android-signing'
    $keystorePath = Join-Path $keystoreDir 'release.keystore'
    $androidDir = Join-Path $root 'android'
    New-Item -ItemType Directory -Force -Path $keystoreDir | Out-Null

    if (-not (Test-Path $keystorePath)) {
        Write-Host "Creating local release keystore (one-time)..."
        $keytool = Join-Path $env:JAVA_HOME 'bin\keytool.exe'
        $ktLog = Join-Path $env:TEMP ("keytool-{0}.log" -f [guid]::NewGuid().ToString('N'))
        $ktCmd = "`"$keytool`" -genkeypair -v -storetype PKCS12 -keystore `"$keystorePath`" -alias `"$KeyAlias`" -keyalg RSA -keysize 2048 -validity 10000 -storepass `"$KeyPass`" -keypass `"$KeyPass`" -dname `"CN=BAGNOS MPC, OU=Mobile, O=BAGNOS, L=Ilocos Norte, ST=IN, C=PH`""
        cmd /c "$ktCmd > `"$ktLog`" 2>&1"
        if ($LASTEXITCODE -ne 0) {
            if (Test-Path $ktLog) { Get-Content $ktLog | Write-Host }
            throw "keytool failed"
        }
        Remove-Item $ktLog -ErrorAction SilentlyContinue
    }

    $gradleProps = Join-Path $androidDir 'gradle.properties'
    if (-not (Test-Path $gradleProps)) { throw "Missing gradle.properties" }
    $gp = [IO.File]::ReadAllText($gradleProps)
    $linesToEnsure = @(
        "systemProp.https.protocols=TLSv1.2,TLSv1.3",
        "systemProp.http.keepAlive=false",
        "systemProp.java.net.preferIPv4Stack=true",
        "org.gradle.parallel=false",
        "org.gradle.jvmargs=-Xmx4096m -XX:MaxMetaspaceSize=1024m -Dhttps.protocols=TLSv1.2,TLSv1.3 -Djava.net.preferIPv4Stack=true",
        # Phone APKs only (shorter native paths + faster)
        "reactNativeArchitectures=arm64-v8a",
        "MYAPP_UPLOAD_STORE_FILE=$($keystorePath -replace '\\','/')",
        "MYAPP_UPLOAD_KEY_ALIAS=$KeyAlias",
        "MYAPP_UPLOAD_STORE_PASSWORD=$KeyPass",
        "MYAPP_UPLOAD_KEY_PASSWORD=$KeyPass"
    )
    foreach ($line in $linesToEnsure) {
        $key = ($line -split '=', 2)[0]
        if ($gp -match "(?m)^$([regex]::Escape($key))=") {
            $gp = [regex]::Replace($gp, "(?m)^$([regex]::Escape($key))=.*$", $line)
        } else {
            if (-not $gp.EndsWith("`n")) { $gp += "`n" }
            $gp += "$line`n"
        }
    }
    [IO.File]::WriteAllText($gradleProps, $gp, (New-Object Text.UTF8Encoding $false))

    $appGradle = Join-Path $androidDir 'app\build.gradle'
    $g = [IO.File]::ReadAllText($appGradle)
    if ($g -notmatch 'MYAPP_UPLOAD_STORE_FILE') {
        $signingBlock = @'
    signingConfigs {
        release {
            if (project.hasProperty('MYAPP_UPLOAD_STORE_FILE')) {
                storeFile file(MYAPP_UPLOAD_STORE_FILE)
                storePassword MYAPP_UPLOAD_STORE_PASSWORD
                keyAlias MYAPP_UPLOAD_KEY_ALIAS
                keyPassword MYAPP_UPLOAD_KEY_PASSWORD
            }
        }
    }
'@
        if ($g -match '(?m)^\s*buildTypes\s*\{') {
            $g = $g -replace '(?m)^(\s*buildTypes\s*\{)', ($signingBlock + "`r`n`$1")
        }
        if ($g -match '(?s)release\s*\{[^}]*signingConfig\s+signingConfigs\.debug') {
            $g = [regex]::Replace($g, '(?s)(release\s*\{[^}]*?)signingConfig\s+signingConfigs\.debug', '$1signingConfig signingConfigs.release')
        } elseif ($g -match '(?s)release\s*\{' -and $g -notmatch '(?s)release\s*\{[^}]*signingConfig\s+signingConfigs\.release') {
            $g = [regex]::Replace($g, '(?s)(release\s*\{)', "`$1`r`n            signingConfig signingConfigs.release")
        }
        [IO.File]::WriteAllText($appGradle, $g, (New-Object Text.UTF8Encoding $false))
        Write-Host "Patched android/app/build.gradle for release signing"
    }

    # Force CMake to hash long object paths (Windows MAX_PATH / ninja 260-char limit)
    Ensure-CmakeShortObjectPaths $androidDir
}

function Ensure-CmakeShortObjectPaths([string]$androidDir) {
    $appGradle = Join-Path $androidDir 'app\build.gradle'
    if (-not (Test-Path $appGradle)) { return }
    $g = [IO.File]::ReadAllText($appGradle)
    if ($g -match 'CMAKE_OBJECT_PATH_MAX') { return }

    # Inject into defaultConfig { ... } once
    if ($g -match '(?s)(defaultConfig\s*\{)') {
        $inject = @'
        externalNativeBuild {
            cmake {
                // Hash long object filenames so Ninja does not hit Windows 260-char path limit
                arguments "-DCMAKE_OBJECT_PATH_MAX=128"
            }
        }
'@
        $g = [regex]::Replace($g, '(?s)(defaultConfig\s*\{)', "`$1`r`n$inject", 1)
        [IO.File]::WriteAllText($appGradle, $g, (New-Object Text.UTF8Encoding $false))
        Write-Host "Patched CMake CMAKE_OBJECT_PATH_MAX=128 for Windows path limit"
    }
}

function Get-AppVersion([string]$appConfigJs) {
    if (Test-Path $appConfigJs) {
        $t = [IO.File]::ReadAllText($appConfigJs)
        $m = [regex]::Match($t, "version\s*:\s*[""']([^""']+)[""']")
        if ($m.Success) { return $m.Groups[1].Value }
    }
    return '1.0.0'
}

function Invoke-Gradle([string]$androidDir, [string]$task, [switch]$RefreshDeps) {
    Push-Location $androidDir
    try {
        $env:NODE_ENV = 'production'
        $env:CI = '1'
        $env:EXPO_NO_TELEMETRY = '1'
        # Help flaky Google Maven TLS handshakes from Gradle/JVM on some Windows networks
        $env:GRADLE_OPTS = '-Djava.net.preferIPv4Stack=true -Dhttps.protocols=TLSv1.2,TLSv1.3'
        $extra = if ($RefreshDeps) { ' --refresh-dependencies' } else { '' }
        $gradleLog = Join-Path $env:TEMP ("gradle-" + [guid]::NewGuid().ToString('N') + '.log')
        # IMPORTANT: do not let gradle stdout become function return value in PowerShell
        cmd /c "gradlew.bat $task --no-daemon$extra > `"$gradleLog`" 2>&1"
        $code = $LASTEXITCODE
        if (Test-Path $gradleLog) {
            Get-Content $gradleLog | Write-Host
            if ($code -eq 0) { Remove-Item $gradleLog -ErrorAction SilentlyContinue }
        }
        return ,([int]$code)
    } finally {
        Pop-Location
    }
}

# ---- entry: stage then re-enter ----
if (-not $InStage) {
    $repoRoot = (Resolve-Path (Join-Path $SourceRoot '..')).Path
    $publicUrlFile = Join-Path $repoRoot 'selfhost\logs\public-url.txt'
    $configJs = Join-Path $SourceRoot 'config.js'
    $appConfigJs = Join-Path $SourceRoot 'app.config.js'

    Write-Host ""
    Write-Host "============================================================" -ForegroundColor Green
    Write-Host " LOCAL APK BUILD — NO Expo / EAS login required" -ForegroundColor Green
    Write-Host " Do NOT run: npx eas-cli login" -ForegroundColor Yellow
    Write-Host "============================================================" -ForegroundColor Green
    Write-Host "  source: $SourceRoot"
    Write-Host "  stage : $StageRoot"

    Require-Command 'node' | Out-Null
    Require-Command 'npm' | Out-Null
    Require-Command 'npx' | Out-Null
    Ensure-WindowsLongPaths

    Write-Step "Resolve production API URL (on source)"
    $resolvedUrl = Resolve-ApiUrl $configJs $publicUrlFile
    if (-not $SkipUrlSync) {
        Set-ConfigApiUrls $configJs $appConfigJs $resolvedUrl
    }

    if ($Clean -and (Test-Path $StageRoot)) {
        Write-Step "Remove stage folder for clean build"
        # Windows may leave paths >260 chars that Remove-Item cannot delete
        $empty = Join-Path $env:TEMP ("empty-" + [guid]::NewGuid().ToString('N'))
        New-Item -ItemType Directory -Force -Path $empty | Out-Null
        cmd /c "robocopy `"$empty`" `"$StageRoot`" /MIR /R:1 /W:1 /NFL /NDL /NJH /NJS /NP >nul"
        cmd /c "rmdir /s /q `"$StageRoot`""
        Remove-Item -Force -Recurse $empty -ErrorAction SilentlyContinue
        if (Test-Path $StageRoot) {
            cmd /c "rmdir /s /q `"\\?\$StageRoot`""
        }
        if (Test-Path $StageRoot) { throw "Could not delete stage folder $StageRoot — close apps using it and retry" }
    }

    Sync-StageFromSource

    $argList = @(
        '-NoProfile', '-ExecutionPolicy', 'Bypass',
        '-File', (Join-Path $StageRoot 'build-apk.ps1'),
        '-InStage',
        '-ApiUrl', $resolvedUrl,
        '-SkipUrlSync'
    )
    if ($SkipIconSync) { $argList += '-SkipIconSync' }
    if ($SkipInstall) { $argList += '-SkipInstall' }
    if ($SkipPrebuild) { $argList += '-SkipPrebuild' }
    if ($Clean) { $argList += '-Clean' }
    if ($DebugApk) { $argList += '-DebugApk' }

    Write-Step "Build inside stage"
    $p = Start-Process -FilePath 'powershell.exe' -ArgumentList $argList -WorkingDirectory $StageRoot -Wait -PassThru -NoNewWindow
    if ($p.ExitCode -ne 0) { exit $p.ExitCode }

    # Copy APK + keystore back to the real project folder
    $srcDist = Join-Path $StageRoot 'dist'
    $dstDist = Join-Path $SourceRoot 'dist'
    New-Item -ItemType Directory -Force -Path $dstDist | Out-Null
    if (Test-Path $srcDist) {
        Copy-Item -Force (Join-Path $srcDist '*.apk') $dstDist
    }
    $srcKey = Join-Path $StageRoot 'android-signing'
    $dstKey = Join-Path $SourceRoot 'android-signing'
    if (Test-Path $srcKey) {
        New-Item -ItemType Directory -Force -Path $dstKey | Out-Null
        Copy-Item -Force (Join-Path $srcKey '*') $dstKey -ErrorAction SilentlyContinue
    }
    $apk = Get-ChildItem (Join-Path $dstDist '*.apk') -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    Write-Host ""
    Write-Host "APK ready (no Expo login used)." -ForegroundColor Green
    if ($apk) {
        Write-Host "  File : $($apk.FullName)"
        Write-Host "  Size : $([math]::Round($apk.Length / 1MB, 2)) MB"
        Write-Host "  Install: adb install -r `"$($apk.FullName)`""
    }
    Write-Host "  API  : $resolvedUrl"
    exit 0
}

# ---- staged build (runs under C:\bagnos-build) ----
$MobileRoot = $PSScriptRoot
Set-Location $MobileRoot
Write-Host "Staged build at $MobileRoot" -ForegroundColor Green

Ensure-AndroidEnv

$resolvedUrl = if ($ApiUrl) { $ApiUrl } else { Get-ConfigProductionUrl (Join-Path $MobileRoot 'config.js') }
Set-ConfigApiUrls (Join-Path $MobileRoot 'config.js') (Join-Path $MobileRoot 'app.config.js') $resolvedUrl

if (-not $SkipInstall) {
    Write-Step "npm install (stage)"
    $env:NODE_OPTIONS = '--max-old-space-size=4096'
    npm install
    if ($LASTEXITCODE -ne 0) { throw "npm install failed (exit $LASTEXITCODE)" }
}

Write-Step "Reinstall native modules then patch for Windows path limit"
# Restore pristine CMakeLists (undo any previous flat patches), then apply V2
$nativePkgs = @(
    'react-native-gesture-handler',
    'react-native-safe-area-context',
    'react-native-screens',
    'react-native-svg',
    '@react-native-async-storage/async-storage'
)
Push-Location $MobileRoot
try {
    foreach ($pkg in $nativePkgs) {
        $pkgPath = Join-Path 'node_modules' ($pkg -replace '/', '\')
        if (Test-Path $pkgPath) {
            cmd /c "rmdir /s /q `"$pkgPath`"" | Out-Null
        }
    }
    npm install --no-audit --no-fund $nativePkgs
    if ($LASTEXITCODE -ne 0) { throw "npm reinstall of native modules failed" }
} finally {
    Pop-Location
}
Patch-NativeCmakeForShortPaths $MobileRoot

if (-not $SkipIconSync) {
    Write-Step "Sync store logo / app name (non-fatal)"
    try {
        $env:STORE_API_BASE_URL = $resolvedUrl
        npm run sync:icon
    } catch {
        Write-Host "Icon sync skipped: $_" -ForegroundColor Yellow
    }
}

$androidDir = Join-Path $MobileRoot 'android'
if ($Clean -and (Test-Path $androidDir)) {
    Remove-Item -Recurse -Force $androidDir
}

if (-not $SkipPrebuild -or -not (Test-Path $androidDir)) {
    Write-Step "expo prebuild"
    $env:CI = '1'
    $env:EXPO_NO_TELEMETRY = '1'
    $prebuildArgs = @('expo', 'prebuild', '--platform', 'android')
    if ($Clean) { $prebuildArgs += '--clean' }
    & npx @prebuildArgs
    if ($LASTEXITCODE -ne 0) { throw "expo prebuild failed (exit $LASTEXITCODE)" }
}

if (-not (Test-Path (Join-Path $androidDir 'gradlew.bat'))) {
    throw "android\gradlew.bat missing"
}

$gradleTask = if ($DebugApk) { 'assembleDebug' } else { 'assembleRelease' }
Write-Step "Configure Android signing / CMake path fixes"
if (-not $DebugApk) {
    Ensure-ReleaseKeystore $MobileRoot
} else {
    Ensure-CmakeShortObjectPaths (Join-Path $MobileRoot 'android')
}

Write-Step "Gradle $gradleTask (local — no EAS)"
$code = 1
for ($attempt = 1; $attempt -le 3; $attempt++) {
    Write-Host "Gradle attempt $attempt of 3..."
    if ($attempt -eq 1) {
        $code = [int](Invoke-Gradle $androidDir $gradleTask)[-1]
    } else {
        $code = [int](Invoke-Gradle $androidDir $gradleTask -RefreshDeps)[-1]
    }
    if ($code -eq 0) { break }
    Write-Host "Gradle failed (exit $code) — waiting then retry..." -ForegroundColor Yellow
    Start-Sleep -Seconds (5 * $attempt)
}
if ($code -ne 0) { throw "Gradle $gradleTask failed (exit $code)" }

Write-Step "Collect APK"
$apkGlob = if ($DebugApk) {
    Join-Path $androidDir 'app\build\outputs\apk\debug\*.apk'
} else {
    Join-Path $androidDir 'app\build\outputs\apk\release\*.apk'
}
$apk = Get-ChildItem $apkGlob | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $apk) { throw "APK not found at $apkGlob" }

$distDir = Join-Path $MobileRoot 'dist'
New-Item -ItemType Directory -Force -Path $distDir | Out-Null
$version = Get-AppVersion (Join-Path $MobileRoot 'app.config.js')
$kind = if ($DebugApk) { 'debug' } else { 'release' }
$outPath = Join-Path $distDir "coop-kiosk-mobile-$version-$kind.apk"
Copy-Item -Force $apk.FullName $outPath
Write-Host "Staged APK: $outPath ($([math]::Round((Get-Item $outPath).Length / 1MB, 2)) MB)"
