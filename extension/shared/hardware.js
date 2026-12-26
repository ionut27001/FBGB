// Hardware auto-detection.
//
// The laptop can be docked (RTX 3080, 10 GB) or undocked (RTX 3050 Ti, 4 GB).
// A small host-side watcher (scripts/gpu-watch.ps1) exposes the current GPU
// profile on http://127.0.0.1:17422/gpu. The extension polls it and adapts model,
// vision, batch size and parallelism automatically.
//
// If the watcher is not running (endpoint unreachable) we fall back to the user's
// manual settings (same behaviour as before).

export const HARDWARE_ENDPOINT = 'http://127.0.0.1:17422/gpu';

export const HARDWARE_PROFILES = {
  // Dock: RTX 3080 10 GB — gemma3:4b with Vision, 4 parallel requests, batch 4.
  dock: {
    key: 'dock',
    label: 'Dock — NVIDIA RTX 3080 (10 GB)',
    model: 'gemma3:4b',
    vision: true,
    imageSide: 896,
    concurrency: 4,
    batch: 4,
    ctx: 4096,
    prefetch: 1600
  },
  // Laptop only: RTX 3050 Ti 4 GB — Vision on a 4 GB card was measured to be
  // unusably slow (minutes), so keep the same accurate gemma3:4b but text-only,
  // with a smaller context, 1 request at a time and batches of 2.
  laptop: {
    key: 'laptop',
    label: 'Laptop — NVIDIA RTX 3050 Ti (4 GB)',
    model: 'gemma3:4b',
    vision: false,
    imageSide: 512,
    concurrency: 1,
    batch: 2,
    ctx: 2048,
    prefetch: 1200
  },
  // No NVIDIA GPU at all — CPU only, one request at a time.
  cpu: {
    key: 'cpu',
    label: 'Fără GPU — CPU',
    model: 'qwen2.5:3b',
    vision: false,
    imageSide: 512,
    concurrency: 1,
    batch: 1,
    ctx: 2048,
    prefetch: 1000
  }
};

export function normalizeHardware(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const key = String(raw.profile || raw.key || '').toLowerCase();
  const base = HARDWARE_PROFILES[key];
  if (!base) return null;
  const gpus = Array.isArray(raw.gpus)
    ? raw.gpus
        .filter((g) => g && typeof g === 'object')
        .map((g) => ({ name: String(g.name || ''), vramMB: Number(g.vramMB) || 0 }))
    : [];
  return {
    ...base,
    profile: key,
    vramMB: Number.isFinite(Number(raw.vramMB)) ? Number(raw.vramMB) : 0,
    gpus,
    updatedAt: raw.updatedAt ? String(raw.updatedAt) : ''
  };
}

// Manual fallback: exactly the user's settings (used when autoHardware is off or
// when the host watcher is not reachable).
export function manualRuntime(settings = {}) {
  return {
    key: 'manual',
    profile: 'manual',
    label: 'Manual',
    model: settings.model || 'gemma3:4b',
    vision: Boolean(settings.visionEnabled),
    imageSide: 896,
    concurrency: 4,
    batch: 4,
    ctx: 4096,
    prefetch: 1600
  };
}

export function runtimeFromHardware(hw, settings = {}) {
  if (settings.autoHardware === false) return manualRuntime(settings);
  const norm = normalizeHardware(hw);
  if (!norm) return manualRuntime(settings);
  return norm;
}

export async function fetchHardwareProfile(timeoutMs = 1500) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(HARDWARE_ENDPOINT, { cache: 'no-store', signal: controller.signal });
      if (!res.ok) return null;
      const data = await res.json();
      return normalizeHardware(data);
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return null;
  }
}
