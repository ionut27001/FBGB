(function () {
  'use strict';

  if (window.__FBGB_CONTENT_LOADED__) return;
  window.__FBGB_CONTENT_LOADED__ = true;

  const adapter = globalThis.FBGBAdapters?.facebook;
  if (!adapter) return;

  function isMessagesPage() {
    const p = String(location.pathname || '').toLowerCase();
    return p === '/messages' || p.startsWith('/messages/') || p.startsWith('/e2ee/');
  }

  try {
    if (!isMessagesPage() && sessionStorage.getItem('fbgb_guard_off') !== '1') {
      document.documentElement?.classList.add('fbgb-guard-active');
    }
  } catch {
    if (!isMessagesPage()) {
      document.documentElement?.classList.add('fbgb-guard-active');
    }
  }

  const MSG = {
    ANALYZE_POST: 'FBGB_ANALYZE_POST',
    GET_STATE: 'FBGB_GET_STATE',
    SETTINGS_UPDATED: 'FBGB_SETTINGS_UPDATED',
    WHITELIST_AUTHOR: 'FBGB_WHITELIST_AUTHOR',
    BLOCK_AUTHOR: 'FBGB_BLOCK_AUTHOR',
    PING_CONTENT: 'FBGB_PING_CONTENT',
    RESCAN_NOW: 'FBGB_RESCAN_NOW',
    REPORT_ERROR: 'FBGB_REPORT_ERROR'
  };

  const CATEGORY_META = [
    { id: 'hate', label: 'Instigare la ură', short: 'Ură', color: '#ef4444' },
    { id: 'negativity', label: 'Sentimente negative', short: 'Negativ', color: '#f97316' },
    { id: 'politics', label: 'Politică & Propagandă', short: 'Politică', color: '#8b5cf6' },
    { id: 'ai_slop', label: 'Conținut generat cu AI', short: 'AI Slop', color: '#06b6d4' },
    { id: 'sales', label: 'Vânzări & Reclame', short: 'Vânzări', color: '#eab308' },
    { id: 'recommended', label: 'Pagini & Grupuri recomandate', short: 'Recomandat', color: '#ec4899' },
    { id: 'scams_pseudoscience', label: 'Escrocherii & Leacuri false', short: 'Escrocherii', color: '#f43f5e' },
    { id: 'clickbait_manipulation', label: 'Clickbait & Manipulare emoțională', short: 'Clickbait', color: '#a855f7' }
  ];

  let currentSettings = {
    enabled: true,
    threshold: 0.65,
    displayMode: 'collapse',
    showScanningBadge: false,
    blurWhileScanning: true,
    autoHideOnFacebook: true,
    showVerdictBadge: false,
    fastBlockSponsored: false,
    fastBlockLabeledAI: false,
    fastBlockRecommended: false,
    blockUnfollowedPosts: false,
    fastBlockRoPolitics: true,
    dedupePosts: false,
    categories: {
      hate: true,
      negativity: true,
      politics: true,
      ai_slop: false,
      sales: false,
      recommended: false,
      scams_pseudoscience: false,
      clickbait_manipulation: false
    },
    blockedKeywords: [],
    blockedAuthors: [],
    whitelistedAuthors: []
  };

  // Runtime hardware profile pushed by the service worker (dock RTX 3080 vs
  // laptop RTX 3050 Ti / CPU). Controls batch size, prefetch and cover timeouts.
  let hardwareRuntime = null;

  function isVisionActive() {
    if (hardwareRuntime && hardwareRuntime.key !== 'manual') {
      return Boolean(hardwareRuntime.vision);
    }
    return Boolean(currentSettings.visionEnabled);
  }

  function currentBatchSize() {
    const b = Number(hardwareRuntime?.batch);
    return Number.isFinite(b) && b > 0 ? Math.min(b, 10) : MAX_NEW_PER_SCAN;
  }

  function currentPrefetch() {
    const p = Number(hardwareRuntime?.prefetch);
    return Number.isFinite(p) && p > 0 ? p : 1600;
  }

  const trackedElements = new Set();
  const elementState = new WeakMap();
  const visibleElements = new Set();
  const seenDedupKeys = new Map();
  // Feed units that turned out to hold no postable content yet. Retried later,
  // because Facebook can hydrate/expand a feed unit after it was first inserted.
  const skippedUntil = new WeakMap();
  // Elements currently between "extracted" and "state stored" (async hydration wait);
  // prevents duplicate analyses when several scans/observers fire at once.
  const inProgressElements = new WeakSet();
  // hash -> analysis result, so posts Facebook re-renders/re-inserts are shown
  // or hidden instantly from memory instead of flashing back and re-running the AI.
  const verdictCache = new Map();
  const VERDICT_CACHE_MAX = 800;

  const tabStats = {
    foundPosts: 0,
    analyzedPosts: 0,
    filteredPosts: 0,
    lastError: ''
  };

  // "Load more before showing": analyze a batch of posts while they stay covered,
  // then reveal the whole approved batch at once (filtered ones stay hidden).
  // One batch == one parallel wave of the local Ollama queue (4 slots), so a
  // covered batch is analyzed and revealed together in ~2-3s instead of waiting
  // for several waves. The next batch is prefetched right after.
  const MAX_NEW_PER_SCAN = 4;
  const BATCH_MAX_WAIT_MS = 15000;
  const BATCH_MAX_WAIT_VISION_MS = 15000;
  let activeBatch = null;

  let scanTimer = null;
  let scrollTimer = null;
  let lastScanAt = 0;
  let floatingStatusEl = null;
  let loggedFeedStructure = false;
  let lastKnownPath = String(location.pathname || '');

  const SHIELD_CLASS = 'fbgb-shield';

  // "Shield while scanning": posts are covered (content hidden but layout kept)
  // until the verdict arrives. No reordering and no collapsed 1px placeholders,
  // so the feed never jumps around while analyses complete.
  function isScanShieldActive() {
    if (isMessagesPage()) return false;
    return Boolean(currentSettings.enabled && currentSettings.blurWhileScanning !== false);
  }

  function syncRouteState() {
    const curPath = String(location.pathname || '');
    const pathChanged = curPath !== lastKnownPath;
    if (isMessagesPage()) {
      syncGuardRootClass(false);
      if (floatingStatusEl) {
        floatingStatusEl.remove();
        floatingStatusEl = null;
      }
      if (pathChanged) {
        lastKnownPath = curPath;
        reRenderAll();
      }
      return false;
    }
    if (pathChanged) {
      lastKnownPath = curPath;
      syncGuardRootClass(isScanShieldActive());
    }
    return true;
  }

  function syncGuardRootClass(active) {
    if (active) {
      document.documentElement?.classList.add('fbgb-guard-active');
      try {
        sessionStorage.removeItem('fbgb_guard_off');
      } catch {
        // Ignore storage errors in restricted contexts
      }
    } else {
      document.documentElement?.classList.remove('fbgb-guard-active');
      try {
        sessionStorage.setItem('fbgb_guard_off', '1');
      } catch {
        // Ignore storage errors in restricted contexts
      }
    }
  }

  function clearScanBadge(el) {
    if (!el || typeof el.querySelectorAll !== 'function') return;
    for (const badge of el.querySelectorAll(':scope > .fbgb-scan-badge')) {
      badge.remove();
    }
  }

  function shieldElement(el) {
    if (!el || !el.isConnected || !isScanShieldActive()) return;
    el.classList.add('fbgb-post-host', SHIELD_CLASS);
    // The "analizează…" badge is optional; by default the feed shows no FBGB label.
    if (currentSettings.showScanningBadge && !el.querySelector(':scope > .fbgb-scan-badge')) {
      const badge = document.createElement('div');
      badge.className = 'fbgb-ui fbgb-scan-badge';
      badge.textContent = 'FBGB · analizează…';
      el.appendChild(badge);
    }
    const st = elementState.get(el);
    if (st) st.shielded = true;
  }

  function unshieldElement(el) {
    if (!el) return;
    el.classList.remove(SHIELD_CLASS);
    clearScanBadge(el);
    const st = elementState.get(el);
    if (st) st.shielded = false;
  }

  // Shields can be applied from the MutationObserver before settings finish loading
  // (and on navigation). Whenever the shield mode is off, make sure nothing stays covered.
  function clearAllShields() {
    for (const el of document.querySelectorAll(`.${SHIELD_CLASS}`)) {
      unshieldElement(el);
    }
  }

  function updateFloatingStatus() {
    let analyzingCount = 0;
    let approvedCount = 0;

    for (const el of trackedElements) {
      if (!el.isConnected) {
        trackedElements.delete(el);
        continue;
      }
      const st = elementState.get(el);
      if (!st) continue;
      if (st.analyzing) {
        analyzingCount += 1;
      } else if (!st.error && !evaluateClientVerdict(st).shouldFilter) {
        approvedCount += 1;
      }
    }

    if (isScanShieldActive() && currentSettings.showScanningBadge && analyzingCount > 0) {
      if (!floatingStatusEl && document.body) {
        floatingStatusEl = document.createElement('div');
        floatingStatusEl.className = 'fbgb-ui fbgb-floating-status';
        document.body.appendChild(floatingStatusEl);
      }
      if (floatingStatusEl) {
        floatingStatusEl.textContent = `FBGB · ${approvedCount} pregătite · ${analyzingCount} în analiză...`;
      }
      return;
    }

    if (floatingStatusEl) {
      floatingStatusEl.remove();
      floatingStatusEl = null;
    }
  }

  function findOrRegisterDuplicate(el, dedupKeys) {
    if (!Array.isArray(dedupKeys) || dedupKeys.length === 0) return null;
    for (const key of dedupKeys) {
      const owner = seenDedupKeys.get(key);
      if (owner && owner !== el && owner.isConnected) {
        return owner;
      }
    }
    for (const key of dedupKeys) {
      seenDedupKeys.set(key, el);
    }
    return null;
  }

  function normStr(str) {
    return adapter.normalizeDiacritics
      ? adapter.normalizeDiacritics(str)
      : String(str || '').toLowerCase();
  }

  function sendMessage(payload) {
    const timeoutMs = payload?.type === MSG.ANALYZE_POST ? 105000 : 15000;
    return new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        if (payload?.type === MSG.ANALYZE_POST) {
          try {
            chrome.runtime.sendMessage({
              type: MSG.REPORT_ERROR,
              entry: {
                level: 'warn',
                source: 'content',
                event: 'send_message_timeout',
                timeoutMs,
                postAuthor: payload?.post?.author || null,
                postHash: payload?.post?.hash || null
              }
            });
          } catch {
            // Ignore best-effort error reporting failures
          }
        }
        resolve({
          ok: false,
          error: 'Timeout comunicare cu extensia (încearcă Re-analizează).'
        });
      }, timeoutMs);

      try {
        chrome.runtime.sendMessage(payload, (response) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (chrome.runtime.lastError) {
            resolve({ ok: false, error: chrome.runtime.lastError.message });
            return;
          }
          resolve(response || { ok: false });
        });
      } catch (err) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ ok: false, error: String(err) });
      }
    });
  }

  function clearUINodes(el) {
    const uiNodes = el.querySelectorAll(':scope > .fbgb-ui');
    for (const node of uiNodes) {
      node.remove();
    }
    el.classList.remove(
      'fbgb-mode-hide',
      'fbgb-mode-collapse',
      'fbgb-mode-blur',
      'fbgb-mode-banner',
      'fbgb-mode-scanning',
      SHIELD_CLASS
    );
    const st = elementState.get(el);
    if (st) st.shielded = false;
  }

  function setScanningState(el, state, visible) {
    if (!visible) {
      unshieldElement(el);
      updateFloatingStatus();
      return;
    }

    if (isScanShieldActive()) {
      shieldElement(el);
      updateFloatingStatus();
      return;
    }

    el.classList.add('fbgb-post-host');
    if (!currentSettings.showScanningBadge) return;
    if (el.querySelector(':scope > .fbgb-scanning-pill')) return;
    const pill = document.createElement('div');
    pill.className = 'fbgb-ui fbgb-scanning-pill';
    pill.textContent = 'FBGB · Analizează...';
    el.appendChild(pill);
  }

  function matchesAuthorOrUrl(rawEntry, post, exactNameOnly = false) {
    const raw = String(rawEntry || '').trim();
    if (!raw) return false;

    const authorNorm = normStr(post?.author || '').trim();
    const groupNorm = normStr(post?.groupName || '').trim();
    const urlPool = String(`${post?.authorUrl || ''} ${post?.permalink || ''}`).toLowerCase();

    const idMatch = raw.match(/(?:profile\.php\?[^#\s]*\bid=|^\s*)(\d{8,})\b/i);
    if (idMatch && urlPool && (urlPool.includes(`id=${idMatch[1]}`) || urlPool.includes(`/${idMatch[1]}`))) {
      return true;
    }

    const grpMatch = raw.match(/facebook\.com\/groups\/([^/?#]+)/i);
    if (grpMatch && urlPool.includes(`/groups/${grpMatch[1].toLowerCase()}`)) {
      return true;
    }

    const slugMatch = raw.match(/facebook\.com\/(?!profile\.php\b|groups\b|pages\b|share\b|watch\b|messages\b)([^/?#]+)/i);
    if (slugMatch && urlPool.includes(`/${slugMatch[1].toLowerCase()}`)) {
      return true;
    }

    const target = normStr(raw).trim();
    if (!target) return false;
    if (exactNameOnly) {
      return target === authorNorm || target === groupNorm;
    }
    return Boolean(
      (authorNorm && authorNorm.includes(target)) ||
      (groupNorm && groupNorm.includes(target))
    );
  }

  function evaluateClientVerdict(state) {
    if (!currentSettings.enabled) {
      return { shouldFilter: false, matchedCategories: [], reason: 'Extensia este oprită.' };
    }

    const post = state.post;
    const hasAuthorTarget = Boolean(
      post?.author || post?.groupName || post?.authorUrl || post?.permalink
    );

    if (
      hasAuthorTarget &&
      Array.isArray(currentSettings.whitelistedAuthors) &&
      currentSettings.whitelistedAuthors.some((a) => matchesAuthorOrUrl(a, post, true))
    ) {
      return { shouldFilter: false, isWhitelisted: true, matchedCategories: [], reason: 'Autor / grup permis (whitelist).' };
    }

    if (hasAuthorTarget && Array.isArray(currentSettings.blockedAuthors)) {
      for (const rawBlocked of currentSettings.blockedAuthors) {
        if (matchesAuthorOrUrl(rawBlocked, post, false)) {
          return {
            shouldFilter: true,
            ruleName: 'Regulă: Pagină blocată manual',
            matchedCategories: [{ id: 'blocked_author', label: `Pagină blocată: ${rawBlocked}`, score: 1, color: '#ef4444' }],
            reason: `Autor/pagină blocată manual („${rawBlocked}”).`
          };
        }
      }
    }

    const searchable = normStr(`${post.groupName || ''} ${post.author || ''} ${post.text || ''} ${post.linkPreview || ''}`);
    if (Array.isArray(currentSettings.blockedKeywords)) {
      for (const kw of currentSettings.blockedKeywords) {
        const cleanKw = normStr(kw).trim();
        if (cleanKw && searchable.includes(cleanKw)) {
          return {
            shouldFilter: true,
            ruleName: 'Regulă: Cuvânt blocat',
            matchedCategories: [{ id: 'keyword', label: `Cuvânt: ${kw}`, score: 1, color: '#ec4899' }],
            reason: `Conține cuvântul blocat „${kw}”.`
          };
        }
      }
    }

    if (currentSettings.fastBlockSponsored && currentSettings.categories?.sales && (post.isSponsored || post.hasCommercialCTA)) {
      return {
        shouldFilter: true,
        ruleName: post.isSponsored ? 'Regulă: Sponsorizat' : 'Regulă: Buton comercial CTA',
        matchedCategories: [{ id: 'sales', label: 'Vânzări & Reclame', score: 1, color: '#eab308' }],
        reason: post.isSponsored
          ? 'Postare sponsorizată detectată automat.'
          : 'Reclamă / buton comercial („Cumpără” / ofertă) detectat automat.'
      };
    }

    if (currentSettings.fastBlockLabeledAI !== false && currentSettings.categories?.ai_slop && post.isLabeledAI) {
      return {
        shouldFilter: true,
        ruleName: 'Regulă: Etichetă Facebook Conținut AI',
        matchedCategories: [{ id: 'ai_slop', label: 'Conținut generat cu AI', score: 1, color: '#06b6d4' }],
        reason: 'Etichetă Facebook „Conținut AI / AI info” detectată automat.'
      };
    }

    if (
      post.isFakeSeeMore &&
      (currentSettings.categories?.clickbait_manipulation !== false || currentSettings.categories?.scams_pseudoscience)
    ) {
      const useClickbait = currentSettings.categories?.clickbait_manipulation !== false;
      return {
        shouldFilter: true,
        ruleName: 'Regulă: Link fals „Vezi mai mult”',
        matchedCategories: [
          useClickbait
            ? { id: 'clickbait_manipulation', label: 'Clickbait & Manipulare emoțională', score: 1, color: '#a855f7' }
            : { id: 'scams_pseudoscience', label: 'Escrocherii & Leacuri false', score: 1, color: '#f43f5e' }
        ],
        reason: 'Link fals „... Vezi mai mult” scris ca text simplu (clickbait / spam).'
      };
    }

    if (currentSettings.fastBlockRecommended && currentSettings.categories?.recommended) {
      if (post.isSuggestionWidget) {
        return {
          shouldFilter: true,
          ruleName: 'Regulă: Widget sugestii Facebook',
          matchedCategories: [{ id: 'recommended', label: 'Pagini & Grupuri recomandate', score: 1, color: '#ec4899' }],
          reason: `Sugestie Facebook: ${post.suggestionTitle || 'Pagini/Grupuri recomandate'}.`
        };
      }
      if (post.isRecommended) {
        return {
          shouldFilter: true,
          ruleName: 'Regulă: Postare recomandată',
          matchedCategories: [{ id: 'recommended', label: 'Pagini & Grupuri recomandate', score: 1, color: '#ec4899' }],
          reason: 'Postare recomandată de Facebook.'
        };
      }
      if (currentSettings.blockUnfollowedPosts && post.isUnfollowed) {
        return {
          shouldFilter: true,
          ruleName: 'Regulă: Pagină/grup neurmărit',
          matchedCategories: [{ id: 'recommended', label: 'Pagini & Grupuri recomandate', score: 1, color: '#ec4899' }],
          reason: 'Pagină/grup neurmărit (buton Urmărește/Înscrie-te).'
        };
      }
    }

    if (state.source === 'ro-politics' && currentSettings.fastBlockRoPolitics && currentSettings.categories?.politics) {
      return {
        shouldFilter: true,
        ruleName: 'Regulă: Filtru rapid Politică RO',
        matchedCategories: [{ id: 'politics', label: 'Politică & Propagandă', score: 1, color: '#8b5cf6' }],
        reason: state.reason || 'Politică / propagandă RO detectată.'
      };
    }

    const scores = state.scores || {};
    const threshold = Number(currentSettings.threshold ?? 0.65);
    const matchedCategories = [];
    for (const meta of CATEGORY_META) {
      if (!currentSettings.categories?.[meta.id]) continue;
      const score = Number(scores[meta.id] ?? 0);
      if (score >= threshold) {
        matchedCategories.push({
          id: meta.id,
          label: meta.label,
          score,
          color: meta.color
        });
      }
    }

    matchedCategories.sort((a, b) => b.score - a.score);
    return {
      shouldFilter: matchedCategories.length > 0,
      matchedCategories,
      reason: state.reason || 'Verdict AI.'
    };
  }

  function createScoreBarsElement(scores) {
    const wrap = document.createElement('div');
    wrap.className = 'fbgb-scores-mini';

    for (const meta of CATEGORY_META) {
      const val = Number(scores?.[meta.id] ?? 0);
      const pct = Math.round(val * 100);

      const row = document.createElement('div');
      row.className = 'fbgb-score-row';

      const lbl = document.createElement('span');
      lbl.textContent = meta.short;

      const track = document.createElement('div');
      track.className = 'fbgb-score-track';
      const fill = document.createElement('div');
      fill.className = 'fbgb-score-fill';
      fill.style.width = `${pct}%`;
      fill.style.backgroundColor = meta.color;
      track.appendChild(fill);

      const pctEl = document.createElement('span');
      pctEl.className = 'fbgb-score-pct';
      pctEl.textContent = `${pct}%`;

      row.append(lbl, track, pctEl);
      wrap.appendChild(row);
    }

    return wrap;
  }

  function createCategoryPills(matchedCategories) {
    const frag = document.createDocumentFragment();
    for (const cat of matchedCategories) {
      const pill = document.createElement('span');
      pill.className = 'fbgb-cat-pill';
      pill.style.backgroundColor = cat.color || '#6366f1';
      const pct = Math.round((cat.score || 0) * 100);
      pill.textContent = `${cat.label} · ${pct}%`;
      frag.appendChild(pill);
    }
    return frag;
  }

  function getBlockTargetName(post) {
    return post.groupName || post.author || '';
  }

  function getHeaderDisplayName(post) {
    if (post.groupName && post.author) return `${post.groupName} · ${post.author}`;
    return post.groupName || post.author || '';
  }

  function formatSourceMeta(state) {
    if (state.error) return 'Eroare conexiune';
    const parts = [];
    if (state.model) parts.push(state.model);
    else if (state.source) parts.push(state.source);
    if (state.latencyMs) parts.push(`${state.latencyMs} ms`);
    else if (state.source === 'cache') parts.push('cache');
    return parts.join(' · ') || 'FBGB';
  }

  const FAST_RULE_LABELS = {
    'blocked-author': 'Regulă: Pagină blocată manual',
    keyword: 'Regulă: Cuvânt blocat',
    sponsored: 'Regulă: Sponsorizat / CTA comercial',
    'ai-label': 'Regulă: Etichetă Facebook Conținut AI',
    'fake-see-more': 'Regulă: Link fals „Vezi mai mult”',
    'pharma-scam': 'Regulă: Produs-minune / pharma fake news',
    'suggestion-widget': 'Regulă: Widget sugestii Facebook',
    recommended: 'Regulă: Postare recomandată',
    unfollowed: 'Regulă: Pagină/grup neurmărit',
    'ro-politics': 'Regulă: Filtru rapid Politică RO'
  };

  function formatBlockerBadge(state, verdict) {
    if (verdict?.ruleName || state.model === 'fast-path') {
      const ruleLabel =
        verdict?.ruleName ||
        FAST_RULE_LABELS[state.source] ||
        `Regulă: ${state.source || 'filtru rapid'}`;
      return {
        isRule: true,
        text: `⚡ ${ruleLabel} (fără AI · 0 ms)`
      };
    }
    const modelName = state.model || 'AI';
    const detail = state.source === 'cache'
      ? 'cache'
      : (state.latencyMs ? `${state.latencyMs} ms` : '');
    return {
      isRule: false,
      text: detail ? `🤖 Model AI: ${modelName} · ${detail}` : `🤖 Model AI: ${modelName}`
    };
  }

  function triggerNativeFacebookHide(el, state, buttonEl) {
    const nativeBtn = adapter.findNativeHideButton?.(el);
    if (!nativeBtn) return false;

    const hadCollapse = el.classList.contains('fbgb-mode-collapse');
    const hadBlur = el.classList.contains('fbgb-mode-blur');
    if (hadCollapse) el.classList.remove('fbgb-mode-collapse');
    if (hadBlur) el.classList.remove('fbgb-mode-blur');

    try {
      nativeBtn.click();
    } catch {
      if (hadCollapse) el.classList.add('fbgb-mode-collapse');
      if (hadBlur) el.classList.add('fbgb-mode-blur');
      return false;
    }

    if (buttonEl) {
      buttonEl.disabled = true;
      buttonEl.textContent = '✓ Trimis la FB';
    }
    state.hiddenOnFacebook = true;
    state.hiddenByUser = true;
    state.revealedByUser = false;

    setTimeout(() => {
      if (!el.isConnected) return;
      renderElement(el);
      recomputeTabFilteredCount();
    }, 450);
    return true;
  }

  function createNativeHideButton(el, state) {
    if (!adapter.findNativeHideButton?.(el)) return null;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'fbgb-btn fbgb-btn-fb-hide';
    btn.textContent = '✕ Ascunde și pe FB';
    btn.title = 'Declanșează butonul nativ Facebook „Ascunde postarea” (trimite semnal negativ algoritmului Facebook și ascunde postarea)';
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      triggerNativeFacebookHide(el, state, btn);
    });
    return btn;
  }

  // --------------------------------------------------------------------------
  // Automatic native Facebook "Ascunde postarea" for filtered posts
  // --------------------------------------------------------------------------
  const nativeHideQueue = [];
  const NATIVE_HIDE_MAX_FAILURES = 4;
  let nativeHideRunning = false;
  let nativeHideFailures = 0;

  const sleepMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function isElementReallyVisible(node) {
    if (!node || !node.isConnected) return false;
    const rect = node.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const cs = window.getComputedStyle(node);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) !== 0;
  }

  function findPostMenuButton(el) {
    for (const node of el.querySelectorAll('[aria-label]')) {
      if (node.closest('.fbgb-ui')) continue;
      const label = normStr(node.getAttribute('aria-label') || '');
      if (!label.includes('actiuni pentru aceasta postare') && !label.includes('actions for this post')) continue;
      const tag = String(node.tagName || '').toUpperCase();
      const role = String(node.getAttribute('role') || '').toLowerCase();
      if (tag === 'BUTTON' || tag === 'A' || role === 'button' || role === 'link') return node;
    }
    return null;
  }

  // Hide/Not-interested labels differ between Facebook surfaces: the feed menu
  // usually offers "Nu mă interesează" (Not interested), other surfaces offer
  // "Ascunde postarea". Only exact labels are matched so we never hit
  // "Ascunde toate postările de la X" (which would hide the whole author/page).
  const HIDE_ITEM_RE = /^(ascunde postarea|ascunde aceasta postare|hide post|hide this post)$/;
  const NOT_INTERESTED_RE = /^(nu ma intereseaza|not interested)$/;
  const MORE_OPTIONS_RE = /^(mai multe optiuni|more options)$/;

  function visibleMenuItems() {
    const items = [];
    for (const menu of document.querySelectorAll('[role="menu"]')) {
      if (!isElementReallyVisible(menu)) continue;
      for (const node of menu.querySelectorAll('[role="menuitem"], [role="menuitemradio"], [role="button"], button, a')) {
        if (!isElementReallyVisible(node) || node.closest('.fbgb-ui')) continue;
        const text = normStr(`${node.getAttribute('aria-label') || ''} ${node.textContent || ''}`)
          .replace(/\s+/g, ' ')
          .trim();
        if (!text || text.length > 80) continue;
        items.push({ node, text });
      }
    }
    return items;
  }

  function findOpenMenuHideItem() {
    const items = visibleMenuItems();
    const notInterested = items.find((it) => NOT_INTERESTED_RE.test(it.text));
    const hide = items.find((it) => HIDE_ITEM_RE.test(it.text));
    return hide ? hide.node : (notInterested ? notInterested.node : null);
  }

  function findMoreOptionsItem() {
    return visibleMenuItems().find((it) => MORE_OPTIONS_RE.test(it.text))?.node || null;
  }

  function findConfirmHideButton() {
    for (const dialog of document.querySelectorAll('[role="dialog"]')) {
      if (!isElementReallyVisible(dialog)) continue;
      for (const btn of dialog.querySelectorAll('[role="button"], button, [role="menuitem"]')) {
        const text = normStr(`${btn.textContent || ''} ${btn.getAttribute('aria-label') || ''}`).trim();
        if (/^(ascunde|ascunde postarea|hide|hide post)$/.test(text)) return btn;
      }
    }
    return null;
  }

  async function closeOpenFbMenu(menuBtn) {
    const anyMenuVisible = () => Array.from(document.querySelectorAll('[role="menu"]')).some(isElementReallyVisible);
    if (!anyMenuVisible()) return;
    await sleepMs(150);
    try { menuBtn?.click?.(); } catch { /* ignore */ }
    await sleepMs(140);
    for (let i = 0; i < 3 && anyMenuVisible(); i += 1) {
      const target = document.activeElement instanceof HTMLElement ? document.activeElement : document.body;
      try {
        target.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true
        }));
      } catch { /* ignore */ }
      try {
        for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
          document.body.dispatchEvent(new MouseEvent(type, {
            bubbles: true, cancelable: true, view: window, clientX: 5, clientY: 5
          }));
        }
      } catch { /* ignore */ }
      await sleepMs(200);
    }
  }

  async function tryNativeHideForPost(el) {
    // A hidden ("display:none") post cannot open its own menu. While the native
    // hide runs, keep the layout but make the content invisible instead.
    const wasModeHidden = el.classList.contains('fbgb-mode-hide');
    if (wasModeHidden) {
      el.classList.remove('fbgb-mode-hide');
      el.style.setProperty('visibility', 'hidden', 'important');
    }
    let ok = false;
    try {
      ok = await performNativeHide(el);
    } finally {
      try { el.style.removeProperty('visibility'); } catch { /* ignore */ }
      if (!ok && wasModeHidden && el.isConnected) el.classList.add('fbgb-mode-hide');
    }
    return ok;
  }

  async function performNativeHide(el) {
    // Dismiss any menu left over from a previous attempt so clicks hit the right one.
    await closeOpenFbMenu(null);

    // 1) The post card's own "X" button is labelled "Ascunde postarea de la <autor>"
    // (or "Hide post from ..."). It works even while we keep the card hidden, so
    // prefer it — no menu navigation needed and it never hides the whole author.
    const direct = adapter.findNativeHideButton?.(el);
    if (direct && !direct.closest('.fbgb-ui')) {
      try {
        direct.click();
      } catch { /* fall through to the menu path */ }
      await sleepMs(220);
      const confirm = findConfirmHideButton();
      if (confirm) confirm.click();
      return true;
    }

    // 2) Standard path: open the post "···" menu, then click the hide entry.
    const menuBtn = findPostMenuButton(el);
    if (!menuBtn || !menuBtn.isConnected) return false;
    try {
      menuBtn.click();
    } catch {
      return false;
    }

    let target = null;
    for (let attempt = 0; attempt < 8 && !target; attempt += 1) {
      await sleepMs(140);
      target = findOpenMenuHideItem();
    }

    // 3) Some surfaces tuck the hide entry under "Mai multe opțiuni".
    if (!target) {
      const more = findMoreOptionsItem();
      if (more) {
        try {
          more.click();
        } catch { /* ignore */ }
        for (let attempt = 0; attempt < 6 && !target; attempt += 1) {
          await sleepMs(150);
          target = findOpenMenuHideItem();
        }
      }
    }

    if (!target) {
      await closeOpenFbMenu(menuBtn);
      return false;
    }

    try {
      target.click();
    } catch {
      await closeOpenFbMenu(menuBtn);
      return false;
    }
    await sleepMs(300);
    const confirm = findConfirmHideButton();
    if (confirm) confirm.click();
    // Facebook keeps the post menu open after hiding (offering "Reafișează
    // postarea"); close it so it does not sit on top of the feed.
    await closeOpenFbMenu(menuBtn);
    return true;
  }

  function queueNativeHide(el, state) {
    if (!currentSettings.autoHideOnFacebook) return;
    if (!el || !el.isConnected) return;
    if (state.nativeHideAttempted) return;
    state.nativeHideAttempted = true;
    nativeHideQueue.push({ el, state });
    if (nativeHideQueue.length > 40) nativeHideQueue.splice(0, nativeHideQueue.length - 40);
    void runNativeHideQueue();
  }

  async function runNativeHideQueue() {
    if (nativeHideRunning) return;
    nativeHideRunning = true;
    try {
      while (nativeHideQueue.length > 0) {
        if (!currentSettings.enabled || !currentSettings.autoHideOnFacebook) {
          nativeHideQueue.length = 0;
          break;
        }
        if (nativeHideFailures >= NATIVE_HIDE_MAX_FAILURES) {
          // Cooldown instead of giving up for the whole session: some surfaces
          // (e.g. search results) have no "Ascunde postarea" entry in the menu.
          nativeHideFailures = 0;
          nativeHideQueue.length = 0;
          await sleepMs(12000);
          break;
        }
        const job = nativeHideQueue.shift();
        if (!job.el.isConnected) continue;
        let ok = false;
        try {
          ok = await tryNativeHideForPost(job.el);
        } catch {
          ok = false;
        }
        if (ok) {
          nativeHideFailures = 0;
          job.state.hiddenOnFacebook = true;
          job.state.shielded = false;
          if (job.el.isConnected) renderElement(job.el);
        } else {
          nativeHideFailures += 1;
        }
        try {
          sendMessage({
            type: MSG.REPORT_ERROR,
            entry: {
              level: 'info',
              source: 'content-diag',
              event: 'native_hide',
              ok,
              author: job.state.post?.author || null,
              hash: job.state.hash || null,
              failures: nativeHideFailures
            }
          });
        } catch {
          // diagnostics are best-effort
        }
        await sleepMs(380);
      }
    } finally {
      nativeHideRunning = false;
    }
  }

  function createSourceChip(state, verdict) {
    const badge = formatBlockerBadge(state, verdict);
    const chip = document.createElement('span');
    chip.className = `fbgb-source-chip ${badge.isRule ? 'is-rule' : 'is-ai'}`;
    chip.textContent = badge.text;
    return chip;
  }

  function renderVerdictBadgeForCleanOrError(el, state, verdict) {
    if (!currentSettings.enabled || currentSettings.showVerdictBadge === false) return;
    if (state.analyzing) return;

    const anchor = document.createElement('div');
    anchor.className = 'fbgb-ui fbgb-verdict-anchor';

    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = `fbgb-verdict-pill ${state.error ? 'is-error' : 'is-clean'}`;
    pill.textContent = state.error ? '⚠ FBGB · Eroare AI' : '✓ FBGB · Curat';
    pill.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      anchor.classList.toggle('open');
    });

    const popover = document.createElement('div');
    popover.className = 'fbgb-verdict-popover';

    const head = document.createElement('div');
    head.className = 'fbgb-popover-head';
    const title = document.createElement('span');
    title.textContent = state.error ? 'Analiză eșuată' : 'Verdict: Postare permisă';
    const meta = document.createElement('span');
    meta.className = 'fbgb-popover-meta';
    meta.textContent = verdict.isWhitelisted ? 'whitelist' : formatSourceMeta(state);
    head.append(title, meta);
    popover.appendChild(head);

    const reason = document.createElement('div');
    reason.className = 'fbgb-popover-reason';
    reason.textContent = state.error || verdict.reason || 'Fără semnale de filtrare.';
    popover.appendChild(reason);

    if (!state.error && !verdict.isWhitelisted && state.scores) {
      popover.appendChild(createScoreBarsElement(state.scores));
    }

    const actions = document.createElement('div');
    actions.className = 'fbgb-banner-actions';

    const blockTarget = getBlockTargetName(state.post);
    if (blockTarget) {
      const blockBtn = document.createElement('button');
      blockBtn.type = 'button';
      blockBtn.className = 'fbgb-btn fbgb-btn-danger';
      blockBtn.textContent = 'Blochează pagina';
      blockBtn.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const res = await sendMessage({
          type: MSG.BLOCK_AUTHOR,
          author: blockTarget
        });
        if (res?.ok && res.settings) {
          currentSettings = res.settings;
          reRenderAll();
        }
      });
      actions.appendChild(blockBtn);
    }

    const nativeHideBtn = createNativeHideButton(el, state);
    if (nativeHideBtn) {
      actions.appendChild(nativeHideBtn);
    }

    const recheckBtn = document.createElement('button');
    recheckBtn.type = 'button';
    recheckBtn.className = 'fbgb-btn';
    recheckBtn.textContent = 'Re-analizează';
    recheckBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      elementState.delete(el);
      processPostElement(el, { bypassCache: true });
    });
    actions.appendChild(recheckBtn);

    popover.appendChild(actions);
    anchor.append(pill, popover);
    el.appendChild(anchor);
  }

  function createActionButtons(el, state, scoresBox) {
    const actions = document.createElement('div');
    actions.className = 'fbgb-banner-actions';

    const showBtn = document.createElement('button');
    showBtn.type = 'button';
    showBtn.className = 'fbgb-btn fbgb-btn-primary';
    showBtn.textContent = 'Arată postarea';
    showBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      state.revealedByUser = true;
      state.hiddenByUser = false;
      renderElement(el);
    });
    actions.appendChild(showBtn);

    if (scoresBox) {
      const scoresBtn = document.createElement('button');
      scoresBtn.type = 'button';
      scoresBtn.className = 'fbgb-btn';
      scoresBtn.textContent = 'Scoruri';
      scoresBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        scoresBox.style.display = scoresBox.style.display === 'none' ? 'flex' : 'none';
      });
      actions.appendChild(scoresBtn);
    }

    const targetName = getBlockTargetName(state.post);
    if (targetName) {
      const allowBtn = document.createElement('button');
      allowBtn.type = 'button';
      allowBtn.className = 'fbgb-btn';
      allowBtn.textContent = 'Permite autorul';
      allowBtn.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const res = await sendMessage({
          type: MSG.WHITELIST_AUTHOR,
          author: targetName
        });
        if (res?.ok && res.settings) {
          currentSettings = res.settings;
          reRenderAll();
        }
      });
      actions.appendChild(allowBtn);
    }

    const nativeHideBtn = createNativeHideButton(el, state);
    if (nativeHideBtn) {
      actions.appendChild(nativeHideBtn);
    }

    return actions;
  }

  function recomputeTabFilteredCount() {
    let filtered = 0;
    for (const el of trackedElements) {
      if (!el.isConnected) {
        trackedElements.delete(el);
        continue;
      }
      const st = elementState.get(el);
      if (
        st &&
        !st.analyzing &&
        !st.error &&
        ((st.isDuplicate && currentSettings.dedupePosts !== false) || evaluateClientVerdict(st).shouldFilter)
      ) {
        filtered += 1;
      }
    }
    tabStats.filteredPosts = filtered;
  }

  function renderElement(el) {
    const state = elementState.get(el);
    if (!state) return;

    clearUINodes(el);

    if (!currentSettings.enabled) {
      return;
    }

    if (state.analyzing) {
      if (isScanShieldActive()) {
        shieldElement(el);
      }
      return;
    }

    // Approved but still waiting for the rest of its batch: keep it covered.
    if (state.awaitingReveal && !state.batchReleased) {
      if (isScanShieldActive()) {
        shieldElement(el);
      }
      return;
    }

    if (state.isDuplicate) {
      if (currentSettings.dedupePosts !== false) {
        el.classList.add('fbgb-mode-hide');
        queueNativeHide(el, state);
        return;
      }
      state.isDuplicate = false;
      elementState.delete(el);
      processPostElement(el);
      return;
    }

    if (state.hiddenOnFacebook) {
      el.classList.add('fbgb-mode-hide');
      return;
    }

    el.classList.add('fbgb-post-host');

    if (state.error) {
      renderVerdictBadgeForCleanOrError(el, state, {
        shouldFilter: false,
        matchedCategories: [],
        reason: state.error
      });
      return;
    }

    const verdict = evaluateClientVerdict(state);
    if (!verdict.shouldFilter) {
      renderVerdictBadgeForCleanOrError(el, state, verdict);
      return;
    }

    // Ask Facebook itself to hide the post (native "Ascunde postarea"): the feed
    // stays clean permanently and the algorithm receives the negative signal.
    if (!state.revealedByUser) {
      queueNativeHide(el, state);
    }

    const displayName = getHeaderDisplayName(state.post);
    const blockTarget = getBlockTargetName(state.post);

    const mode = currentSettings.displayMode || 'collapse';
    if (mode === 'banner' && !state.hiddenByUser) {
      el.classList.add('fbgb-mode-banner');

      const scoresBox = state.scores ? createScoreBarsElement(state.scores) : null;
      if (scoresBox) scoresBox.style.display = 'none';

      const banner = document.createElement('div');
      banner.className = 'fbgb-ui fbgb-warning-banner';

      const left = document.createElement('div');
      left.className = 'fbgb-banner-left';

      const top = document.createElement('div');
      top.className = 'fbgb-banner-top';

      const tag = document.createElement('span');
      tag.className = 'fbgb-warning-tag';
      tag.textContent = '⚠ FBGB Atenție';
      top.appendChild(tag);
      top.appendChild(createCategoryPills(verdict.matchedCategories));
      top.appendChild(createSourceChip(state, verdict));
      left.appendChild(top);

      const isFastPath = Boolean(
        verdict.ruleName ||
        state.model === 'fast-path' ||
        (state.source && state.source !== 'llm' && state.source !== 'cache')
      );
      const prefix = isFastPath ? 'Filtru rapid (fără AI)' : 'Motiv AI';
      const reason = document.createElement('div');
      reason.className = 'fbgb-reason';
      reason.textContent = `${prefix}: ${verdict.reason}`;
      left.appendChild(reason);

      if (scoresBox) left.appendChild(scoresBox);

      const actions = document.createElement('div');
      actions.className = 'fbgb-banner-actions';

      const hideBtn = document.createElement('button');
      hideBtn.type = 'button';
      hideBtn.className = 'fbgb-btn fbgb-btn-primary';
      hideBtn.textContent = 'Ascunde';
      hideBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        state.hiddenByUser = true;
        state.revealedByUser = false;
        renderElement(el);
      });
      actions.appendChild(hideBtn);

      if (scoresBox) {
        const scoresBtn = document.createElement('button');
        scoresBtn.type = 'button';
        scoresBtn.className = 'fbgb-btn';
        scoresBtn.textContent = 'Scoruri';
        scoresBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          scoresBox.style.display = scoresBox.style.display === 'none' ? 'flex' : 'none';
        });
        actions.appendChild(scoresBtn);
      }

      if (blockTarget) {
        const allowBtn = document.createElement('button');
        allowBtn.type = 'button';
        allowBtn.className = 'fbgb-btn';
        allowBtn.textContent = 'Permite autorul';
        allowBtn.addEventListener('click', async (e) => {
          e.preventDefault();
          e.stopPropagation();
          const res = await sendMessage({
            type: MSG.WHITELIST_AUTHOR,
            author: blockTarget
          });
          if (res?.ok && res.settings) {
            currentSettings = res.settings;
            reRenderAll();
          }
        });
        actions.appendChild(allowBtn);

        const blockBtn = document.createElement('button');
        blockBtn.type = 'button';
        blockBtn.className = 'fbgb-btn fbgb-btn-danger';
        blockBtn.textContent = 'Blochează pagina';
        blockBtn.addEventListener('click', async (e) => {
          e.preventDefault();
          e.stopPropagation();
          const res = await sendMessage({
            type: MSG.BLOCK_AUTHOR,
            author: blockTarget
          });
          if (res?.ok && res.settings) {
            currentSettings = res.settings;
            state.revealedByUser = false;
            reRenderAll();
          }
        });
        actions.appendChild(blockBtn);
      }

      const nativeHideBtnBanner = createNativeHideButton(el, state);
      if (nativeHideBtnBanner) {
        actions.appendChild(nativeHideBtnBanner);
      }

      banner.append(left, actions);
      el.prepend(banner);
      return;
    }

    if (state.revealedByUser) {
      const bar = document.createElement('div');
      bar.className = 'fbgb-ui fbgb-revealed-bar';

      const info = document.createElement('span');
      const blockerBadge = formatBlockerBadge(state, verdict);
      info.textContent = `FBGB · Afișată temporar (${verdict.matchedCategories.map((c) => c.label).join(', ')}) · ${blockerBadge.text}`;
      bar.appendChild(info);

      const barActions = document.createElement('div');
      barActions.className = 'fbgb-banner-actions';

      if (blockTarget) {
        const blockBtn = document.createElement('button');
        blockBtn.type = 'button';
        blockBtn.className = 'fbgb-btn fbgb-btn-danger';
        blockBtn.textContent = 'Blochează pagina';
        blockBtn.addEventListener('click', async (e) => {
          e.preventDefault();
          e.stopPropagation();
          const res = await sendMessage({
            type: MSG.BLOCK_AUTHOR,
            author: blockTarget
          });
          if (res?.ok && res.settings) {
            currentSettings = res.settings;
            state.revealedByUser = false;
            reRenderAll();
          }
        });
        barActions.appendChild(blockBtn);
      }

      const nativeHideBtnBar = createNativeHideButton(el, state);
      if (nativeHideBtnBar) {
        barActions.appendChild(nativeHideBtnBar);
      }

      const rehideBtn = document.createElement('button');
      rehideBtn.type = 'button';
      rehideBtn.className = 'fbgb-btn';
      rehideBtn.textContent = 'Re-ascunde';
      rehideBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        state.revealedByUser = false;
        renderElement(el);
      });
      barActions.appendChild(rehideBtn);

      bar.appendChild(barActions);
      el.prepend(bar);
      return;
    }

    if (mode === 'hide') {
      el.classList.add('fbgb-mode-hide');
      return;
    }

    const scoresBox = state.scores ? createScoreBarsElement(state.scores) : null;
    if (scoresBox) scoresBox.style.display = 'none';

    if (mode === 'blur') {
      el.classList.add('fbgb-mode-blur');
      const overlay = document.createElement('div');
      overlay.className = 'fbgb-ui fbgb-blur-overlay';

      const card = document.createElement('div');
      card.className = 'fbgb-blur-card';

      const top = document.createElement('div');
      top.className = 'fbgb-banner-top';
      const brand = document.createElement('span');
      brand.className = 'fbgb-brand-tag';
      brand.textContent = 'FBGB Guard';
      top.appendChild(brand);
      top.appendChild(createCategoryPills(verdict.matchedCategories));
      top.appendChild(createSourceChip(state, verdict));
      card.appendChild(top);

      const reason = document.createElement('div');
      reason.className = 'fbgb-reason';
      reason.textContent = displayName
        ? `${displayName}: ${verdict.reason}`
        : verdict.reason;
      card.appendChild(reason);

      if (scoresBox) card.appendChild(scoresBox);
      card.appendChild(createActionButtons(el, state, scoresBox));
      overlay.appendChild(card);
      el.prepend(overlay);
      return;
    }

    // Default: 'collapse'
    el.classList.add('fbgb-mode-collapse');
    const banner = document.createElement('div');
    banner.className = 'fbgb-ui fbgb-banner';

    const left = document.createElement('div');
    left.className = 'fbgb-banner-left';

    const top = document.createElement('div');
    top.className = 'fbgb-banner-top';

    const brand = document.createElement('span');
    brand.className = 'fbgb-brand-tag';
    brand.textContent = 'FBGB Filtrat';
    top.appendChild(brand);

    if (displayName) {
      const authorEl = document.createElement('span');
      authorEl.className = 'fbgb-author-name';
      authorEl.textContent = displayName;
      top.appendChild(authorEl);
    }

    top.appendChild(createCategoryPills(verdict.matchedCategories));
    top.appendChild(createSourceChip(state, verdict));
    left.appendChild(top);

    const reason = document.createElement('div');
    reason.className = 'fbgb-reason';
    reason.textContent = verdict.reason;
    left.appendChild(reason);

    if (scoresBox) left.appendChild(scoresBox);

    banner.appendChild(left);
    banner.appendChild(createActionButtons(el, state, scoresBox));
    el.prepend(banner);
  }

  function reRenderAll() {
    syncGuardRootClass(isScanShieldActive());
    if (!isScanShieldActive()) clearAllShields();
    for (const el of trackedElements) {
      if (!el.isConnected) {
        trackedElements.delete(el);
        continue;
      }
      renderElement(el);
    }
    recomputeTabFilteredCount();
    updateFloatingStatus();
  }

  function rememberVerdict(hash, state) {
    if (!hash) return;
    verdictCache.set(hash, {
      scores: state.scores || {},
      source: state.source || '',
      model: state.model || '',
      latencyMs: state.latencyMs || 0,
      reason: state.reason || '',
      error: state.error || ''
    });
    while (verdictCache.size > VERDICT_CACHE_MAX) {
      const oldest = verdictCache.keys().next().value;
      verdictCache.delete(oldest);
    }
  }

  function makePostState(post, previous) {
    const keep = previous && previous.hash === post.hash ? previous : null;
    return {
      hash: post.hash,
      post,
      scores: null,
      source: '',
      model: '',
      latencyMs: 0,
      reason: '',
      error: '',
      revealedByUser: Boolean(keep && keep.revealedByUser),
      hiddenByUser: Boolean(keep && keep.hiddenByUser),
      analyzing: false,
      isDuplicate: false,
      shielded: false,
      awaitingReveal: false,
      batchReleased: false,
      nativeHideAttempted: Boolean(keep && keep.nativeHideAttempted)
    };
  }

  function applyVerdictToState(state, result) {
    state.scores = result.scores || {};
    state.source = result.source || '';
    state.model = result.model || '';
    state.latencyMs = result.latencyMs || 0;
    state.reason = result.reason || '';
    state.error = result.error || '';
    state.analyzing = false;
  }

  // ---- Batch reveal ("load more before showing") -----------------------------
  function diag(event, data = {}) {
    try {
      sendMessage({
        type: MSG.REPORT_ERROR,
        entry: { level: 'info', source: 'content-diag', event, ...data }
      });
    } catch {
      // diagnostics are best-effort
    }
  }

  function ensureBatchElement(el) {
    if (!activeBatch) {
      const maxWait = isVisionActive()
        ? BATCH_MAX_WAIT_VISION_MS
        : BATCH_MAX_WAIT_MS;
      activeBatch = { elements: new Set(), timer: null };
      activeBatch.timer = setTimeout(() => flushBatch('timeout'), maxWait);
      diag('batch_start', { maxWaitMs: maxWait, vision: isVisionActive() });
    }
    activeBatch.elements.add(el);
  }

  function maybeFlushBatch() {
    if (!activeBatch) return;
    for (const el of activeBatch.elements) {
      const st = elementState.get(el);
      if (st && st.analyzing) return;
    }
    flushBatch('ready');
  }

  function flushBatch(reason = 'ready') {
    if (!activeBatch) return;
    const batch = activeBatch;
    activeBatch = null;
    clearTimeout(batch.timer);
    let revealed = 0;
    let awaiting = 0;
    let analyzing = 0;
    for (const el of batch.elements) {
      const st = elementState.get(el);
      if (!st) continue;
      if (st.analyzing) analyzing += 1;
      st.batchReleased = true;
      if (st.awaitingReveal) {
        awaiting += 1;
        st.awaitingReveal = false;
        if (el.isConnected) {
          renderElement(el);
          revealed += 1;
        }
      }
    }
    diag('batch_flush', {
      reason,
      size: batch.elements.size,
      awaiting,
      revealed,
      stillAnalyzing: analyzing,
      connected: Array.from(batch.elements).filter((el) => el.isConnected).length
    });
    recomputeTabFilteredCount();
    updateFloatingStatus();
    // Prefetch the next batch ahead of the viewport.
    scheduleScan();
  }

  async function processPostElement(el, options = {}) {
    if (!currentSettings.enabled || !syncRouteState()) return;
    if (!(el instanceof HTMLElement) || !el.isConnected) return;
    // While a batch is being analyzed, hold off starting the next one.
    if (activeBatch && !options.bypassCache && !options.inBatch) return;
    const existing = elementState.get(el);
    if (!options.bypassCache && existing) return;
    if (inProgressElements.has(el)) return;
    inProgressElements.add(el);

    let post = adapter.extractPost(el);
    if (!post) {
      // Facebook sometimes inserts an empty/collapsing feed unit first and hydrates
      // it a moment later; retry instead of writing the element off forever.
      skippedUntil.set(el, Date.now() + 8000);
      inProgressElements.delete(el);
      unshieldElement(el);
      return;
    }

    // Facebook can render the card shell before its text (and sometimes before a
    // reel/link caption) arrives. Give it a moment and re-extract so the AI never
    // judges an "empty" post as clean.
    if (!post.text || post.text.length < 12) {
      await sleepMs(500);
      if (!el.isConnected) {
        inProgressElements.delete(el);
        return;
      }
      const refreshed = adapter.extractPost(el);
      if (refreshed) post = refreshed;
    }

    if (!options.bypassCache && currentSettings.dedupePosts !== false) {
      const dupOf = findOrRegisterDuplicate(el, post.dedupKeys);
      if (dupOf) {
        const dupState = makePostState(post, existing);
        dupState.scores = {};
        dupState.source = 'duplicate';
        dupState.model = 'fast-path';
        dupState.reason = 'Postare duplicată (identică cu una deja afișată în feed).';
        dupState.isDuplicate = true;
        elementState.set(el, dupState);
        trackedElements.add(el);
        tabStats.foundPosts = trackedElements.size;
        inProgressElements.delete(el);
        renderElement(el);
        recomputeTabFilteredCount();
        updateFloatingStatus();
        return;
      }
    }

    // Already classified on this page (Facebook re-rendered / re-inserted the node):
    // render from memory immediately, without a second AI call or a visible flash.
    const memo = options.bypassCache ? null : verdictCache.get(post.hash);
    if (memo) {
      const cachedState = makePostState(post, existing);
      applyVerdictToState(cachedState, memo);
      elementState.set(el, cachedState);
      trackedElements.add(el);
      tabStats.foundPosts = trackedElements.size;
      inProgressElements.delete(el);
      intersectionObserver.observe(el);
      renderElement(el);
      recomputeTabFilteredCount();
      updateFloatingStatus();
      return;
    }

    const state = makePostState(post, existing);
    state.analyzing = true;
    elementState.set(el, state);
    inProgressElements.delete(el);
    trackedElements.add(el);
    tabStats.foundPosts = trackedElements.size;
    intersectionObserver.observe(el);
    setScanningState(el, state, true);
    if (!options.bypassCache && options.inBatch) ensureBatchElement(el);

    // Safety net: if a single request is unusually slow, reveal it rather than
    // leaving the card covered forever (the batch timer still flushes the rest).
    const guardMs = isVisionActive() ? 45000 : 30000;
    const shieldGuard = setTimeout(() => {
      if (elementState.get(el) === state && state.analyzing) unshieldElement(el);
    }, guardMs);

    const priority = options.priority || (options.bypassCache ? 'high' : (visibleElements.has(el) ? 'high' : 'normal'));
    const res = await sendMessage({
      type: MSG.ANALYZE_POST,
      post,
      priority,
      bypassCache: Boolean(options.bypassCache)
    });
    clearTimeout(shieldGuard);

    // A newer state may have replaced ours while we were waiting (re-render / settings).
    if (elementState.get(el) !== state) {
      maybeFlushBatch();
      return;
    }

    state.analyzing = false;

    if (res?.skipped) {
      elementState.delete(el);
      unshieldElement(el);
      maybeFlushBatch();
      setTimeout(scheduleScan, 1200);
      updateFloatingStatus();
      return;
    }

    tabStats.analyzedPosts += 1;
    if (res?.ok) {
      applyVerdictToState(state, res);
      rememberVerdict(post.hash, state);
    } else {
      state.error = res?.error || 'Eroare la comunicarea cu AI-ul local.';
      tabStats.lastError = state.error;
    }

    try {
      const verdict = res?.ok ? evaluateClientVerdict(state) : null;
      sendMessage({
        type: MSG.REPORT_ERROR,
        entry: {
          level: 'info',
          source: 'content-diag',
          event: 'verdict',
          author: post.author || null,
          hash: post.hash,
          source: state.source || (res?.source || ''),
          shouldFilter: verdict ? verdict.shouldFilter : null,
          categories: verdict ? verdict.matchedCategories.map((c) => c.id) : [],
          images: Array.isArray(post.imageUrls) ? post.imageUrls.length : 0,
          profile: hardwareRuntime ? hardwareRuntime.key : 'manual',
          latencyMs: state.latencyMs || 0,
          error: state.error || ''
        }
      });
    } catch {
      // diagnostics are best-effort
    }

    if (!el.isConnected) {
      maybeFlushBatch();
      return;
    }

    const shouldFilter = Boolean(res?.ok && evaluateClientVerdict(state).shouldFilter);
    const inBatch = Boolean(options.inBatch && activeBatch && activeBatch.elements.has(el));

    if (inBatch && !shouldFilter) {
      // Approved (or errored): keep covered until the whole batch is analyzed,
      // so posts appear together, already filtered.
      state.awaitingReveal = true;
      updateFloatingStatus();
      maybeFlushBatch();
      return;
    }

    setScanningState(el, state, false);
    renderElement(el);
    if (inBatch) {
      // Filtered posts are hidden right away; the rest of the batch reveals together.
      state.batchReleased = true;
      maybeFlushBatch();
    }
    recomputeTabFilteredCount();
    updateFloatingStatus();
  }

  function scanFeed() {
    lastScanAt = Date.now();
    if (!currentSettings.enabled || !syncRouteState()) return;
    // One batch at a time: the next scan starts after the current batch is revealed.
    if (activeBatch) return;
    const elements = adapter.findPostElements(document);
    const retryNow = Date.now();
    const unprocessed = elements.filter(
      (el) => el.isConnected
        && !elementState.has(el)
        && !inProgressElements.has(el)
        && !((skippedUntil.get(el) || 0) > retryNow)
    );
    const vh = window.innerHeight || 900;

    const ordered = unprocessed
      .map((el, index) => {
        const rect = typeof el.getBoundingClientRect === 'function'
          ? el.getBoundingClientRect()
          : { top: 0, bottom: 0, height: 0 };
        const inViewport = rect.height > 2 && rect.bottom > 0 && rect.top < vh;
        if (inViewport) visibleElements.add(el);
        const rank = inViewport
          ? Math.max(0, rect.top)
          : (rect.top >= vh ? 100000 + rect.top : (rect.height > 2 ? 200000 + Math.abs(rect.bottom) : index));
        return { el, inViewport, rank };
      })
      .sort((a, b) => a.rank - b.rank);

    // Lazy analysis: observe every candidate so IntersectionObserver picks it up
    // when it scrolls into view, but only enqueue cards near the viewport now.
    // This keeps a slow local model (Ollama, serial queue) responsive: the visible
    // posts are judged first instead of queueing the whole feed at once.
    for (const el of unprocessed) {
      try {
        intersectionObserver.observe(el);
      } catch {
        // ignore
      }
    }

    // Prefetch a bit below the viewport too, so the next screen is already
    // analyzed and filtered by the time the user scrolls to it.
    const prefetchPx = currentPrefetch();
    const nearViewport = ordered.filter(
      (item) => item.inViewport || item.rank < 100000 + vh + prefetchPx
    );
    const batchLimit = currentBatchSize();
    const batch = nearViewport.slice(0, batchLimit);
    for (const item of batch) {
      processPostElement(item.el, {
        priority: item.inViewport ? 'high' : 'normal',
        inBatch: true
      });
    }
    if (batch.length > 0) {
      diag('batch_enqueue', {
        count: batch.length,
        limit: batchLimit,
        profile: hardwareRuntime ? hardwareRuntime.key : 'manual',
        near: nearViewport.length,
        unprocessed: unprocessed.length,
        active: Boolean(activeBatch)
      });
    }

    if (nearViewport.length > batchLimit) {
      setTimeout(scheduleScan, 500);
    }

    if (elements.length > 0 && !loggedFeedStructure) {
      loggedFeedStructure = true;
      sendMessage({
        type: MSG.REPORT_ERROR,
        entry: {
          level: 'info',
          source: 'content-diag',
          event: 'feed_structure',
          path: location.pathname,
          hasGuardClass: Boolean(document.documentElement?.classList.contains('fbgb-guard-active')),
          hasRoleFeed: Boolean(document.querySelector('[role="feed"]')),
          totalFound: elements.length,
          samples: elements.slice(0, 3).map((el) => ({
            elTag: el.tagName,
            elRole: el.getAttribute?.('role') || null,
            elPagelet: el.getAttribute?.('data-pagelet') || null,
            elPosinset: el.getAttribute?.('aria-posinset') || null,
            childCount: el.children?.length || 0,
            parentTag: el.parentElement?.tagName || null,
            parentChildren: el.parentElement?.children?.length || 0,
            parentClasses: String(el.parentElement?.className || '').slice(0, 120)
          }))
        }
      });
    }

    tabStats.foundPosts = Math.max(tabStats.foundPosts, elements.length, trackedElements.size);
  }

  // Cover freshly inserted feed units in the same task, before the browser paints,
  // so a Facebook re-render can never flash a filtered post back into view.
  // Returns true when the mutation batch looks like it brought a post, which is
  // what drives rescanning (role="article" included: many builds use it for cards).
  function shieldNewNodes(mutations) {
    if (!syncRouteState()) return false;
    const shieldActive = isScanShieldActive();
    const POST_LIKE_SELECTOR = '[data-pagelet^="FeedUnit"], [aria-posinset], [role="article"]';
    const FEED_UNIT_SELECTOR = '[data-pagelet^="FeedUnit"], [aria-posinset]';
    let foundPostLike = false;
    const roots = new Set();
    for (const m of mutations) {
      for (const node of m.addedNodes || []) {
        if (!(node instanceof HTMLElement)) continue;
        if (node.classList.contains('fbgb-ui')) continue;

        const nestedPostLike = node.querySelectorAll?.(POST_LIKE_SELECTOR);
        const matchesPostLike = node.matches?.(POST_LIKE_SELECTOR);
        if (!matchesPostLike && (!nestedPostLike || nestedPostLike.length === 0)) continue;
        foundPostLike = true;

        const feedUnitOf = (cand) => {
          if (!(cand instanceof HTMLElement)) return null;
          if (cand.matches?.(FEED_UNIT_SELECTOR)) return cand;
          return cand.closest?.(FEED_UNIT_SELECTOR) || null;
        };

        const direct = feedUnitOf(node);
        if (direct) roots.add(direct);
        if (nestedPostLike && nestedPostLike.length > 0) {
          for (const el of nestedPostLike) {
            const unit = feedUnitOf(el);
            if (unit) roots.add(unit);
          }
        }
      }
    }
    if (!foundPostLike) return false;
    if (!shieldActive || roots.size === 0) return true;

    const now = Date.now();
    for (const root of roots) {
      if (!root.isConnected) continue;
      // Cover only the outermost carrier, never nested units inside it.
      if (root.parentElement?.closest?.('[data-pagelet^="FeedUnit"], [aria-posinset]')) continue;
      if (root.classList.contains(SHIELD_CLASS) || elementState.has(root)) continue;
      if ((skippedUntil.get(root) || 0) > now) continue;
      if (adapter.isLoadingSkeleton?.(root) || adapter.isInsideMessagingUI?.(root)) continue;
      shieldElement(root);
    }
    return true;
  }

  function scheduleScan() {
    if (scanTimer) clearTimeout(scanTimer);
    scanTimer = setTimeout(() => {
      scanTimer = null;
      scanFeed();
    }, 250);
  }

  const intersectionObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          visibleElements.add(entry.target);
          if (!elementState.has(entry.target)) {
            processPostElement(entry.target);
          }
        } else {
          visibleElements.delete(entry.target);
        }
      }
    },
    { rootMargin: '400px 0px' }
  );

  const mutationObserver = new MutationObserver((mutations) => {
    // Facebook mutates the DOM constantly; only react to additions that actually
    // contain feed units, otherwise every hover/timestamp change would rescan.
    if (shieldNewNodes(mutations)) {
      scheduleScan();
    }
  });

  // Facebook scrolls an inner container, not the window, so a plain window scroll
  // listener never fires while browsing the feed. Capture-phase listeners catch
  // scrolls of any descendant; the interval is a last-resort safety net.
  const onScrollActivity = () => {
    if (scrollTimer) clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      scrollTimer = null;
      scanFeed();
    }, 300);
  };
  document.addEventListener('scroll', onScrollActivity, { passive: true, capture: true });
  window.addEventListener('scroll', onScrollActivity, { passive: true });

  setInterval(() => {
    if (document.hidden || !currentSettings.enabled) return;
    if (Date.now() - lastScanAt < 2000) return;
    scanFeed();
  }, 3000);

  window.addEventListener('popstate', () => {
    if (syncRouteState()) scheduleScan();
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === MSG.SETTINGS_UPDATED && message.settings) {
      const wasDisabled = !currentSettings.enabled;
      currentSettings = message.settings;
      reRenderAll();
      if (wasDisabled && currentSettings.enabled) {
        scanFeed();
      }
      return;
    }
    if (message?.type === MSG.HARDWARE_UPDATED) {
      hardwareRuntime = message.hardware || null;
      diag('hardware_client', {
        profile: hardwareRuntime ? hardwareRuntime.key : 'manual',
        batch: hardwareRuntime ? hardwareRuntime.batch : 4,
        vision: isVisionActive()
      });
      return;
    }
    if (message?.type === MSG.PING_CONTENT) {
      recomputeTabFilteredCount();
      sendResponse({
        ok: true,
        ...tabStats,
        trackedCount: trackedElements.size,
        url: location.href
      });
      return;
    }
    if (message?.type === MSG.RESCAN_NOW) {
      scanFeed();
      recomputeTabFilteredCount();
      sendResponse({
        ok: true,
        ...tabStats,
        trackedCount: trackedElements.size,
        url: location.href
      });
    }
  });

  let mutationObserverAttached = false;

  function attachMutationObserver() {
    if (mutationObserverAttached || !document.documentElement) return mutationObserverAttached;
    mutationObserver.observe(document.documentElement, {
      childList: true,
      subtree: true
    });
    mutationObserverAttached = true;
    return true;
  }

  async function init() {
    // At document_start the <html> element can still be missing; retry briefly so
    // freshly added feed units are always shielded before their first paint.
    if (!attachMutationObserver()) {
      let tries = 0;
      const retry = setInterval(() => {
        tries += 1;
        if (attachMutationObserver() || tries > 200) clearInterval(retry);
      }, 5);
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => scanFeed(), { once: true });
    }

    const stateRes = await sendMessage({ type: MSG.GET_STATE });
    if (stateRes?.ok && stateRes.settings) {
      currentSettings = stateRes.settings;
    }
    if (stateRes?.hardware) {
      hardwareRuntime = stateRes.hardware;
    }
    if (!isScanShieldActive()) clearAllShields();
    syncGuardRootClass(isScanShieldActive());
    scanFeed();
  }

  init();
})();
