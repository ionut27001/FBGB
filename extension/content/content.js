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
    showScanningBadge: true,
    blurWhileScanning: true,
    showVerdictBadge: true,
    fastBlockSponsored: true,
    fastBlockLabeledAI: true,
    fastBlockRecommended: true,
    blockUnfollowedPosts: true,
    fastBlockRoPolitics: true,
    dedupePosts: true,
    categories: {
      hate: true,
      negativity: true,
      politics: true,
      ai_slop: true,
      sales: true,
      recommended: true,
      scams_pseudoscience: true,
      clickbait_manipulation: true
    },
    blockedKeywords: [],
    blockedAuthors: [],
    whitelistedAuthors: []
  };

  const trackedElements = new Set();
  const elementState = new WeakMap();
  const visibleElements = new Set();
  const seenDedupKeys = new Map();
  // Feed units that turned out not to be postable content (widgets, separators,
  // skeletons). Never shield/retry them, otherwise they would flicker on each scan.
  const skippedElements = new WeakSet();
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

  const MAX_NEW_PER_SCAN = 20;

  let scanTimer = null;
  let scrollTimer = null;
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
    if (!el.querySelector(':scope > .fbgb-scan-badge')) {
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
    const timeoutMs = payload?.type === MSG.ANALYZE_POST ? 55000 : 15000;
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

    if (state.isDuplicate) {
      if (currentSettings.dedupePosts !== false) {
        el.classList.add('fbgb-mode-hide');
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
      shielded: false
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

  async function processPostElement(el, options = {}) {
    if (!currentSettings.enabled || !syncRouteState()) return;
    if (!(el instanceof HTMLElement) || !el.isConnected) return;
    const existing = elementState.get(el);
    if (!options.bypassCache && existing) return;

    const post = adapter.extractPost(el);
    if (!post) {
      skippedElements.add(el);
      unshieldElement(el);
      return;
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
      intersectionObserver.observe(el);
      renderElement(el);
      recomputeTabFilteredCount();
      updateFloatingStatus();
      return;
    }

    const state = makePostState(post, existing);
    state.analyzing = true;
    elementState.set(el, state);
    trackedElements.add(el);
    tabStats.foundPosts = trackedElements.size;
    intersectionObserver.observe(el);
    setScanningState(el, state, true);

    const priority = options.priority || (options.bypassCache ? 'high' : (visibleElements.has(el) ? 'high' : 'normal'));
    const res = await sendMessage({
      type: MSG.ANALYZE_POST,
      post,
      priority,
      bypassCache: Boolean(options.bypassCache)
    });

    // A newer state may have replaced ours while we were waiting (re-render / settings).
    if (elementState.get(el) !== state) return;

    state.analyzing = false;

    if (res?.skipped) {
      elementState.delete(el);
      unshieldElement(el);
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

    if (!el.isConnected) return;

    setScanningState(el, state, false);
    renderElement(el);
    recomputeTabFilteredCount();
    updateFloatingStatus();
  }

  function scanFeed() {
    if (!currentSettings.enabled || !syncRouteState()) return;
    const elements = adapter.findPostElements(document);
    const unprocessed = elements.filter(
      (el) => el.isConnected && !elementState.has(el) && !skippedElements.has(el)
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

    if (isScanShieldActive()) {
      // Cover every not-yet-classified feed unit immediately. The shield hides the
      // content but keeps the exact layout box, so this cannot shift the page.
      for (const el of elements) {
        if (!elementState.has(el) && !skippedElements.has(el)) shieldElement(el);
      }
    }

    const batch = ordered.slice(0, MAX_NEW_PER_SCAN);
    for (const item of batch) {
      processPostElement(item.el, {
        priority: item.inViewport ? 'high' : 'normal'
      });
    }

    if (ordered.length > MAX_NEW_PER_SCAN) {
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
  function shieldNewNodes(mutations) {
    if (!syncRouteState() || !isScanShieldActive()) return false;
    const roots = new Set();
    for (const m of mutations) {
      for (const node of m.addedNodes || []) {
        if (!(node instanceof HTMLElement)) continue;
        if (node.classList.contains('fbgb-ui')) continue;

        const feedUnitOf = (cand) => {
          if (!(cand instanceof HTMLElement)) return null;
          if (cand.matches?.('[data-pagelet^="FeedUnit"], [aria-posinset]')) return cand;
          return cand.closest?.('[data-pagelet^="FeedUnit"], [aria-posinset]') || null;
        };

        const direct = feedUnitOf(node);
        if (direct) roots.add(direct);
        const nested = node.querySelectorAll?.('[data-pagelet^="FeedUnit"], [aria-posinset]');
        if (nested && nested.length > 0) {
          for (const el of nested) {
            const unit = feedUnitOf(el);
            if (unit) roots.add(unit);
          }
        }
      }
    }
    if (roots.size === 0) return false;

    for (const root of roots) {
      if (!root.isConnected) continue;
      // Cover only the outermost carrier, never nested units inside it.
      if (root.parentElement?.closest?.('[data-pagelet^="FeedUnit"], [aria-posinset]')) continue;
      if (root.classList.contains(SHIELD_CLASS) || elementState.has(root) || skippedElements.has(root)) continue;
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

  window.addEventListener(
    'scroll',
    () => {
      if (scrollTimer) clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => {
        scrollTimer = null;
        scanFeed();
      }, 350);
    },
    { passive: true }
  );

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
    if (!isScanShieldActive()) clearAllShields();
    syncGuardRootClass(isScanShieldActive());
    scanFeed();
  }

  init();
})();
