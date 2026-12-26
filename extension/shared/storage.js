import {
  CATEGORY_IDS,
  DEFAULT_SETTINGS,
  FILTER_ONLY_POLITICS_NEGATIVE,
  LIMITS,
  SETTINGS_VERSION,
  STORAGE_KEYS
} from './constants.js';

function getTodayKey() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function createEmptyStats() {
  const byCategory = {};
  for (const id of CATEGORY_IDS) {
    byCategory[id] = 0;
  }
  return {
    totalFiltered: 0,
    todayDate: getTodayKey(),
    todayFiltered: 0,
    totalAnalyzed: 0,
    byCategory
  };
}

export function mergeSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const merged = {
    ...DEFAULT_SETTINGS,
    ...src,
    settingsVersion: SETTINGS_VERSION,
    categories: {
      ...DEFAULT_SETTINGS.categories,
      ...(src.categories && typeof src.categories === 'object' ? src.categories : {})
    },
    blockedKeywords: Array.isArray(src.blockedKeywords) ? src.blockedKeywords : [],
    blockedAuthors: Array.isArray(src.blockedAuthors) ? src.blockedAuthors : [],
    whitelistedAuthors: Array.isArray(src.whitelistedAuthors) ? src.whitelistedAuthors : []
  };

  // One-time migration for installs saved before settings v2: the user asked the
  // extension to remove ONLY politics / negative sentiment / incitement posts.
  // Keeps their provider, model, API key, threshold, display mode and custom rules.
  if (Number(src.settingsVersion || 0) < SETTINGS_VERSION) {
    merged.categories = { ...FILTER_ONLY_POLITICS_NEGATIVE.categories };
    merged.fastBlockSponsored = FILTER_ONLY_POLITICS_NEGATIVE.fastBlockSponsored;
    merged.fastBlockLabeledAI = FILTER_ONLY_POLITICS_NEGATIVE.fastBlockLabeledAI;
    merged.fastBlockRecommended = FILTER_ONLY_POLITICS_NEGATIVE.fastBlockRecommended;
    merged.blockUnfollowedPosts = FILTER_ONLY_POLITICS_NEGATIVE.blockUnfollowedPosts;
    merged.fastBlockRoPolitics = FILTER_ONLY_POLITICS_NEGATIVE.fastBlockRoPolitics;
    merged.dedupePosts = FILTER_ONLY_POLITICS_NEGATIVE.dedupePosts;
    // Cover pending posts and reveal them as an analyzed batch (no FBGB labels).
    merged.blurWhileScanning = FILTER_ONLY_POLITICS_NEGATIVE.blurWhileScanning;
    merged.showScanningBadge = FILTER_ONLY_POLITICS_NEGATIVE.showScanningBadge;
    merged.showVerdictBadge = FILTER_ONLY_POLITICS_NEGATIVE.showVerdictBadge;
    // Text-only themes (politics / negativity / incitement): sending images to a
    // 4 GB local model makes each verdict take ~1 minute instead of ~10 seconds.
    merged.visionEnabled = FILTER_ONLY_POLITICS_NEGATIVE.visionEnabled;
    // Hide filtered posts in place instead of showing a banner (no reordering).
    merged.displayMode = FILTER_ONLY_POLITICS_NEGATIVE.displayMode;
  }

  return merged;
}

export async function getSettings() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
  return mergeSettings(data[STORAGE_KEYS.SETTINGS]);
}

export async function saveSettings(partialOrFull) {
  const current = await getSettings();
  const next = mergeSettings({
    ...current,
    ...partialOrFull,
    categories: {
      ...current.categories,
      ...(partialOrFull?.categories || {})
    }
  });
  await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: next });
  return next;
}

export async function getFilteredPosts() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.FILTERED_POSTS);
  return Array.isArray(data[STORAGE_KEYS.FILTERED_POSTS])
    ? data[STORAGE_KEYS.FILTERED_POSTS]
    : [];
}

export async function addFilteredPost(entry) {
  const posts = await getFilteredPosts();
  const filtered = posts.filter((item) => item.hash !== entry.hash);
  filtered.unshift(entry);
  if (filtered.length > LIMITS.MAX_FILTERED_POSTS) {
    filtered.length = LIMITS.MAX_FILTERED_POSTS;
  }
  await chrome.storage.local.set({ [STORAGE_KEYS.FILTERED_POSTS]: filtered });
  return filtered;
}

export async function removeFilteredPost(hash) {
  const posts = await getFilteredPosts();
  const filtered = posts.filter((item) => item.hash !== hash);
  await chrome.storage.local.set({ [STORAGE_KEYS.FILTERED_POSTS]: filtered });
  return filtered;
}

export async function clearFilteredPosts() {
  await chrome.storage.local.set({ [STORAGE_KEYS.FILTERED_POSTS]: [] });
  return [];
}

export async function getStats() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.STATS);
  const base = createEmptyStats();
  const stored = data[STORAGE_KEYS.STATS];
  if (!stored || typeof stored !== 'object') {
    return base;
  }
  const today = getTodayKey();
  const isSameDay = stored.todayDate === today;
  return {
    totalFiltered: Number(stored.totalFiltered) || 0,
    todayDate: today,
    todayFiltered: isSameDay ? (Number(stored.todayFiltered) || 0) : 0,
    totalAnalyzed: Number(stored.totalAnalyzed) || 0,
    byCategory: {
      ...base.byCategory,
      ...(stored.byCategory || {})
    }
  };
}

export async function recordAnalysisStat({ filtered, matchedCategories = [] }) {
  const stats = await getStats();
  stats.totalAnalyzed += 1;
  if (filtered) {
    stats.totalFiltered += 1;
    stats.todayFiltered += 1;
    for (const cat of matchedCategories) {
      const id = typeof cat === 'string' ? cat : cat.id;
      if (id in stats.byCategory) {
        stats.byCategory[id] += 1;
      }
    }
  }
  await chrome.storage.local.set({ [STORAGE_KEYS.STATS]: stats });
  return stats;
}

export async function resetStats() {
  const empty = createEmptyStats();
  await chrome.storage.local.set({ [STORAGE_KEYS.STATS]: empty });
  return empty;
}

export async function getCachedAnalysis(hash) {
  if (!hash) return null;
  const data = await chrome.storage.local.get(STORAGE_KEYS.ANALYSIS_CACHE);
  const cache = data[STORAGE_KEYS.ANALYSIS_CACHE];
  if (!cache || typeof cache !== 'object') return null;

  const entry = cache[hash];
  if (!entry) return null;

  if (Date.now() - entry.timestamp > LIMITS.CACHE_TTL_MS) {
    delete cache[hash];
    await chrome.storage.local.set({ [STORAGE_KEYS.ANALYSIS_CACHE]: cache });
    return null;
  }
  return entry;
}

export async function setCachedAnalysis(hash, entryData) {
  if (!hash) return;
  const data = await chrome.storage.local.get(STORAGE_KEYS.ANALYSIS_CACHE);
  const cache = (data[STORAGE_KEYS.ANALYSIS_CACHE] && typeof data[STORAGE_KEYS.ANALYSIS_CACHE] === 'object')
    ? { ...data[STORAGE_KEYS.ANALYSIS_CACHE] }
    : {};

  // Refresh key order for LRU behavior
  if (hash in cache) {
    delete cache[hash];
  }
  cache[hash] = {
    ...entryData,
    timestamp: Date.now()
  };

  const keys = Object.keys(cache);
  if (keys.length > LIMITS.MAX_CACHE_ENTRIES) {
    const excess = keys.length - LIMITS.MAX_CACHE_ENTRIES;
    for (let i = 0; i < excess; i++) {
      delete cache[keys[i]];
    }
  }

  await chrome.storage.local.set({ [STORAGE_KEYS.ANALYSIS_CACHE]: cache });
}

export async function clearAnalysisCache() {
  await chrome.storage.local.set({ [STORAGE_KEYS.ANALYSIS_CACHE]: {} });
}

export async function addWhitelistedAuthor(author) {
  const clean = String(author || '').trim();
  if (!clean) return getSettings();
  const settings = await getSettings();
  const lower = clean.toLowerCase();
  const exists = settings.whitelistedAuthors.some((a) => a.toLowerCase() === lower);
  if (!exists) {
    return saveSettings({
      whitelistedAuthors: [...settings.whitelistedAuthors, clean]
    });
  }
  return settings;
}

export async function removeWhitelistedAuthor(author) {
  const lower = String(author || '').trim().toLowerCase();
  const settings = await getSettings();
  return saveSettings({
    whitelistedAuthors: settings.whitelistedAuthors.filter((a) => a.toLowerCase() !== lower)
  });
}

export async function addBlockedAuthor(author) {
  const clean = String(author || '').trim();
  if (!clean) return getSettings();
  const settings = await getSettings();
  const lower = clean.toLowerCase();
  const exists = settings.blockedAuthors.some((a) => a.toLowerCase() === lower);
  if (!exists) {
    return saveSettings({
      blockedAuthors: [...settings.blockedAuthors, clean]
    });
  }
  return settings;
}

export async function removeBlockedAuthor(author) {
  const lower = String(author || '').trim().toLowerCase();
  const settings = await getSettings();
  return saveSettings({
    blockedAuthors: settings.blockedAuthors.filter((a) => a.toLowerCase() !== lower)
  });
}

export async function getErrorLog() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.ERROR_LOG);
  return Array.isArray(data[STORAGE_KEYS.ERROR_LOG])
    ? data[STORAGE_KEYS.ERROR_LOG]
    : [];
}

export async function appendErrorLog(entry) {
  const list = await getErrorLog();
  list.unshift(entry);
  if (list.length > LIMITS.MAX_ERROR_LOG) {
    list.length = LIMITS.MAX_ERROR_LOG;
  }
  await chrome.storage.local.set({ [STORAGE_KEYS.ERROR_LOG]: list });
  return list;
}

export async function clearErrorLog() {
  await chrome.storage.local.set({ [STORAGE_KEYS.ERROR_LOG]: [] });
}
