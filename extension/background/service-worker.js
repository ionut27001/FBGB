import { LIMITS, MESSAGE_TYPES, modelSupportsVision } from '../shared/constants.js';
import {
  addBlockedAuthor,
  addFilteredPost,
  addWhitelistedAuthor,
  appendErrorLog,
  clearAnalysisCache,
  clearErrorLog,
  clearFilteredPosts,
  getCachedAnalysis,
  getFilteredPosts,
  getSettings,
  getStats,
  recordAnalysisStat,
  removeBlockedAuthor,
  removeWhitelistedAuthor,
  resetStats,
  saveSettings,
  setCachedAnalysis
} from '../shared/storage.js';
import { checkFastPath, evaluateVerdict } from '../shared/prompt.js';
import { classifyWithLLM, testConnectionAndListModels } from '../shared/llm-client.js';
import { fetchHardwareProfile, runtimeFromHardware } from '../shared/hardware.js';

const sleepMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const SENSITIVE_LOG_KEY_RE = /api[-_]?key|authorization|access[-_]?token|refresh[-_]?token|auth[-_]?token|bearer|secret/i;

function sanitizeForLog(value, depth = 0) {
  if (depth > 8 || value == null) return value;
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForLog(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_LOG_KEY_RE.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeForLog(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

async function logExtensionError(entry) {
  const safe = sanitizeForLog(entry && typeof entry === 'object' ? entry : { error: String(entry) });
  const record = {
    ts: new Date().toISOString(),
    level: safe.level || 'error',
    ...safe
  };

  if (record.level !== 'info') {
    try {
      await appendErrorLog(record);
    } catch {
      // Ignore storage errors while logging
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  try {
    await fetch(LIMITS.ERROR_LOG_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(record),
      signal: controller.signal
    });
  } catch {
    // Local error log server is optional
  } finally {
    clearTimeout(timer);
  }
}

self.addEventListener('unhandledrejection', (event) => {
  const err = event?.reason;
  logExtensionError({
    source: 'unhandledrejection',
    error: err?.message || String(err || 'Unhandled rejection'),
    errorCode: err?.code || 'UNHANDLED_REJECTION',
    debug: err?.debug || null,
    stack: String(err?.stack || '').slice(0, 800)
  });
});

self.addEventListener('error', (event) => {
  const err = event?.error;
  logExtensionError({
    source: 'worker-error',
    error: err?.message || event?.message || 'Service worker error',
    errorCode: err?.code || 'WORKER_ERROR',
    debug: err?.debug || null,
    stack: String(err?.stack || '').slice(0, 800)
  });
});

let lastConnectionState = {
  checkedAt: 0,
  ok: null,
  models: [],
  error: null,
  errorCode: null
};

function getConcurrency(provider, endpoint, runtimeConcurrency) {
  // Hardware profile (dock vs laptop vs CPU) decides how many local requests run
  // at the same time; Ollama's OLLAMA_NUM_PARALLEL is set to the same number.
  if (Number.isFinite(Number(runtimeConcurrency)) && Number(runtimeConcurrency) > 0) {
    return Number(runtimeConcurrency);
  }
  if (provider === 'deepseek') return 6;
  if (provider === 'openai') {
    const ep = String(endpoint || '').toLowerCase();
    const isLocal = ep.includes('localhost') || ep.includes('127.0.0.1');
    return isLocal ? 3 : 6;
  }
  return 4;
}

class AnalysisQueue {
  constructor(maxSize = LIMITS.QUEUE_MAX_SIZE) {
    this.maxSize = maxSize;
    this.highQueue = [];
    this.normalQueue = [];
    this.inFlight = new Map();
    this.activeCount = 0;
  }

  get size() {
    return this.highQueue.length + this.normalQueue.length + this.activeCount;
  }

  enqueue(key, priority, taskFn, concurrency = 1) {
    if (key && this.inFlight.has(key)) {
      return this.inFlight.get(key);
    }

    let resolveFn;
    let rejectFn;
    const promise = new Promise((resolve, reject) => {
      resolveFn = resolve;
      rejectFn = reject;
    });

    if (key) {
      this.inFlight.set(key, promise);
      promise.finally(() => {
        this.inFlight.delete(key);
      });
    }

    const item = { key, taskFn, resolve: resolveFn, reject: rejectFn };
    if (priority === 'high') {
      this.highQueue.push(item);
    } else {
      this.normalQueue.push(item);
    }

    while (this.highQueue.length + this.normalQueue.length > this.maxSize) {
      const dropped = this.normalQueue.length > 0
        ? this.normalQueue.shift()
        : this.highQueue.shift();
      if (dropped) {
        dropped.resolve({
          skipped: true,
          reason: 'Coadă plină (scroll rapid).'
        });
      }
    }

    this.#drain(Math.max(1, concurrency));
    return promise;
  }

  #drain(concurrency) {
    while (
      this.activeCount < concurrency &&
      (this.highQueue.length > 0 || this.normalQueue.length > 0)
    ) {
      const next = this.highQueue.length > 0
        ? this.highQueue.shift()
        : this.normalQueue.shift();
      this.activeCount += 1;
      Promise.resolve()
        .then(() => next.taskFn())
        .then(
          (res) => next.resolve(res),
          (err) => next.reject(err)
        )
        .finally(() => {
          this.activeCount -= 1;
          this.#drain(concurrency);
        });
    }
  }
}

const analysisQueue = new AnalysisQueue();

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function fetchAndResizeImageBase64(url, maxSideOverride) {
  if (!url || typeof createImageBitmap !== 'function' || typeof OffscreenCanvas !== 'function') {
    return null;
  }

  const maxSide = Number(maxSideOverride) > 0 ? Number(maxSideOverride) : LIMITS.IMAGE_MAX_SIDE;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LIMITS.IMAGE_FETCH_TIMEOUT_MS);

  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob.type.startsWith('image/')) return null;

    const bitmap = await createImageBitmap(blob);
    try {
      const maxDim = Math.max(bitmap.width, bitmap.height);
      const scale = maxDim > maxSide ? maxSide / maxDim : 1;
      const targetW = Math.max(1, Math.round(bitmap.width * scale));
      const targetH = Math.max(1, Math.round(bitmap.height * scale));

      const canvas = new OffscreenCanvas(targetW, targetH);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bitmap, 0, 0, targetW, targetH);

      const resizedBlob = await canvas.convertToBlob({
        type: 'image/jpeg',
        quality: 0.78
      });
      const buf = await resizedBlob.arrayBuffer();
      return arrayBufferToBase64(buf);
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function updateExtensionBadge(statsOverride) {
  try {
    const settings = await getSettings();
    if (!settings.enabled) {
      await chrome.action.setBadgeText({ text: 'OFF' });
      await chrome.action.setBadgeBackgroundColor({ color: '#64748b' });
      return;
    }
    const stats = statsOverride || (await getStats());
    const count = stats.todayFiltered || 0;
    await chrome.action.setBadgeText({ text: count > 0 ? String(count) : '' });
    await chrome.action.setBadgeBackgroundColor({ color: '#6366f1' });
  } catch {
    // Ignore badge errors on restricted environments
  }
}

async function broadcastSettingsUpdated(settings) {
  try {
    const tabs = await chrome.tabs.query({
      url: ['https://*.facebook.com/*']
    });
    for (const tab of tabs) {
      if (tab.id != null) {
        chrome.tabs.sendMessage(tab.id, {
          type: MESSAGE_TYPES.SETTINGS_UPDATED,
          settings
        }).catch(() => {});
      }
    }
  } catch {
    // Ignore tab query errors
  }
}

// ---- Hardware auto-adaptation (dock RTX 3080 vs laptop RTX 3050 Ti / CPU) ----
let hardwareRuntime = null;
let hardwareFetchedAt = 0;
let hardwareLastKey = '';

async function broadcastHardware(hardware) {
  try {
    const tabs = await chrome.tabs.query({ url: ['https://*.facebook.com/*'] });
    for (const tab of tabs) {
      if (tab.id != null) {
        chrome.tabs.sendMessage(tab.id, {
          type: MESSAGE_TYPES.HARDWARE_UPDATED,
          hardware
        }).catch(() => {});
      }
    }
  } catch {
    // ignore
  }
}

// Poll the host GPU-profile endpoint (scripts/gpu-watch.ps1) and derive the
// runtime profile: model, vision, image size, concurrency, batch size.
async function refreshHardware(force = false) {
  if (!force && hardwareRuntime && Date.now() - hardwareFetchedAt < 6000) {
    return hardwareRuntime;
  }
  const settings = await getSettings();
  const hw = settings.autoHardware === false ? null : await fetchHardwareProfile();
  const runtime = runtimeFromHardware(hw, settings);
  const key = `${runtime.key}|${runtime.model}|${runtime.vision ? 1 : 0}|${runtime.concurrency}|${runtime.batch}`;
  const changed = key !== hardwareLastKey;
  hardwareRuntime = runtime;
  hardwareFetchedAt = Date.now();
  if (changed) {
    hardwareLastKey = key;
    logExtensionError({
      level: 'info',
      source: 'service-worker',
      event: 'hardware_profile',
      profile: runtime.key,
      model: runtime.model,
      vision: Boolean(runtime.vision),
      concurrency: runtime.concurrency,
      batch: runtime.batch,
      vramMB: runtime.vramMB || 0,
      gpus: (runtime.gpus || []).map((g) => `${g.name} ${g.vramMB}MB`).join('; ')
    });
    await broadcastHardware(runtime);
  }
  return runtime;
}

function effectiveSettingsFor(baseSettings, runtime) {
  if (!runtime || runtime.key === 'manual') return baseSettings;
  return {
    ...baseSettings,
    model: runtime.model,
    visionEnabled: Boolean(runtime.vision),
    numCtx: runtime.ctx,
    imageMaxSide: runtime.imageSide
  };
}

async function injectIntoFacebookTabs(targetTabId = null) {
  try {
    const tabIds = [];
    if (targetTabId != null) {
      tabIds.push(targetTabId);
    } else {
      const tabs = await chrome.tabs.query({ url: ['https://*.facebook.com/*'] });
      for (const tab of tabs) {
        if (tab.id != null) tabIds.push(tab.id);
      }
    }

    for (const tabId of tabIds) {
      try {
        await chrome.scripting.insertCSS({
          target: { tabId },
          files: ['content/content.css']
        });
        await chrome.scripting.executeScript({
          target: { tabId },
          files: ['content/adapters/facebook.js', 'content/content.js']
        });
      } catch {
        // Tab may be discarded or restricted
      }
    }
  } catch {
    // Ignore scripting errors
  }
}

async function persistFilteredResult(post, verdict, meta) {
  await addFilteredPost({
    hash: post.hash,
    platform: post.platform || 'facebook',
    groupName: post.groupName || '',
    author: post.author || post.groupName || 'Autor necunoscut',
    authorUrl: post.authorUrl || '',
    text: (post.text || '').slice(0, 800),
    linkPreview: post.linkPreview || '',
    permalink: post.permalink || '',
    isSponsored: Boolean(post.isSponsored),
    scores: verdict.scores,
    matchedCategories: verdict.matchedCategories,
    reason: verdict.reason,
    source: meta.source,
    model: meta.model || '',
    latencyMs: meta.latencyMs ?? 0,
    filteredAt: Date.now()
  });

  const stats = await recordAnalysisStat({
    filtered: true,
    matchedCategories: verdict.matchedCategories
  });
  await updateExtensionBadge(stats);
}

async function handleAnalyzePost(payload) {
  const post = payload?.post;
  const priority = payload?.priority === 'high' ? 'high' : 'normal';
  const bypassCache = Boolean(payload?.bypassCache);
  if (!post || !post.hash) {
    return { ok: false, error: 'Postare invalidă.' };
  }

  const baseSettings = await getSettings();
  if (!baseSettings.enabled) {
    return {
      ok: true,
      shouldFilter: false,
      source: 'disabled',
      matchedCategories: [],
      scores: {
        hate: 0,
        negativity: 0,
        politics: 0,
        ai_slop: 0,
        sales: 0,
        recommended: 0,
        scams_pseudoscience: 0,
        clickbait_manipulation: 0
      },
      reason: 'Extensia este dezactivată.'
    };
  }

  // Hardware profile: dock RTX 3080 -> gemma3:4b + Vision + 4 parallel;
  // laptop RTX 3050 Ti -> qwen2.5:3b text-only + 2 parallel; no watcher -> manual.
  const runtime = await refreshHardware();
  const settings = effectiveSettingsFor(baseSettings, runtime);

  // 1. Fast path (whitelist, blocked keywords, sponsored)
  const fast = checkFastPath(post, settings);
  if (fast.handled) {
    if (fast.shouldFilter) {
      await persistFilteredResult(post, fast, {
        source: fast.source,
        model: 'fast-path',
        latencyMs: 0
      });
    }
    return { ok: true, ...fast };
  }

  // 2. Cache check (skipped when user explicitly clicks Re-analizează)
  const effectiveVision =
    settings.provider !== 'deepseek' &&
    Boolean(settings.visionEnabled) &&
    modelSupportsVision(settings.model);
  const cached = bypassCache ? null : await getCachedAnalysis(post.hash);
  if (
    cached &&
    cached.model === settings.model &&
    Boolean(cached.visionEnabled) === effectiveVision
  ) {
    const verdict = evaluateVerdict(cached.scores, settings, cached.reason);
    if (verdict.shouldFilter) {
      await persistFilteredResult(post, verdict, {
        source: 'cache',
        model: cached.model,
        latencyMs: 0
      });
    }
    return {
      ok: true,
      source: 'cache',
      model: cached.model,
      latencyMs: 0,
      ...verdict
    };
  }

  // 3. Queue execution (profile decides local parallelism: 4 / 2 / 1)
  const concurrency = getConcurrency(settings.provider, settings.endpoint, runtime.concurrency);
  const result = await analysisQueue.enqueue(post.hash, priority, async () => {
    const liveSettings = await getSettings();
    if (!liveSettings.enabled) {
      return {
        ok: true,
        shouldFilter: false,
        source: 'disabled',
        matchedCategories: [],
        scores: {
          hate: 0,
          negativity: 0,
          politics: 0,
          ai_slop: 0,
          sales: 0,
          recommended: 0,
          scams_pseudoscience: 0,
          clickbait_manipulation: 0
        },
        reason: 'Extensia este dezactivată.'
      };
    }

    let currentRuntime = await refreshHardware(true);
    let useSettings = effectiveSettingsFor(liveSettings, currentRuntime);

    const runLLM = async (eff) => {
      let imageBase64List = [];
      if (
        eff.provider !== 'deepseek' &&
        eff.visionEnabled &&
        modelSupportsVision(eff.model) &&
        Array.isArray(post.imageUrls) &&
        post.imageUrls.length > 0
      ) {
        const b64 = await fetchAndResizeImageBase64(post.imageUrls[0], eff.imageMaxSide);
        if (b64) imageBase64List = [b64];
      }
      return await classifyWithLLM({ post, settings: eff, imageBase64List });
    };

    let llmRes;
    // The dock can be plugged/unplugged at any moment: the watcher restarts
    // Ollama and the extension switches profile. Retry a few times with growing
    // delays so an in-flight batch survives the ~5-15s restart + model warmup.
    const retryDelays = currentRuntime && currentRuntime.key !== 'manual' ? [2000, 5000, 8000] : [];
    for (let attempt = 0; ; attempt += 1) {
      try {
        llmRes = await runLLM(useSettings);
        break;
      } catch (err) {
        const waitMs = retryDelays[attempt];
        if (waitMs == null) throw err;
        await sleepMs(waitMs);
        currentRuntime = await refreshHardware(true);
        const retryBase = await getSettings();
        if (!retryBase.enabled) throw err;
        useSettings = effectiveSettingsFor(retryBase, currentRuntime);
      }
    }

    lastConnectionState = {
      ...lastConnectionState,
      checkedAt: Date.now(),
      ok: true,
      error: null,
      errorCode: null
    };

    const cachedVision =
      useSettings.provider !== 'deepseek' &&
      Boolean(useSettings.visionEnabled) &&
      modelSupportsVision(useSettings.model);
    await setCachedAnalysis(post.hash, {
      scores: llmRes.scores,
      reason: llmRes.reason,
      model: useSettings.model,
      visionEnabled: cachedVision
    });

    const verdict = evaluateVerdict(llmRes.scores, useSettings, llmRes.reason);
    if (verdict.shouldFilter) {
      await persistFilteredResult(post, verdict, {
        source: 'llm',
        model: useSettings.model,
        latencyMs: llmRes.latencyMs
      });
    } else {
      await recordAnalysisStat({ filtered: false });
    }

    return {
      ok: true,
      source: 'llm',
      latencyMs: llmRes.latencyMs,
      model: useSettings.model,
      profile: currentRuntime ? currentRuntime.key : undefined,
      ...verdict
    };
  }, concurrency);

  return result;
}

async function handleTestClassify(payload) {
  const post = payload?.post || {};
  const settings = await getSettings();

  const fast = checkFastPath(post, settings);
  if (fast.handled) {
    return {
      ok: true,
      latencyMs: 0,
      model: 'fast-path',
      ...fast
    };
  }

  const llmRes = await classifyWithLLM({ post, settings });
  lastConnectionState = {
    ...lastConnectionState,
    checkedAt: Date.now(),
    ok: true,
    error: null,
    errorCode: null
  };
  const verdict = evaluateVerdict(llmRes.scores, settings, llmRes.reason);
  return {
    ok: true,
    source: 'llm',
    latencyMs: llmRes.latencyMs,
    model: settings.model,
    ...verdict
  };
}

async function handleTestConnection(settingsOverride) {
  const settings = settingsOverride ? { ...(await getSettings()), ...settingsOverride } : await getSettings();
  const res = await testConnectionAndListModels(settings);
  lastConnectionState = {
    checkedAt: Date.now(),
    ...res
  };
  if (!res?.ok) {
    logExtensionError({
      source: 'test-connection',
      provider: settings.provider,
      model: settings.model,
      endpoint: settings.endpoint,
      error: res?.error || 'Connection test failed',
      errorCode: res?.errorCode || 'UNKNOWN'
    });
  }
  return res;
}

async function openOrFocusDashboard() {
  const dashboardUrl = chrome.runtime.getURL('dashboard/dashboard.html');
  const tabs = await chrome.tabs.query({ url: dashboardUrl });
  if (tabs.length > 0 && tabs[0].id != null) {
    await chrome.tabs.update(tabs[0].id, { active: true });
    if (tabs[0].windowId != null) {
      await chrome.windows.update(tabs[0].windowId, { focused: true });
    }
    return;
  }
  await chrome.tabs.create({ url: dashboardUrl });
}

chrome.runtime.onInstalled.addListener(async () => {
  const settings = await getSettings();
  await saveSettings(settings);
  await Promise.all([
    clearFilteredPosts(),
    resetStats(),
    clearAnalysisCache(),
    clearErrorLog()
  ]);
  logExtensionError({
    level: 'info',
    source: 'service-worker',
    event: 'extension_reloaded',
    version: chrome.runtime.getManifest().version
  });
  await updateExtensionBadge();
  await injectIntoFacebookTabs();
  await refreshHardware(true);
});

chrome.runtime.onStartup.addListener(async () => {
  await updateExtensionBadge();
  await refreshHardware(true);
});

// Keep the hardware profile fresh while the service worker is alive; heartbeat
// only (the watcher restarts Ollama when the dock is plugged/unplugged).
setInterval(() => {
  refreshHardware(true).catch(() => {});
}, 10000);

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const type = message?.type;

  (async () => {
    switch (type) {
      case MESSAGE_TYPES.ANALYZE_POST:
        return await handleAnalyzePost(message);

      case MESSAGE_TYPES.TEST_CLASSIFY:
        return await handleTestClassify(message);

      case MESSAGE_TYPES.TEST_CONNECTION:
        return await handleTestConnection(message.settings);

      case MESSAGE_TYPES.GET_STATE: {
        const [settings, stats, filteredPosts] = await Promise.all([
          getSettings(),
          getStats(),
          getFilteredPosts()
        ]);
        const hardware = await refreshHardware();
        return {
          ok: true,
          settings,
          stats,
          filteredCount: filteredPosts.length,
          queueSize: analysisQueue.size,
          connection: lastConnectionState,
          hardware
        };
      }

      case MESSAGE_TYPES.UPDATE_SETTINGS: {
        const nextSettings = await saveSettings(message.settings || {});
        await updateExtensionBadge();
        await broadcastSettingsUpdated(nextSettings);
        await refreshHardware(true);
        return { ok: true, settings: nextSettings };
      }

      case MESSAGE_TYPES.WHITELIST_AUTHOR: {
        const nextSettings = await addWhitelistedAuthor(message.author);
        await broadcastSettingsUpdated(nextSettings);
        return { ok: true, settings: nextSettings };
      }

      case MESSAGE_TYPES.UNWHITELIST_AUTHOR: {
        const nextSettings = await removeWhitelistedAuthor(message.author);
        await broadcastSettingsUpdated(nextSettings);
        return { ok: true, settings: nextSettings };
      }

      case MESSAGE_TYPES.BLOCK_AUTHOR: {
        const nextSettings = await addBlockedAuthor(message.author);
        await broadcastSettingsUpdated(nextSettings);
        return { ok: true, settings: nextSettings };
      }

      case MESSAGE_TYPES.UNBLOCK_AUTHOR: {
        const nextSettings = await removeBlockedAuthor(message.author);
        await broadcastSettingsUpdated(nextSettings);
        return { ok: true, settings: nextSettings };
      }

      case MESSAGE_TYPES.CLEAR_CACHE:
        await clearAnalysisCache();
        return { ok: true };

      case MESSAGE_TYPES.REPORT_ERROR:
        logExtensionError(message.entry || {});
        return { ok: true };

      case MESSAGE_TYPES.OPEN_DASHBOARD:
        await openOrFocusDashboard();
        return { ok: true };

      case MESSAGE_TYPES.ENSURE_INJECTED: {
        const tabId = message.tabId ?? null;
        await injectIntoFacebookTabs(tabId);
        if (tabId != null) {
          try {
            const res = await chrome.tabs.sendMessage(tabId, {
              type: MESSAGE_TYPES.RESCAN_NOW
            });
            return res || { ok: true };
          } catch {
            return { ok: true };
          }
        }
        return { ok: true };
      }

      default:
        return { ok: false, error: `Mesaj necunoscut: ${type}` };
    }
  })()
    .then((res) => sendResponse(res))
    .catch((err) => {
      logExtensionError({
        source: 'service-worker',
        messageType: type,
        postAuthor: message?.post?.author || null,
        postTextSnippet: String(message?.post?.text || '').slice(0, 200),
        error: err?.message || String(err || 'Eroare internă service worker.'),
        errorCode: err?.code || 'UNKNOWN',
        debug: err?.debug || null,
        stack: String(err?.stack || '').slice(0, 800)
      });
      if (err?.code === 'OFFLINE' || err?.code === 'CORS_BLOCKED' || err?.code === 'MODEL_NOT_FOUND') {
        lastConnectionState = {
          ...lastConnectionState,
          checkedAt: Date.now(),
          ok: false,
          error: err.message,
          errorCode: err.code
        };
      }
      sendResponse({
        ok: false,
        error: err?.message || 'Eroare internă service worker.',
        errorCode: err?.code || 'UNKNOWN'
      });
    });

  return true; // keep message channel open for async response
});
