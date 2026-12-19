param([switch]$ModelsOnly, [switch]$DailyOnly, [switch]$ReloadModels)
$ErrorActionPreference = "Stop"
$ScriptsDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectRoot = Split-Path -Parent $ScriptsDir
Set-Location $ProjectRoot

$DataDir = Join-Path $ProjectRoot "data"
New-Item -ItemType Directory -Path $DataDir -Force | Out-Null

$DailyPort = 48701
$TalkPort  = 48702

$defaultFolder = Join-Path $env:USERPROFILE ".cache\huggingface\hub"
$configFile = Join-Path $DataDir "model-directory.json"
$llmConfigFile = Join-Path $ProjectRoot "config\llm-config.json"

$dailyDevice    = "gpu"
$talkDevice     = "gpu"
$dailyKvOnCpu   = $false
$talkKvOnCpu    = $false
$dailyCtxSize   = 32768
$talkCtxSize    = 32768
$dailyModelPath = ""
$talkModelPath  = ""
$cfgModelDir    = ""

if (Test-Path -LiteralPath $llmConfigFile) {
  $rawCfg = Get-Content -LiteralPath $llmConfigFile -Raw -Encoding UTF8
  # Auto-fix Windows "Copy as path" pastes like ""C:\foo\bar.gguf"" or unescaped single backslashes in path fields
  $sanitizedCfg = [regex]::Replace(
    $rawCfg,
    '("(?i:modelPath|modelDirectory)"\s*:\s*)"+([^"\r\n]*)"+',
    {
      param($m)
      $p = $m.Groups[2].Value.Trim().Replace('\', '/')
      return $m.Groups[1].Value + '"' + $p + '"'
    }
  )
  try {
    $cfg = $sanitizedCfg | ConvertFrom-Json
  } catch {
    throw "llm-config.json 파싱 실패: $($_.Exception.Message)"
  }
  if ($cfg.modelDirectory) { $cfgModelDir = [string]$cfg.modelDirectory }

  if ($cfg.daily -is [string]) {
    if ($cfg.daily -eq "gpu" -or $cfg.daily -eq "cpu") { $dailyDevice = $cfg.daily }
  } elseif ($cfg.daily) {
    if ($cfg.daily.device -eq "gpu" -or $cfg.daily.device -eq "cpu") { $dailyDevice = $cfg.daily.device }
    if ($cfg.daily.kvOnCpu -eq $true) { $dailyKvOnCpu = $true }
    if ($cfg.daily.ctxSize -and [int]$cfg.daily.ctxSize -ge 2048) { $dailyCtxSize = [int]$cfg.daily.ctxSize }
    if ($cfg.daily.modelPath) { $dailyModelPath = ([string]$cfg.daily.modelPath).Trim() }
  } elseif ($cfg.dailyDevice -eq "gpu" -or $cfg.dailyDevice -eq "cpu") {
    $dailyDevice = $cfg.dailyDevice
  }

  if ($cfg.talk -is [string]) {
    if ($cfg.talk -eq "gpu" -or $cfg.talk -eq "cpu") { $talkDevice = $cfg.talk }
  } elseif ($cfg.talk) {
    if ($cfg.talk.device -eq "gpu" -or $cfg.talk.device -eq "cpu") { $talkDevice = $cfg.talk.device }
    if ($cfg.talk.kvOnCpu -eq $true) { $talkKvOnCpu = $true }
    if ($cfg.talk.ctxSize -and [int]$cfg.talk.ctxSize -ge 2048) { $talkCtxSize = [int]$cfg.talk.ctxSize }
    if ($cfg.talk.modelPath) { $talkModelPath = ([string]$cfg.talk.modelPath).Trim() }
  } elseif ($cfg.talkDevice -eq "gpu" -or $cfg.talkDevice -eq "cpu") {
    $talkDevice = $cfg.talkDevice
  }
}
if ($env:PROJECTF_DAILY_DEVICE -eq "gpu" -or $env:PROJECTF_DAILY_DEVICE -eq "cpu") { $dailyDevice = $env:PROJECTF_DAILY_DEVICE }
if ($env:PROJECTF_TALK_DEVICE -eq "gpu" -or $env:PROJECTF_TALK_DEVICE -eq "cpu") { $talkDevice = $env:PROJECTF_TALK_DEVICE }
if ($env:PROJECTF_DAILY_MODEL_PATH) { $dailyModelPath = $env:PROJECTF_DAILY_MODEL_PATH.Trim() }
if ($env:PROJECTF_TALK_MODEL_PATH) { $talkModelPath = $env:PROJECTF_TALK_MODEL_PATH.Trim() }

$needRouter = (-not $dailyModelPath) -or ((-not $DailyOnly) -and (-not $talkModelPath))
$modelFolder = ""
$isHub = $false
if ($needRouter) {
  $modelFolder = if ($env:PROJECTF_MODEL_DIRECTORY) { $env:PROJECTF_MODEL_DIRECTORY }
    elseif ($cfgModelDir) { $cfgModelDir }
    elseif (Test-Path -LiteralPath $configFile) { (Get-Content -LiteralPath $configFile -Raw -Encoding UTF8 | ConvertFrom-Json).directory }
    else { $defaultFolder }
  if (-not (Test-Path -LiteralPath $modelFolder)) {
    throw "GGUF 모델 경로가 설정되지 않았습니다. config\llm-config.json의 daily.modelPath 및 talk.modelPath에 로컬 .gguf 파일 전체 경로를 입력해 주세요."
  }
  $modelFolder = (Get-Item -LiteralPath $modelFolder -ErrorAction Stop).FullName
  $isHub = $modelFolder -eq $defaultFolder -or
    (Get-ChildItem -LiteralPath $modelFolder -Directory -Filter "models--*" | Select-Object -First 1)
}

$LlamaExe = Join-Path $env:LOCALAPPDATA "Microsoft\WinGet\Packages\ggml.llamacpp_Microsoft.Winget.Source_8wekyb3d8bbwe\llama-server.exe"
if (-not (Test-Path $LlamaExe)) {
  $found = Get-Command llama-server -ErrorAction SilentlyContinue
  if ($found) { $LlamaExe = $found.Source }
}

function Test-HttpOk([string]$Url) {
  try {
    $res = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 2
    return $res.StatusCode -eq 200
  } catch {
    return $false
  }
}

function Stop-ListeningPort([int]$Port) {
  $conns = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
  foreach ($c in $conns) {
    if ($c.OwningProcess -gt 0) {
      Write-Host "[ProjectF] Stopping existing process on port $Port (PID $($c.OwningProcess))..." -ForegroundColor Yellow
      Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue
    }
  }
}

function Start-LlamaServer([string]$Label, [int]$Port, [string]$Device, [int]$CtxSize, [string]$ModelPath, [bool]$KvOnCpu) {
  $url = "http://127.0.0.1:$Port/v1/models"
  $kvLabel = if ($Device -eq "cpu" -or $KvOnCpu) { "cpu(q4_0)" } else { "gpu(q4_0)" }
  $alreadyUp = Test-HttpOk $url
  if ($alreadyUp) {
    $owner = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    $worker = if ($owner) { Get-CimInstance Win32_Process -Filter "ProcessId=$($owner.OwningProcess)" } else { $null }
    $managed = $worker -and $worker.ExecutablePath -eq $LlamaExe -and ($worker.CommandLine -match '--cpu-mask\s+0xFFFF')
    $wantCpu = $Device -eq "cpu"
    $isCpuNow = $worker -and ($worker.CommandLine -match '--device\s+none' -or $worker.CommandLine -match '-ngl\s+0\b')
    $deviceMismatch = $managed -and ($wantCpu -ne $isCpuNow)
    $wantKvOff = ($Device -eq "gpu") -and $KvOnCpu
    $isKvOffNow = $worker -and ($worker.CommandLine -match '--no-kv-offload|-nkvo\b')
    $kvMismatch = $managed -and ($wantKvOff -ne $isKvOffNow)
    $ctxMismatch = $managed -and ($worker.CommandLine -notmatch "--ctx-size\s+$CtxSize\b")
    $wantDirect = [bool]$ModelPath
    $isDirectNow = $worker -and ($worker.CommandLine -match '\s-m\s')
    $modeMismatch = $managed -and ($wantDirect -ne $isDirectNow)
    if ($managed -and ($ReloadModels -or $deviceMismatch -or $kvMismatch -or $ctxMismatch -or $modeMismatch)) {
      if (Test-HttpOk "http://127.0.0.1:4173/api/state") {
        $state = Invoke-RestMethod "http://127.0.0.1:4173/api/state" -TimeoutSec 5
        if ($Label -eq "Daily" -and ($state.lifeBusy -or $state.life.planUpdating)) { throw "Daily is busy. Retry after generation finishes." }
        if ($Label -eq "Talk" -and $state.chatBusy) { throw "Talk is busy. Retry after reply finishes." }
      }
      Write-Host "[$Label llama-server] Reloading on port $Port ($Device, kv=$kvLabel, ctx=$CtxSize)..." -ForegroundColor Yellow
      $oldWorker = Get-Process -Id $worker.ProcessId -ErrorAction SilentlyContinue
      if ($oldWorker) {
        $oldWorker.Kill()
        if (-not $oldWorker.WaitForExit(10000)) { throw "$Label llama-server did not exit." }
      }
      $alreadyUp = $false
    } elseif ($ReloadModels -and -not $managed) {
      throw "Port $Port belongs to another server."
    }
  }

  if ($alreadyUp) {
    Write-Host "[$Label llama-server] Already running on http://127.0.0.1:$Port ($Device, kv=$kvLabel, ctx=$CtxSize)" -ForegroundColor Green
    return
  }

  if (-not (Test-Path $LlamaExe)) {
    throw "llama-server.exe not found: $LlamaExe"
  }

  $llamaArgs = @(
    "--host", "127.0.0.1",
    "--port", "$Port",
    "--ctx-size", "$CtxSize",
    "-fa", "on",
    "-ctk", "q4_0",
    "-ctv", "q4_0",
    "--parallel", "1",
    "--reasoning", "on",
    "--reasoning-budget", "2048",
    "--temp", "0.7",
    "--min-p", "0.05",
    "--repeat-penalty", "1.1"
  )

  if ($ModelPath) {
    $resolvedModel = (Get-Item -LiteralPath $ModelPath -ErrorAction Stop).FullName
    Write-Host "[$Label llama-server] Starting single GGUF on http://127.0.0.1:$Port (device=$Device, kv=$kvLabel, ctx=$CtxSize, file=$resolvedModel)..." -ForegroundColor Cyan
    $llamaArgs = @("-m", ('"' + $resolvedModel + '"')) + $llamaArgs
  } else {
    Write-Host "[$Label llama-server] Starting offline GGUF router on http://127.0.0.1:$Port (device=$Device, kv=$kvLabel, ctx=$CtxSize)..." -ForegroundColor Cyan
    $llamaArgs = @("--offline", "--models-max", "1") + $llamaArgs
    if ($isHub) {
      $env:HF_HUB_CACHE = $modelFolder
    } else {
      $llamaArgs += @("--models-dir", ('"' + $modelFolder + '"'))
      $env:HF_HUB_CACHE = Join-Path $ProjectRoot "dist\empty-hub"
    }
  }

  if ($Device -eq "gpu") {
    $llamaArgs += @(
      "-ngl", "all",
      "--threads", "8",
      "--cpu-mask", "0xFFFF",
      "--prio", "1"
    )
    if ($KvOnCpu) {
      $llamaArgs += "--no-kv-offload"
    }
  } else {
    $llamaArgs += @(
      "--device", "none",
      "-ngl", "0",
      "--threads", "8",
      "--threads-batch", "12",
      "--cpu-mask", "0xFFFF",
      "--prio", "1"
    )
  }

  Start-Process -FilePath $LlamaExe -ArgumentList $llamaArgs -WorkingDirectory $ProjectRoot -WindowStyle Hidden

  Write-Host -NoNewline "[$Label llama-server] Waiting for server"
  $ready = $false
  for ($i = 0; $i -lt 90; $i++) {
    Start-Sleep -Seconds 1
    if (Test-HttpOk $url) {
      $ready = $true
      break
    }
    Write-Host -NoNewline "."
  }
  Write-Host ""
  if (-not $ready) {
    throw "$Label llama-server did not become ready within 90 seconds (port $Port)."
  }
  Write-Host "[$Label llama-server] Ready on http://127.0.0.1:$Port ($Device, kv=$kvLabel, ctx=$CtxSize)!" -ForegroundColor Green
}

# 1. Start Daily (48701) and Talk (48702) llama-server instances
Start-LlamaServer -Label "Daily" -Port $DailyPort -Device $dailyDevice -CtxSize $dailyCtxSize -ModelPath $dailyModelPath -KvOnCpu $dailyKvOnCpu
if (-not $DailyOnly) {
  Start-LlamaServer -Label "Talk" -Port $TalkPort -Device $talkDevice -CtxSize $talkCtxSize -ModelPath $talkModelPath -KvOnCpu $talkKvOnCpu
}

if ($ModelsOnly -or $DailyOnly) { return }

# 2. Clear any stale ProjectF server on 4173, install dependencies if first run, and build
Stop-ListeningPort -Port 4173
if (-not (Test-Path -LiteralPath (Join-Path $ProjectRoot "node_modules"))) {
  Write-Host "[ProjectF] First run detected: installing npm dependencies..." -ForegroundColor Cyan
  & npm install
  if ($LASTEXITCODE -ne 0) {
    throw "npm install failed."
  }
}
Write-Host "[ProjectF] Building TypeScript..." -ForegroundColor Cyan
& npm run build
if ($LASTEXITCODE -ne 0) {
  throw "npm run build failed."
}

# 3. Start ProjectF server on 4173
Write-Host "[ProjectF] Starting Haru server on http://127.0.0.1:4173 (Daily:$DailyPort[$dailyDevice/$dailyCtxSize] | Talk:$TalkPort[$talkDevice/$talkCtxSize])..." -ForegroundColor Cyan
$env:DAILY_LLM_BASE_URL = "http://127.0.0.1:$DailyPort/v1"
$env:LLM_BASE_URL = "http://127.0.0.1:$TalkPort/v1"
Start-Process -FilePath "node" -ArgumentList "dist/server/server.js" -WorkingDirectory $ProjectRoot

$appReady = $false
for ($i = 0; $i -lt 20; $i++) {
  Start-Sleep -Milliseconds 500
  if (Test-HttpOk "http://127.0.0.1:4173/api/state") {
    $appReady = $true
    break
  }
}

if ($appReady) {
  Write-Host "[ProjectF] Haru is ready! Opening http://127.0.0.1:4173" -ForegroundColor Green
  Start-Process "http://127.0.0.1:4173"
} else {
  Write-Host "[ProjectF] Server started, but /api/state did not respond yet." -ForegroundColor Yellow
}
