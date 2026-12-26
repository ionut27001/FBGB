(function (globalScope) {
  'use strict';

  const COMMENT_ARIA_RE = /^(comment|comentariu|reply|răspuns|raspuns)\b/i;
  const NATIVE_HIDE_ARIA_RE = /^(ascunde postarea|ascunde aceasta postare|ascunde reclama|hide post|hide this post|hide ad)\b/i;
  const SPONSORED_EXACT_RE = /^(sponsored|sponsorizat|paid partnership|parteneriat platit)$/i;
  const GENERIC_ALT_RE = /^(no photo description available|nu exista nicio descriere foto disponibila|may be an image of|poate fi o imagine cu)\.?$/i;
  const PERMALINK_PATH_RE = /\/(posts|permalink|photo|photos|reel|reels|videos|watch|story\.php|permalink\.php)/i;
  const MARKETPLACE_RE = /(\bmarketplace\b|\b(\d[\d\s.,]*)\s*(lei|ron|eur|euro|\$|€)\b)/i;
  const SOCIAL_CONTEXT_RE = /\b(urmareste|follows|a apreciat|liked|a comentat|commented|a distribuit|shared|a raspuns|replied)\b/;
  const FOLLOW_SUFFIX_RE = /\s*[·•|]\s*(urmareste|follow|inscrie-te|join)\s*$/i;
  const FOLLOW_BUTTON_RE = /^(urmareste|follow|inscrie-te|join)$/i;
  const SUGGESTION_TITLES = [
    'poate ii cunosti',
    'persoane pe care s-ar putea sa le cunosti',
    'people you may know',
    'sugestii de grupuri',
    'grupuri pe care s-ar putea sa le apreciezi',
    'groups you might like',
    'suggested groups',
    'pagini recomandate',
    'suggested pages',
    'reels si clipuri scurte',
    'reels and short videos',
    'sugestii pentru tine',
    'recomandate pentru tine'
  ];
  const RECOMMENDED_LABELS = [
    'recomandat pentru tine',
    'suggested for you',
    'recomandari pentru tine'
  ];
  const COMMERCIAL_CTA_SET = new Set([
    'cumpara',
    'cumpara acum',
    'shop now',
    'afla mai multe',
    'learn more',
    'comanda acum',
    'order now',
    'rezerva acum',
    'book now',
    'obtine oferta',
    'get offer',
    'solicita oferta',
    'get quote',
    'inscrie-te acum',
    'sign up'
  ]);
  const TRACKING_PARAMS = ['__tn__', 'fbclid', 'mibextid', 'ref', 'hc_ref', 'fref'];

  function normalizeDiacritics(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[șş]/gi, 's')
      .replace(/[țţ]/gi, 't')
      .replace(/[ăâ]/gi, 'a')
      .replace(/î/gi, 'i')
      .toLowerCase();
  }

  function fnv1a64Hex(input) {
    const str = String(input || '');
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b9;
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      h1 ^= code;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= (code + (i & 0xff));
      h2 = Math.imul(h2, 0x85ebca6b);
    }
    const p1 = (h1 >>> 0).toString(16).padStart(8, '0');
    const p2 = (h2 >>> 0).toString(16).padStart(8, '0');
    return `${p1}${p2}`;
  }

  function normalizeText(str) {
    return String(str || '').replace(/\s+/g, ' ').trim();
  }

  function isCommentElement(el) {
    if (!el || typeof el.getAttribute !== 'function') return false;
    const aria = el.getAttribute('aria-label') || '';
    return COMMENT_ARIA_RE.test(aria.trim());
  }

  function isInsideFbgbUI(node, postRoot) {
    let curr = node;
    while (curr && curr !== postRoot) {
      if (
        curr.classList?.contains?.('fbgb-ui') ||
        String(curr.getAttribute?.('class') || '').includes('fbgb-ui')
      ) {
        return true;
      }
      curr = curr.parentElement;
    }
    return false;
  }

  function findNativeHideButton(postRoot) {
    if (!postRoot || typeof postRoot.querySelectorAll !== 'function') return null;
    const candidates = postRoot.querySelectorAll('[aria-label]');
    for (const node of candidates) {
      if (
        isInsideFbgbUI(node, postRoot) ||
        isInsideDecoyBlock(node, postRoot) ||
        isInsideNestedArticleOrComments(node, postRoot)
      ) {
        continue;
      }
      const tag = String(node.tagName || '').toUpperCase();
      const role = String(node.getAttribute?.('role') || '').toLowerCase();
      if (tag !== 'A' && tag !== 'BUTTON' && role !== 'button' && role !== 'link') {
        continue;
      }
      const aria = normalizeDiacritics(node.getAttribute?.('aria-label') || '').trim();
      if (NATIVE_HIDE_ARIA_RE.test(aria)) {
        return node;
      }
    }
    return null;
  }

  function isInsideDecoyBlock(node, postRoot) {
    let curr = node;
    while (curr && curr !== postRoot) {
      if (typeof curr.getAttribute === 'function') {
        if (curr.getAttribute('aria-hidden') === 'true' && curr.getAttribute('data-0') !== null) {
          return true;
        }
      }
      curr = curr.parentElement;
    }
    return false;
  }

  function isElementHiddenOrDecoy(node, postRoot) {
    const canCheckStyle = typeof globalScope.getComputedStyle === 'function' && typeof globalScope.Element === 'function';
    let curr = node;
    while (curr && curr !== postRoot) {
      if (typeof curr.getAttribute === 'function') {
        if (curr.getAttribute('aria-hidden') === 'true' || curr.getAttribute('data-0') !== null) {
          return true;
        }
      }
      if (canCheckStyle && curr instanceof globalScope.Element) {
        const st = globalScope.getComputedStyle(curr);
        if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') {
          return true;
        }
      }
      curr = curr.parentElement;
    }
    return false;
  }

  function isStoriesTray(el) {
    if (!el || typeof el.getAttribute !== 'function') return false;
    const aria = normalizeDiacritics(el.getAttribute('aria-label') || '').trim();
    if (/^(povesti|stories)$/.test(aria)) {
      return true;
    }
    if (typeof el.querySelectorAll === 'function') {
      const storyLinks = el.querySelectorAll('a[href*="/stories/"]');
      if (storyLinks && storyLinks.length >= 2 && countPostMenuButtons(el) === 0) {
        return true;
      }
    }
    return false;
  }

  function isInsideMessagingUI(el) {
    let curr = el;
    while (curr) {
      if (typeof curr.getAttribute === 'function') {
        const pagelet = String(curr.getAttribute('data-pagelet') || '').toLowerCase();
        if (/(chat|messenger|mwchat|mwinbox|messaging)/.test(pagelet)) {
          return true;
        }
        const testId = String(curr.getAttribute('data-testid') || '').toLowerCase();
        if (testId.includes('mwchat') || testId.includes('messenger')) {
          return true;
        }
        const role = String(curr.getAttribute('role') || '').toLowerCase();
        const aria = normalizeDiacritics(curr.getAttribute('aria-label') || '').trim();
        if (
          aria &&
          (
            /^(messenger|chat|chats|chat-uri|mesaje|mesaje noi|new message|conversatie|conversatia|conversation|messages in conversation|mesaje din conversatie|lista de chat|chat list)/.test(aria) ||
            ((role === 'dialog' || role === 'complementary' || role === 'grid' || role === 'region') &&
              /\b(messenger|mesaje|messages|chat|conversati|conversation)\b/.test(aria))
          )
        ) {
          return true;
        }
      }
      curr = curr.parentElement;
    }
    return false;
  }

  function isLoadingSkeleton(el) {
    if (!el || typeof el.querySelector !== 'function') return false;
    if (el.querySelector('img, video, a[href]') || countPostMenuButtons(el) > 0) {
      return false;
    }

    const cleanText = normalizeDiacritics(normalizeText(el.textContent || ''))
      .replace(/\b(se incarca|loading|facebook)\b/g, '')
      .trim();
    if (cleanText.length >= 12) return false;

    const aria = normalizeDiacritics(el.getAttribute?.('aria-label') || '').trim();
    const role = el.getAttribute?.('role') || '';
    const vis = el.getAttribute?.('data-visualcompletion') || '';
    const busy = el.getAttribute?.('aria-busy') || '';
    const hasLoaderMarker =
      role === 'progressbar' ||
      vis === 'loading-state' ||
      busy === 'true' ||
      Boolean(el.matches?.('[role="progressbar"], [data-visualcompletion="loading-state"], [aria-busy="true"]')) ||
      Boolean(el.querySelector('[role="progressbar"], [data-visualcompletion="loading-state"], [aria-busy="true"]')) ||
      /^(se incarca|loading)/.test(aria);

    if (hasLoaderMarker) return true;
    if (role === 'article' && cleanText.length === 0) return true;
    return false;
  }

  function isInsideNestedArticleOrComments(node, postRoot) {
    let curr = node;
    while (curr && curr !== postRoot) {
      if (typeof curr.getAttribute === 'function') {
        const role = curr.getAttribute('role');
        if (role === 'article' && curr !== postRoot) {
          return true;
        }
        const aria = curr.getAttribute('aria-label') || '';
        if (COMMENT_ARIA_RE.test(aria.trim())) {
          return true;
        }
      }
      curr = curr.parentElement;
    }
    return false;
  }

  function findSuggestionHeading(el) {
    const norm = normalizeDiacritics(normalizeText(el.textContent || '').slice(0, 220));
    for (const title of SUGGESTION_TITLES) {
      if (norm.includes(title)) return title;
    }
    return '';
  }

  function countPostMenuButtons(el) {
    if (!el || typeof el.querySelectorAll !== 'function') return 0;
    const nodes = el.querySelectorAll('[aria-label]');
    let count = 0;
    for (const n of nodes) {
      const lbl = normalizeDiacritics(n.getAttribute('aria-label') || '');
      if (
        lbl.includes('actiuni pentru aceasta postare') ||
        lbl.includes('actions for this post')
      ) {
        count += 1;
      }
    }
    return count;
  }

  function findPostElements(root) {
    const scope = root && typeof root.querySelectorAll === 'function' ? root : null;
    if (!scope) return [];

    const validSet = new Set();
    const validList = [];

    const addCandidate = (el) => {
      if (!el || validSet.has(el)) return;
      validSet.add(el);
      validList.push(el);
    };

    // Strategy 1: FeedUnit, aria-posinset, or top-level role="article"
    const primary = Array.from(
      scope.querySelectorAll('[data-pagelet^="FeedUnit"], [aria-posinset], [role="article"]')
    );
    for (const el of primary) {
      if (isCommentElement(el) || isStoriesTray(el) || isLoadingSkeleton(el) || isInsideMessagingUI(el)) continue;
      const parentArticle = el.parentElement
        ? el.parentElement.closest('[role="article"], [aria-posinset], [data-pagelet^="FeedUnit"]')
        : null;
      if (parentArticle) continue;
      addCandidate(el);
    }

    // Strategy 2: Direct children of [role="feed"] that aren't already covered (e.g. modern posts without role="article", "Poate îi cunoști", "Sugestii de grupuri")
    const feeds = Array.from(scope.querySelectorAll('[role="feed"]'));
    if (typeof scope.getAttribute === 'function' && scope.getAttribute('role') === 'feed') {
      feeds.unshift(scope);
    }
    for (const feed of feeds) {
      for (const child of (feed.children || [])) {
        if (!child || typeof child.querySelectorAll !== 'function') continue;
        if (validSet.has(child)) continue;
        if (isStoriesTray(child) || isLoadingSkeleton(child) || isInsideMessagingUI(child)) continue;
        if (child.querySelector('[role="article"], [data-pagelet^="FeedUnit"], [aria-posinset]')) continue;
        const hasSuggestion = Boolean(findSuggestionHeading(child));
        const textLen = normalizeText(child.textContent || '').length;
        const hasMediaOrLinks = Boolean(child.querySelector('a[href], img, h2, h3, [role="button"]'));
        if (hasSuggestion || (textLen >= 30 && hasMediaOrLinks)) {
          addCandidate(child);
        }
      }
    }

    // Strategy 3: Structural fallback inside [role="main"] for any post/ad missed by Strategies 1-2 (e.g. modern ads without role="article")
    const mainScope = scope.querySelector('[role="main"]') || scope;
    const actionNodes = mainScope.querySelectorAll('[aria-label*="post"]');
    for (const node of actionNodes) {
      const lbl = normalizeDiacritics(node.getAttribute('aria-label') || '');
      const isMenuButton =
        lbl.includes('actiuni pentru aceasta postare') ||
        lbl.includes('actions for this post');
      if (!isMenuButton) continue;

      let alreadyCovered = false;
      let p = node.parentElement;
      while (p) {
        if (validSet.has(p)) {
          alreadyCovered = true;
          break;
        }
        p = p.parentElement;
      }
      if (alreadyCovered) continue;

      let curr = node.parentElement;
      let chosen = null;
      while (curr && curr !== mainScope && curr !== scope) {
        if (countPostMenuButtons(curr) === 1) {
          chosen = curr;
          const parent = curr.parentElement;
          if (parent && parent.children && parent.children.length >= 2) {
            if (countPostMenuButtons(parent) > 1) {
              break;
            }
          }
        } else if (chosen) {
          break;
        }
        curr = curr.parentElement;
      }
      if (chosen && !isCommentElement(chosen) && !isLoadingSkeleton(chosen) && !isInsideMessagingUI(chosen)) {
        addCandidate(chosen);
      }
    }

    // Final deduplication: keep outermost containers only
    return validList.filter((el) => {
      let p = el.parentElement;
      while (p) {
        if (validSet.has(p)) return false;
        p = p.parentElement;
      }
      return true;
    });
  }

  function cleanFacebookUrl(rawHref) {
    if (!rawHref) return '';
    try {
      const url = new URL(rawHref, 'https://www.facebook.com');
      if (!url.protocol.startsWith('http')) return '';
      for (const key of Array.from(url.searchParams.keys())) {
        if (key.startsWith('__cft__') || TRACKING_PARAMS.includes(key)) {
          url.searchParams.delete(key);
        }
      }
      return url.toString();
    } catch {
      return '';
    }
  }

  function stripFollowSuffix(rawName) {
    let cleaned = normalizeText(rawName);
    // Strip trailing "· Urmărește" / "· Follow" without altering diacritics in the name itself
    const norm = normalizeDiacritics(cleaned);
    const match = norm.match(/\s*[·•|]\s*(urmareste|follow|inscrie-te|join)\s*$/i);
    if (match) {
      cleaned = cleaned.slice(0, cleaned.length - match[0].length).trim();
    }
    return cleaned.replace(FOLLOW_SUFFIX_RE, '').trim();
  }

  function isSocialContextLine(text) {
    const norm = normalizeDiacritics(text);
    // e.g. "Alexandru Curticapean urmărește Casa Ofertelor."
    if (!SOCIAL_CONTEXT_RE.test(norm)) return false;
    // If it ends with "· urmareste", that's a page header with follow button, NOT a social context line
    if (/\s*[·•|]\s*(urmareste|follow|inscrie-te|join)\s*$/i.test(norm)) return false;
    return true;
  }

  function extractHeaderInfo(postRoot) {
    const selectors = [
      '[data-ad-rendering-role="profile_name"] a',
      '[data-ad-rendering-role="profile_name"]',
      'h2 a',
      'h3 a',
      'h4 a',
      'h2',
      'h3',
      'h4',
      'strong a',
      'strong'
    ];

    const entities = [];
    const seenNorm = new Set();

    for (const sel of selectors) {
      const nodes = postRoot.querySelectorAll(sel);
      for (const node of nodes) {
        if (isInsideNestedArticleOrComments(node, postRoot)) continue;
        if (
          typeof node.closest === 'function' &&
          node.closest('[data-ad-preview="message"], [data-ad-comet-preview="message"], [data-ad-rendering-role="story_message"]')
        ) {
          continue;
        }
        const link = node.tagName === 'A' ? node : (typeof node.closest === 'function' ? node.closest('a') : null);
        // For the second header entity (author inside a group), require a link or profile_name wrapper
        // so bold/heading text inside the post body is never mistaken for the author.
        if (entities.length >= 1) {
          const inProfileRole = typeof node.closest === 'function' && Boolean(node.closest('[data-ad-rendering-role="profile_name"]'));
          if (!link && !inProfileRole) continue;
        }
        const rawText = normalizeText(node.textContent);
        if (!rawText || rawText.length > 100) continue;
        if (isSocialContextLine(rawText)) continue;

        const name = stripFollowSuffix(rawText);
        const norm = normalizeDiacritics(name);
        if (!name || norm.length < 2) continue;
        if (SPONSORED_EXACT_RE.test(norm) || FOLLOW_BUTTON_RE.test(norm)) continue;
        if (seenNorm.has(norm)) continue;
        // Skip container text if a child link/name was already captured
        let overlapsExisting = false;
        for (const existing of seenNorm) {
          if (norm.includes(existing) || existing.includes(norm)) {
            overlapsExisting = true;
            break;
          }
        }
        if (overlapsExisting) continue;

        seenNorm.add(norm);
        const url = link ? cleanFacebookUrl(link.getAttribute('href') || link.href || '') : '';
        entities.push({
          name,
          url,
          isGroupUrl: url.includes('/groups/')
        });
        if (entities.length >= 2) break;
      }
      if (entities.length >= 2) break;
    }

    if (entities.length === 0) {
      return { author: '', authorUrl: '', groupName: '' };
    }
    if (entities.length === 1) {
      return {
        author: entities[0].name,
        authorUrl: entities[0].url,
        groupName: ''
      };
    }

    // Two distinct header entities -> typically Group Name + Post Author
    return {
      groupName: entities[0].name,
      author: entities[1].name,
      authorUrl: entities[1].url || entities[0].url
    };
  }

  function extractText(postRoot) {
    const prioritySelectors = [
      '[data-ad-preview="message"]',
      '[data-ad-comet-preview="message"]',
      '[data-ad-rendering-role="story_message"]'
    ];

    const chunks = [];
    const seen = new Set();

    const addChunk = (raw) => {
      const clean = normalizeText(raw);
      if (!clean || clean.length < 2) return;
      if (/^[A-Za-z0-9_-]{28,}$/.test(clean) || /^(facebook|m\.me)$/i.test(clean)) return;
      const norm = normalizeDiacritics(clean);
      if (SPONSORED_EXACT_RE.test(norm) || FOLLOW_BUTTON_RE.test(norm)) return;
      if (/^(like|imi place|comment|comenteaza|share|distribuie|see more|vezi mai mult)$/i.test(norm)) {
        return;
      }
      if (seen.has(clean)) return;
      for (const existing of seen) {
        if (existing.includes(clean)) return;
      }
      seen.add(clean);
      chunks.push(clean);
    };

    for (const sel of prioritySelectors) {
      const nodes = postRoot.querySelectorAll(sel);
      for (const node of nodes) {
        if (isElementHiddenOrDecoy(node, postRoot) || isInsideNestedArticleOrComments(node, postRoot)) continue;
        addChunk(node.textContent);
      }
    }

    if (chunks.length === 0) {
      const dirNodes = postRoot.querySelectorAll('div[dir="auto"], span[dir="auto"]');
      for (const node of dirNodes) {
        if (isElementHiddenOrDecoy(node, postRoot) || isInsideNestedArticleOrComments(node, postRoot)) continue;
        if (typeof node.closest === 'function' && node.closest('h2, h3, h4, [role="button"], button')) {
          continue;
        }
        addChunk(node.textContent);
      }
    }

    // Fallback for Facebook colored-background text posts or reel/link cards
    if (chunks.length === 0) {
      const bgNodes = postRoot.querySelectorAll('[style*="background"], [role="presentation"], a[target="_blank"] span');
      for (const node of bgNodes) {
        if (isElementHiddenOrDecoy(node, postRoot) || isInsideNestedArticleOrComments(node, postRoot)) continue;
        if (typeof node.closest === 'function' && node.closest('h2, h3, h4, [role="button"], button')) {
          continue;
        }
        const t = normalizeText(node.textContent);
        if (t.length >= 12 && t.length <= 600) {
          addChunk(t);
        }
      }
    }

    return chunks.join('\n').trim();
  }

  function extractLinkPreview(postRoot) {
    const titleNodes = postRoot.querySelectorAll(
      '[data-ad-rendering-role="title"], [data-ad-rendering-role="description"], a[target="_blank"] span'
    );
    const parts = [];
    const seen = new Set();
    for (const node of titleNodes) {
      if (isElementHiddenOrDecoy(node, postRoot) || isInsideNestedArticleOrComments(node, postRoot)) continue;
      if (typeof node.closest === 'function' && node.closest('a[href^="?"]')) continue;
      const t = normalizeText(node.textContent);
      if (/^[A-Za-z0-9]{4,14}\.com$/.test(t) && /[A-Z]/.test(t) && /[a-z]/.test(t)) continue;
      if (t && t.length >= 6 && t.length <= 200 && !seen.has(t)) {
        seen.add(t);
        parts.push(t);
      }
      if (parts.length >= 3) break;
    }
    return parts.join(' — ');
  }

  function getVisibleSpanText(container) {
    if (!container) return '';
    const spans = container.querySelectorAll('span');
    if (!spans || spans.length === 0) {
      return normalizeText(container.textContent || '');
    }
    const canCheckStyle = typeof globalScope.getComputedStyle === 'function';
    let out = '';
    for (const sp of spans) {
      // Only take leaf text spans to avoid duplicating nested spans
      if (sp.children && sp.children.length > 0) continue;
      if (canCheckStyle && typeof globalScope.Element === 'function' && sp instanceof globalScope.Element) {
        const st = globalScope.getComputedStyle(sp);
        if (
          st.display === 'none' ||
          st.visibility === 'hidden' ||
          st.opacity === '0' ||
          st.fontSize === '0px'
        ) {
          continue;
        }
        if (st.position === 'absolute') {
          const rect = typeof sp.getBoundingClientRect === 'function' ? sp.getBoundingClientRect() : null;
          if (rect && (rect.width === 0 || rect.height === 0)) continue;
        }
      }
      out += sp.textContent || '';
    }
    return normalizeText(out);
  }

  function detectSponsored(postRoot) {
    if (postRoot.querySelector('a[href*="/ads/about"], a[href*="ad_id="], a[href*="adsmanager"]')) {
      return true;
    }
    if (postRoot.querySelector('[aria-label="Sponsored"], [aria-label="Sponsorizat"]')) {
      return true;
    }

    const doc = postRoot.ownerDocument || (typeof document !== 'undefined' ? document : null);
    if (doc && typeof doc.getElementById === 'function') {
      const labelledNodes = postRoot.querySelectorAll('[aria-labelledby]');
      let lChecked = 0;
      for (const node of labelledNodes) {
        if (isInsideDecoyBlock(node, postRoot) || isInsideNestedArticleOrComments(node, postRoot)) continue;
        if (lChecked > 60) break;
        lChecked += 1;
        const ids = String(node.getAttribute('aria-labelledby') || '').trim().split(/\s+/);
        for (const id of ids) {
          if (!id) continue;
          const targetEl = doc.getElementById(id);
          if (targetEl) {
            const norm = normalizeDiacritics(normalizeText(targetEl.textContent));
            if (SPONSORED_EXACT_RE.test(norm)) {
              return true;
            }
          }
        }
      }
    }

    const metaCandidates = postRoot.querySelectorAll('a, span, div');
    let checked = 0;
    for (const node of metaCandidates) {
      if (isInsideDecoyBlock(node, postRoot) || isInsideNestedArticleOrComments(node, postRoot)) continue;
      if (checked > 400) break;
      checked += 1;
      if (
        typeof node.closest === 'function' &&
        node.closest('[data-ad-preview="message"], [data-ad-comet-preview="message"], [data-ad-rendering-role="story_message"]')
      ) {
        continue;
      }
      if (node.children && node.children.length > 3) continue;
      const norm = normalizeDiacritics(normalizeText(node.textContent));
      if (norm && norm.length <= 32 && SPONSORED_EXACT_RE.test(norm)) {
        return true;
      }
    }

    // Handle Facebook obfuscated split-span "Sponsored" / "Sponsorizat" containers
    const obfuscatedContainers = postRoot.querySelectorAll('a[href="#"], a[role="link"], span[aria-labelledby]');
    let obfChecked = 0;
    for (const container of obfuscatedContainers) {
      if (isInsideDecoyBlock(container, postRoot) || isInsideNestedArticleOrComments(container, postRoot)) continue;
      if (obfChecked > 60) break;
      obfChecked += 1;
      const visible = normalizeDiacritics(getVisibleSpanText(container)).replace(/\s+/g, '');
      if (visible === 'sponsored' || visible === 'sponsorizat' || visible === 'parteneriatplatit') {
        return true;
      }
    }

    return false;
  }

  function detectRecommendationSignals(postRoot) {
    let isSuggestionWidget = false;
    let suggestionTitle = '';
    let isRecommended = false;
    let isUnfollowed = false;

    // 1. Check widget headings ("Sugestii de grupuri", "Pagini recomandate", etc.)
    const headingNodes = postRoot.querySelectorAll('span, div, h2, h3');
    let joinGroupButtons = 0;
    let checked = 0;

    for (const node of headingNodes) {
      if (isInsideDecoyBlock(node, postRoot) || isInsideNestedArticleOrComments(node, postRoot)) continue;
      if (checked > 400) break;
      checked += 1;
      if (node.children && node.children.length > 4) continue;
      const norm = normalizeDiacritics(normalizeText(node.textContent));
      if (!norm) continue;

      if (!isSuggestionWidget && norm.length <= 80) {
        for (const t of SUGGESTION_TITLES) {
          if (norm === t || norm.startsWith(t)) {
            isSuggestionWidget = true;
            suggestionTitle = normalizeText(node.textContent);
            break;
          }
        }
      }

      if (!isRecommended && norm.length <= 60) {
        for (const r of RECOMMENDED_LABELS) {
          if (norm === r || norm.startsWith(r)) {
            isRecommended = true;
            break;
          }
        }
      }

      if (norm === 'inscrie-te in grup' || norm === 'join group') {
        joinGroupButtons += 1;
      }
    }

    if (joinGroupButtons >= 2) {
      isSuggestionWidget = true;
      if (!suggestionTitle) suggestionTitle = 'Sugestii de grupuri';
    }

    // 2. Check for "Urmărește" / "Follow" / "Înscrie-te" / "Join" button in the post header
    if (!isSuggestionWidget) {
      const actionNodes = postRoot.querySelectorAll('[role="button"], button, a[role="link"], span');
      let btnChecked = 0;
      for (const node of actionNodes) {
        if (isInsideDecoyBlock(node, postRoot) || isInsideNestedArticleOrComments(node, postRoot)) continue;
        if (btnChecked > 400) break;
        btnChecked += 1;
        if (node.children && node.children.length > 2) continue;
        const norm = normalizeDiacritics(normalizeText(node.textContent));
        if (FOLLOW_BUTTON_RE.test(norm)) {
          isUnfollowed = true;
          break;
        }
      }

      if (!isUnfollowed) {
        const headerHeadings = postRoot.querySelectorAll('h2, h3, h4');
        for (const h of headerHeadings) {
          if (isInsideNestedArticleOrComments(h, postRoot)) continue;
          const hNorm = normalizeDiacritics(normalizeText(h.textContent));
          if (FOLLOW_SUFFIX_RE.test(hNorm)) {
            isUnfollowed = true;
            break;
          }
        }
      }
    }

    return {
      isSuggestionWidget,
      suggestionTitle,
      isRecommended,
      isUnfollowed
    };
  }

  function detectCommercialCTA(postRoot) {
    const ctaContainer = postRoot.querySelector('[data-ad-rendering-role^="cta"]');
    if (ctaContainer && ctaContainer.querySelector('object[type="nested/pressable"], a[href*="l.facebook.com"], a[target="_blank"]')) {
      return true;
    }
    const ctaNodes = postRoot.querySelectorAll('[role="button"], button, a');
    let checked = 0;
    for (const node of ctaNodes) {
      if (checked > 400) break;
      checked += 1;
      if (isInsideNestedArticleOrComments(node, postRoot)) continue;
      const norm = normalizeDiacritics(normalizeText(node.textContent));
      if (norm && norm.length <= 30 && COMMERCIAL_CTA_SET.has(norm)) {
        return true;
      }
    }

    // Check leaf spans inside buttons/links (e.g. Facebook CTA buttons with nested spans)
    const leafSpans = postRoot.querySelectorAll('span');
    let spanChecked = 0;
    for (const sp of leafSpans) {
      if (spanChecked > 500) break;
      spanChecked += 1;
      if (sp.children && sp.children.length > 0) continue;
      if (isInsideNestedArticleOrComments(sp, postRoot)) continue;
      const interactiveParent = typeof sp.closest === 'function'
        ? sp.closest('a, [role="button"], button')
        : null;
      if (!interactiveParent) continue;
      const norm = normalizeDiacritics(normalizeText(sp.textContent));
      if (norm && norm.length <= 30 && COMMERCIAL_CTA_SET.has(norm)) {
        return true;
      }
    }
    return false;
  }

  function extractPermalink(postRoot) {
    const links = postRoot.querySelectorAll('a[href]');
    for (const link of links) {
      if (isInsideNestedArticleOrComments(link, postRoot)) continue;
      const rawHref = link.getAttribute('href') || link.href || '';
      if (!rawHref || rawHref === '#' || rawHref.startsWith('javascript:')) continue;
      if (PERMALINK_PATH_RE.test(rawHref)) {
        const cleaned = cleanFacebookUrl(rawHref);
        if (cleaned) return cleaned;
      }
    }
    return '';
  }

  function extractImages(postRoot) {
    const imgs = postRoot.querySelectorAll('img');
    const imageAlts = [];
    const imageUrls = [];
    const seenUrls = new Set();
    const seenAlts = new Set();

    for (const img of imgs) {
      if (isInsideNestedArticleOrComments(img, postRoot)) continue;
      const src = img.getAttribute('src') || img.src || '';
      if (!src || src.startsWith('data:')) continue;
      if (src.includes('emoji.php') || src.includes('/rsrc.php/') || src.includes('static.xx.fbcdn')) {
        continue;
      }

      const w = Number(img.naturalWidth || img.width || img.getAttribute('width') || 0);
      const h = Number(img.naturalHeight || img.height || img.getAttribute('height') || 0);
      if ((w > 0 && w < 100) || (h > 0 && h < 100)) continue;

      if (!seenUrls.has(src)) {
        seenUrls.add(src);
        if (imageUrls.length < 2) {
          imageUrls.push(src);
        }
      }

      const alt = normalizeText(img.getAttribute('alt') || '');
      const altNorm = normalizeDiacritics(alt);
      if (alt && alt.length > 3 && !GENERIC_ALT_RE.test(altNorm) && !seenAlts.has(alt)) {
        seenAlts.add(alt);
        imageAlts.push(alt);
      }
    }

    // Video posts/reels/ads: use the poster frame so Vision can still analyze them.
    const videos = postRoot.querySelectorAll('video');
    for (const video of videos) {
      if (isInsideNestedArticleOrComments(video, postRoot)) continue;
      const poster = video.getAttribute('poster') || '';
      if (!poster || poster.startsWith('data:')) continue;
      if (poster.includes('/rsrc.php/') || poster.includes('static.xx.fbcdn')) continue;
      if (!seenUrls.has(poster)) {
        seenUrls.add(poster);
        if (imageUrls.length < 2) imageUrls.push(poster);
      }
    }

    return { imageAlts, imageUrls };
  }

  function detectAILabel(postRoot) {
    const AI_LABEL_EXACT = /^(continut ai|ai info|informatii ai|made with ai|creat cu ai|generat cu ai|ai-generated|generated with ai)$/;
    const AI_LABEL_PREFIX = /^(continut ai|ai info|informatii ai)(?:\s*[·•\-]\s*|\s+\d)/;

    const ariaNodes = postRoot.querySelectorAll('[aria-label]');
    let aChecked = 0;
    for (const node of ariaNodes) {
      if (isInsideDecoyBlock(node, postRoot) || isInsideNestedArticleOrComments(node, postRoot)) continue;
      if (aChecked > 120) break;
      aChecked += 1;
      const norm = normalizeDiacritics(normalizeText(node.getAttribute('aria-label') || ''));
      if (norm && norm.length <= 45 && (AI_LABEL_EXACT.test(norm) || AI_LABEL_PREFIX.test(norm))) {
        return true;
      }
    }

    const candidates = postRoot.querySelectorAll('a, span, div');
    let checked = 0;
    for (const node of candidates) {
      if (isInsideDecoyBlock(node, postRoot) || isInsideNestedArticleOrComments(node, postRoot)) continue;
      if (checked > 400) break;
      checked += 1;
      if (
        typeof node.closest === 'function' &&
        node.closest('[data-ad-preview="message"], [data-ad-comet-preview="message"], [data-ad-rendering-role="story_message"]')
      ) {
        continue;
      }
      if (node.children && node.children.length > 3) continue;
      const norm = normalizeDiacritics(normalizeText(node.textContent));
      if (norm && norm.length <= 40 && (AI_LABEL_EXACT.test(norm) || AI_LABEL_PREFIX.test(norm))) {
        return true;
      }
    }
    return false;
  }

  function detectFakeSeeMore(postRoot, extractedText = '') {
    const msgRoot =
      postRoot.querySelector(
        '[data-ad-preview="message"], [data-ad-comet-preview="message"], [data-ad-rendering-role="story_message"]'
      ) || postRoot;

    // Genuine Facebook truncation has a real interactive button ("Vezi mai mult" / "See more")
    const btns = msgRoot.querySelectorAll('[role="button"], button');
    for (const btn of btns) {
      if (isInsideDecoyBlock(btn, postRoot) || isInsideNestedArticleOrComments(btn, postRoot)) continue;
      const btnNorm = normalizeDiacritics(normalizeText(btn.textContent || ''));
      if (/^(vezi mai mult|see more|afiseaza mai mult|show more)$/.test(btnNorm)) {
        return false;
      }
    }

    const rawMsg =
      msgRoot !== postRoot ? normalizeText(msgRoot.textContent || '') : normalizeText(extractedText);
    const msgNorm = normalizeDiacritics(rawMsg);
    if (!msgNorm) return false;

    if (/(\.{2,3}|…)\s*(vezi mai mult|see more)\s*[.!?👇👉⬇]*$/i.test(msgNorm)) {
      return true;
    }

    if (/(?:^|[\n.!?👇👉⬇])\s*(vezi mai mult|see more)\s*[👇👉⬇]*$/i.test(msgNorm)) {
      return Boolean(postRoot.querySelector('a[href*="/photo"], a[href*="l.facebook.com"]'));
    }

    return false;
  }

  function extractImageAssetKey(url) {
    const cleanUrl = String(url || '').split('?')[0].trim();
    if (!cleanUrl) return '';
    const filename = cleanUrl.split('/').pop() || '';
    if (filename.length >= 16 && /\d+_\d+/.test(filename)) {
      return filename.toLowerCase();
    }
    return '';
  }

  function computeDedupKeys({ author = '', text = '', imageUrls = [] } = {}) {
    const keys = [];
    let firstAssetId = '';

    for (const url of (Array.isArray(imageUrls) ? imageUrls : [])) {
      const assetId = extractImageAssetKey(url);
      if (assetId) {
        firstAssetId = assetId;
        keys.push(`img:${assetId}`);
        break;
      }
    }

    const normText = normalizeDiacritics(normalizeText(text))
      .replace(/(?:\.\.\.|…)?\s*(vezi mai mult|see more)\s*$/i, '')
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (normText.length >= 45) {
      keys.push(`text:${fnv1a64Hex(normText.slice(0, 320))}`);
    }

    const normAuthor = normalizeDiacritics(normalizeText(author));
    if (!firstAssetId && normAuthor && normText.length >= 12) {
      keys.push(`author_text:${fnv1a64Hex(`${normAuthor}|${normText.slice(0, 200)}`)}`);
    }

    return keys;
  }

  function extractPost(postRoot) {
    if (!postRoot) return null;

    const { author, authorUrl, groupName } = extractHeaderInfo(postRoot);
    const text = extractText(postRoot);
    const linkPreview = extractLinkPreview(postRoot);
    const { imageAlts, imageUrls } = extractImages(postRoot);
    const isSponsored = detectSponsored(postRoot);
    const isLabeledAI = detectAILabel(postRoot);
    const isFakeSeeMore = detectFakeSeeMore(postRoot, text);
    const hasCommercialCTA = detectCommercialCTA(postRoot);
    const recSignals = detectRecommendationSignals(postRoot);
    const permalink = extractPermalink(postRoot);
    const dedupKeys = computeDedupKeys({ author, text, imageUrls });

    const hasSubstance =
      text.length >= 8 ||
      linkPreview.length >= 8 ||
      imageUrls.length > 0 ||
      isSponsored ||
      isLabeledAI ||
      isFakeSeeMore ||
      recSignals.isSuggestionWidget ||
      recSignals.isRecommended;

    if (!hasSubstance) {
      return null;
    }

    const isMarketplaceHint = MARKETPLACE_RE.test(`${text} ${linkPreview}`);
    const hashInput = [
      normalizeDiacritics(groupName),
      normalizeDiacritics(author),
      text.slice(0, 500).toLowerCase(),
      linkPreview.toLowerCase(),
      imageUrls[0] || '',
      isSponsored ? '1' : '0',
      isLabeledAI ? '1' : '0',
      isFakeSeeMore ? '1' : '0',
      recSignals.isSuggestionWidget ? recSignals.suggestionTitle : ''
    ].join('|');

    return {
      hash: fnv1a64Hex(hashInput),
      platform: 'facebook',
      groupName,
      author,
      authorUrl,
      text,
      linkPreview,
      imageAlts,
      imageUrls,
      permalink,
      isSponsored,
      isLabeledAI,
      isFakeSeeMore,
      hasCommercialCTA,
      isMarketplaceHint,
      dedupKeys,
      isSuggestionWidget: recSignals.isSuggestionWidget,
      suggestionTitle: recSignals.suggestionTitle,
      isRecommended: recSignals.isRecommended,
      isUnfollowed: recSignals.isUnfollowed
    };
  }

  const adapter = {
    name: 'facebook',
    findPostElements,
    extractPost,
    isLoadingSkeleton,
    isInsideMessagingUI,
    findNativeHideButton,
    cleanFacebookUrl,
    detectSponsored,
    detectAILabel,
    detectFakeSeeMore,
    computeDedupKeys,
    detectRecommendationSignals,
    detectCommercialCTA,
    normalizeDiacritics,
    fnv1a64Hex
  };

  globalScope.FBGBAdapters = globalScope.FBGBAdapters || {};
  globalScope.FBGBAdapters.facebook = adapter;
})(typeof globalThis !== 'undefined' ? globalThis : window);
