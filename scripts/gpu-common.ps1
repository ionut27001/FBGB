# Shared GPU-profile detection for FBGB.
#
# The laptop can be docked (RTX 3080, 10 GB) or undocked (RTX 3050 Ti, 4 GB).
# Profile rules:
#   dock   = a GPU with >= 8 GB present      -> gemma3:4b + Vision, 4 parallel
#   laptop = only small NVIDIA GPU(s) (4 GB) -> qwen2.5:3b text-only, 2 parallel
#   cpu    = no NVIDIA GPU                   -> qwen2.5:3b, 1 request
# FBGB_FAKE_PROFILE=dock|laptop|cpu overrides detection (testing only).

function Get-FbgbGpuList {
  $gpus = @()
  try {
    $lines = & nvidia-smi --query-gpu=name,memory.total --format=csv,noheader,nounits 2>$null
    foreach ($line in $lines) {
      if (-not $line) { continue }
      $m = [regex]::Match($line, '^\s*(.*?),\s*(\d+)\s*$')
      if ($m.Success) {
        $gpus += [pscustomobject]@{
          name = $m.Groups[1].Value.Trim()
          vramMB = [int]$m.Groups[2].Value
        }
      }
    }
  } catch { }
  return ,$gpus
}

function Get-FbgbGpuProfile {
  $gpus = Get-FbgbGpuList
  $maxVram = 0
  foreach ($g in $gpus) { if ($g.vramMB -gt $maxVram) { $maxVram = $g.vramMB } }

  $forced = $env:FBGB_FAKE_PROFILE
  if ($forced -in @('dock', 'laptop', 'cpu')) {
    $profile = $forced
  } elseif ($maxVram -ge 8000) {
    $profile = 'dock'
  } elseif ($maxVram -ge 3000) {
    $profile = 'laptop'
  } else {
    $profile = 'cpu'
  }

  switch ($profile) {
    'dock' {
      $label = 'Dock - NVIDIA RTX 3080 (10 GB)'
      $numParallel = 4; $model = 'gemma3:4b'; $vision = $true; $imageSide = 896; $batch = 4; $ctx = 4096
    }
    'laptop' {
      $label = 'Laptop - NVIDIA RTX 3050 Ti (4 GB)'
      # Same accurate gemma3:4b, but text-only (Vision on 4 GB is far too slow),
      # 1 request at a time, smaller context so it fits the 4 GB card.
      $numParallel = 1; $model = 'gemma3:4b'; $vision = $false; $imageSide = 512; $batch = 2; $ctx = 2048
    }
    default {
      $label = 'Fara GPU - CPU'
      $numParallel = 1; $model = 'qwen2.5:3b'; $vision = $false; $imageSide = 512; $batch = 1; $ctx = 2048
    }
  }

  return [pscustomobject]@{
    profile = $profile
    label = $label
    gpus = @($gpus)
    vramMB = $maxVram
    numParallel = $numParallel
    model = $model
    vision = $vision
    imageSide = $imageSide
    batch = $batch
    ctx = $ctx
    updatedAt = (Get-Date).ToString('o')
  }
}

function Get-FbgbRepoRoot {
  return (Split-Path -Parent $PSScriptRoot)
}
