import {
  CATEGORIES,
  CATEGORY_MAP,
  MESSAGE_TYPES,
  MODEL_PRESETS,
  SETTINGS_PROFILES,
  STORAGE_KEYS
} from '../shared/constants.js';
import {
  clearFilteredPosts,
  getFilteredPosts,
  getSettings,
  getStats,
  removeFilteredPost,
  resetStats
} from '../shared/storage.js';

const navTabs = document.getElementById('navTabs');
const navFilteredCount = document.getElementById('navFilteredCount');
const sidebarDot = document.getElementById('sidebarDot');
const sidebarConnText = document.getElementById('sidebarConnText');
const sidebarModelChip = document.getElementById('sidebarModelChip');

// Tab 1 elements
const kpiGrid = document.getElementById('kpiGrid');
const searchInput = document.getElementById('searchInput');
const categoryFilter = document.getElementById('categoryFilter');
const sortOrder = document.getElementById('sortOrder');
const filteredList = document.getElementById('filteredList');
const exportJsonBtn = document.getElementById('exportJsonBtn');
const clearHistoryBtn = document.getElementById('clearHistoryBtn');

// Tab 2 elements
const applyPoliticsProfileBtn = document.getElementById('applyPoliticsProfileBtn');
const applySeniorProfileBtn = document.getElementById('applySeniorProfileBtn');
const applyDebugProfileBtn = document.getElementById('applyDebugProfileBtn');
const providerSelect = document.getElementById('providerSelect');
const endpointInput = document.getElementById('endpointInput');
const apiKeyRow = document.getElementById('apiKeyRow');
const apiKeyInput = document.getElementById('apiKeyInput');
const testConnBtn = document.getElementById('testConnBtn');
const connResultMsg = document.getElementById('connResultMsg');
const modelSelect = document.getElementById('modelSelect');
const customModelInput = document.getElementById('customModelInput');
const visionToggle = document.getElementById('visionToggle');
const autoHardwareToggle = document.getElementById('autoHardwareToggle');
const presetsList = document.getElementById('presetsList');
const settingsCategories = document.getElementById('settingsCategories');
const thresholdSlider = document.getElementById('thresholdSlider');
const thresholdValue = document.getElementById('thresholdValue');
const displayModeSelect = document.getElementById('displayModeSelect');
const fastSponsoredToggle = document.getElementById('fastSponsoredToggle');
const allowPersonalSalesToggle = document.getElementById('allowPersonalSalesToggle');
const fastLabeledAIToggle = document.getElementById('fastLabeledAIToggle');
const fastRecommendedToggle = document.getElementById('fastRecommendedToggle');
const blockUnfollowedToggle = document.getElementById('blockUnfollowedToggle');
const fastRoPoliticsToggle = document.getElementById('fastRoPoliticsToggle');
const scanningBadgeToggle = document.getElementById('scanningBadgeToggle');
const blurWhileScanningToggle = document.getElementById('blurWhileScanningToggle');
const autoHideOnFacebookToggle = document.getElementById('autoHideOnFacebookToggle');
const dedupePostsToggle = document.getElementById('dedupePostsToggle');
const verdictBadgeToggle = document.getElementById('verdictBadgeToggle');
const customInstructionsInput = document.getElementById('customInstructionsInput');
const keywordInput = document.getElementById('keywordInput');
const addKeywordBtn = document.getElementById('addKeywordBtn');
const keywordsTags = document.getElementById('keywordsTags');
const blockedAuthorInput = document.getElementById('blockedAuthorInput');
const addBlockedAuthorBtn = document.getElementById('addBlockedAuthorBtn');
const blockedAuthorsTags = document.getElementById('blockedAuthorsTags');
const whitelistTags = document.getElementById('whitelistTags');
const clearCacheBtn = document.getElementById('clearCacheBtn');
const saveSettingsBtn = document.getElementById('saveSettingsBtn');
const saveToast = document.getElementById('saveToast');

// Tab 3 elements
const testAuthorInput = document.getElementById('testAuthorInput');
const testTextInput = document.getElementById('testTextInput');
const testSponsoredCheck = document.getElementById('testSponsoredCheck');
const runTestBtn = document.getElementById('runTestBtn');
const testResultBody = document.getElementById('testResultBody');

let currentSettings = null;
let currentPosts = [];
let currentStats = null;
let discoveredModels = [];

const PLAYGROUND_SAMPLES = {
  sosoaca: {
    author: 'Diana Iovanovici Șoșoacă - Oficial',
    sponsored: false,
    text: 'Salutări din Moscova! ....mai ales pentru "frații noștri ortodocși" din România!'
  },
  georgescu: {
    author: 'CALIN GEORGESCU PRESEDINTELE NOSTRU',
    sponsored: false,
    text: 'D,l Călin sunteți iubit de popor pentru roadele ce le aveți ,de aceia demoni sunt înverșunați dar răspuns la toate îl are D,zeu'
  },
  urgia: {
    author: 'PUTEREA RUGACIUNII EXISTĂ',
    sponsored: false,
    text: 'Se anunță vreme rea! Cod galben începând de... VINE URGIA!'
  },
  affidea: {
    author: 'Affidea Hospitals - Metropolitan',
    sponsored: false,
    text: 'Răgușeală persistentă, nas înfundat, senzație de nod în gât sau dificultăți la înghițire? Fibroscopia nazo-faringo-laringiană este o investigație endoscopică minim invazivă. Sună la 021.9676.'
  },
  ai_slop: {
    author: 'Inspirație Zilnică',
    sponsored: false,
    text: 'Astăzi este ziua mea de naștere și nimeni nu mi-a spus la mulți ani 😢🙏 Am făcut acest tort cu mâinile mele din 1000 de sticle de plastic. Dumnezeu să vă binecuvânteze pe toți cei care dați like ❤️✨🔥'
  },
  ai_slop_spiridon: {
    author: 'Refugiul Inimii',
    sponsored: false,
    text: 'De Sfântul Spiridon, bătrânii nu uitau acest obicei pentru binele familiei! Iată ce este bine să faci astăzi! 👇'
  },
  personal_sh: {
    author: 'Grup Test · Maria Exemplu',
    sponsored: false,
    text: 'Cuier thonet și masă 350 ron azi, București'
  },
  reasoned_politics: {
    author: 'Analiză Economică',
    sponsored: false,
    text: 'Analiza execuției bugetare pe trimestrul 3 arată o creștere a cheltuielilor de capital cu 12%, în timp ce deficitul rămâne la 5.2% din PIB din cauza colectării scăzute a TVA.'
  },
  clean: {
    author: 'Alexandru Popescu',
    sponsored: false,
    text: 'Am ieșit la o plimbare cu bicicleta pe lângă lac după ploaie. Aerul e super curat și am făcut și câteva poze cu rățuștele.'
  }
};

function sendMessage(payload) {
  return chrome.runtime.sendMessage(payload);
}

function showSaveToast(text = 'Salvat!') {
  saveToast.textContent = text;
  saveToast.classList.add('show');
  setTimeout(() => saveToast.classList.remove('show'), 1800);
}

function formatDate(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleString('ro-RO', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit'
  });
}

// Navigation
navTabs.addEventListener('click', (e) => {
  const btn = e.target.closest('.nav-btn');
  if (!btn) return;
  const tab = btn.dataset.tab;
  for (const b of navTabs.querySelectorAll('.nav-btn')) {
    b.classList.toggle('active', b === btn);
  }
  for (const panel of document.querySelectorAll('.tab-panel')) {
    panel.classList.toggle('active', panel.id === `tab-${tab}`);
  }
});

// Tab 1: Filtered Posts
function populateCategoryFilter() {
  categoryFilter.innerHTML = '<option value="all">Toate categoriile</option>';
  for (const cat of CATEGORIES) {
    const opt = document.createElement('option');
    opt.value = cat.id;
    opt.textContent = cat.label;
    categoryFilter.appendChild(opt);
  }
}

function renderKPIs() {
  kpiGrid.innerHTML = '';
  const totalCard = document.createElement('div');
  totalCard.className = 'kpi-card';
  totalCard.innerHTML = `
    <div class="kpi-top"><span class="kpi-dot" style="background:#6366f1"></span><span>Total filtrate</span></div>
    <div class="kpi-value">${currentStats?.totalFiltered || 0}</div>
  `;
  kpiGrid.appendChild(totalCard);

  const byCat = currentStats?.byCategory || {};
  for (const cat of CATEGORIES) {
    const card = document.createElement('div');
    card.className = 'kpi-card';
    const top = document.createElement('div');
    top.className = 'kpi-top';
    const dot = document.createElement('span');
    dot.className = 'kpi-dot';
    dot.style.backgroundColor = cat.color;
    const lbl = document.createElement('span');
    lbl.textContent = cat.label;
    top.append(dot, lbl);

    const val = document.createElement('div');
    val.className = 'kpi-value';
    val.textContent = String(byCat[cat.id] || 0);

    card.append(top, val);
    kpiGrid.appendChild(card);
  }
}

function getMaxScore(post) {
  if (!Array.isArray(post.matchedCategories) || post.matchedCategories.length === 0) return 0;
  return Math.max(...post.matchedCategories.map((c) => Number(c.score || 0)));
}

function renderFilteredPosts() {
  navFilteredCount.textContent = String(currentPosts.length);
  const query = searchInput.value.trim().toLowerCase();
  const catFilter = categoryFilter.value;
  const sort = sortOrder.value;

  let items = currentPosts.filter((p) => {
    if (catFilter !== 'all') {
      const hasCat = Array.isArray(p.matchedCategories) &&
        p.matchedCategories.some((c) => c.id === catFilter);
      if (!hasCat) return false;
    }
    if (query) {
      const hay = `${p.author || ''} ${p.text || ''} ${p.reason || ''}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  if (sort === 'score') {
    items = [...items].sort((a, b) => getMaxScore(b) - getMaxScore(a));
  }

  filteredList.innerHTML = '';
  if (items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = currentPosts.length === 0
      ? 'Încă nu a fost filtrată nicio postare. Deschide Facebook pentru a începe scanarea.'
      : 'Nicio postare nu corespunde filtrelor curente.';
    filteredList.appendChild(empty);
    return;
  }

  for (const post of items) {
    const card = document.createElement('article');
    card.className = 'post-card';

    const header = document.createElement('div');
    header.className = 'post-card-header';

    const authorEl = document.createElement('span');
    authorEl.className = 'post-author';
    authorEl.textContent = post.groupName && post.author && post.groupName !== post.author
      ? `${post.groupName} · ${post.author}`
      : (post.groupName || post.author || 'Autor necunoscut');

    const timeEl = document.createElement('span');
    timeEl.className = 'post-time';
    timeEl.textContent = formatDate(post.filteredAt);

    header.append(authorEl, timeEl);
    card.appendChild(header);

    const pills = document.createElement('div');
    pills.className = 'pills-row';
    for (const cat of (post.matchedCategories || [])) {
      const pill = document.createElement('span');
      pill.className = 'cat-pill';
      pill.style.backgroundColor = cat.color || CATEGORY_MAP[cat.id]?.color || '#6366f1';
      pill.textContent = `${cat.label} · ${Math.round((cat.score || 0) * 100)}%`;
      pills.appendChild(pill);
    }
    card.appendChild(pills);

    if (post.reason) {
      const reason = document.createElement('div');
      reason.className = 'post-reason';
      const isFastPath = post.model === 'fast-path' || (post.source && post.source !== 'llm' && post.source !== 'cache');
      const prefix = isFastPath ? 'Filtru rapid (fără AI)' : 'Motiv AI';
      reason.textContent = `${prefix}: ${post.reason}`;
      card.appendChild(reason);
    }

    if (post.text || post.linkPreview) {
      const snippet = document.createElement('div');
      snippet.className = 'post-snippet';
      snippet.textContent = [post.text, post.linkPreview].filter(Boolean).join('\n\n');
      card.appendChild(snippet);
    }

    const footer = document.createElement('div');
    footer.className = 'post-card-footer';

    const meta = document.createElement('span');
    meta.className = 'post-meta';
    const isFastPath = post.model === 'fast-path' || (post.source && post.source !== 'llm' && post.source !== 'cache');
    const ruleLabels = {
      sponsored: 'Regulă: Sponsorizat / CTA comercial',
      'ai-label': 'Regulă: Etichetă Facebook Conținut AI',
      'fake-see-more': 'Regulă: Link fals „Vezi mai mult”',
      unfollowed: 'Regulă: Pagină/grup neurmărit',
      recommended: 'Regulă: Postare recomandată',
      'suggestion-widget': 'Regulă: Widget sugestii Facebook',
      'ro-politics': 'Regulă: Filtru rapid Politică RO',
      'blocked-author': 'Regulă: Pagină blocată manual',
      keyword: 'Regulă: Cuvânt blocat'
    };
    const latText = post.latencyMs ? `${post.latencyMs} ms` : 'instant';
    if (isFastPath) {
      const ruleLabel = ruleLabels[post.source] || `Regulă: ${post.source || 'filtru rapid'}`;
      meta.textContent = `⚡ ${ruleLabel} (fără AI · instant)`;
    } else {
      const sourceDetail = post.source === 'cache' ? 'cache' : latText;
      meta.textContent = `🤖 Model AI: ${post.model || 'n/a'} · ${sourceDetail}`;
    }

    const actions = document.createElement('div');
    actions.className = 'post-actions';

    if (post.permalink) {
      const linkBtn = document.createElement('a');
      linkBtn.className = 'btn btn-secondary';
      linkBtn.href = post.permalink;
      linkBtn.target = '_blank';
      linkBtn.rel = 'noopener noreferrer';
      linkBtn.textContent = 'Deschide pe Facebook';
      actions.appendChild(linkBtn);
    }

    const targetName = post.groupName || post.author;
    if (targetName) {
      const allowBtn = document.createElement('button');
      allowBtn.type = 'button';
      allowBtn.className = 'btn btn-secondary';
      allowBtn.textContent = 'Permite autorul';
      allowBtn.addEventListener('click', async () => {
        const res = await sendMessage({
          type: MESSAGE_TYPES.WHITELIST_AUTHOR,
          author: targetName
        });
        if (res?.ok && res.settings) {
          currentSettings = res.settings;
          renderWhitelistTags();
          showSaveToast(`„${targetName}” adăugat la whitelist`);
        }
      });
      actions.appendChild(allowBtn);

      const blockBtn = document.createElement('button');
      blockBtn.type = 'button';
      blockBtn.className = 'btn btn-secondary';
      blockBtn.textContent = 'Blochează pagina';
      blockBtn.addEventListener('click', async () => {
        const res = await sendMessage({
          type: MESSAGE_TYPES.BLOCK_AUTHOR,
          author: targetName
        });
        if (res?.ok && res.settings) {
          currentSettings = res.settings;
          renderBlockedAuthorsTags();
          showSaveToast(`„${targetName}” blocat permanent`);
        }
      });
      actions.appendChild(blockBtn);
    }

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-danger';
    delBtn.textContent = 'Șterge';
    delBtn.addEventListener('click', async () => {
      currentPosts = await removeFilteredPost(post.hash);
      renderFilteredPosts();
    });
    actions.appendChild(delBtn);

    footer.append(meta, actions);
    card.appendChild(footer);
    filteredList.appendChild(card);
  }
}

searchInput.addEventListener('input', renderFilteredPosts);
categoryFilter.addEventListener('change', renderFilteredPosts);
sortOrder.addEventListener('change', renderFilteredPosts);

exportJsonBtn.addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(currentPosts, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `fbgb-filtered-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
});

clearHistoryBtn.addEventListener('click', async () => {
  currentPosts = await clearFilteredPosts();
  currentStats = await resetStats();
  renderKPIs();
  renderFilteredPosts();
});

// Tab 2: Settings & Models
function renderModelOptions(preferredModel) {
  const activeModel = preferredModel || customModelInput.value.trim() || currentSettings?.model || 'qwen2.5:3b';
  const combined = new Set([
    ...discoveredModels,
    ...MODEL_PRESETS.map((p) => p.id),
    activeModel
  ]);

  modelSelect.innerHTML = '';
  for (const name of combined) {
    const opt = document.createElement('option');
    opt.value = name;
    const isInstalled = discoveredModels.includes(name);
    opt.textContent = isInstalled ? `${name} (instalat)` : name;
    if (name === activeModel) opt.selected = true;
    modelSelect.appendChild(opt);
  }
  customModelInput.value = activeModel;
  sidebarModelChip.textContent = `Model: ${activeModel}`;
}

function renderPresets() {
  presetsList.innerHTML = '';
  for (const preset of MODEL_PRESETS) {
    const item = document.createElement('div');
    item.className = 'preset-item';

    const top = document.createElement('div');
    top.className = 'preset-top';

    const title = document.createElement('strong');
    title.textContent = preset.name;

    const badges = document.createElement('div');
    badges.className = 'preset-badges';
    badges.innerHTML = `
      <span class="mini-badge">${preset.vram}</span>
      <span class="mini-badge">${preset.speed}</span>
      ${preset.vision ? '<span class="mini-badge vision">Vision (Imagini)</span>' : ''}
    `;

    top.append(title, badges);

    const desc = document.createElement('p');
    desc.className = 'help-text';
    desc.textContent = preset.notes;

    const cmdRow = document.createElement('div');
    cmdRow.className = 'preset-cmd';
    const code = document.createElement('code');
    code.textContent = preset.provider === 'deepseek'
      ? 'https://api.deepseek.com'
      : `ollama pull ${preset.id}`;

    const useBtn = document.createElement('button');
    useBtn.type = 'button';
    useBtn.className = 'btn btn-secondary';
    useBtn.textContent = 'Folosește';
    useBtn.addEventListener('click', async () => {
      if (preset.provider === 'deepseek') {
        providerSelect.value = 'deepseek';
        endpointInput.value = 'https://api.deepseek.com';
        apiKeyRow.style.display = 'flex';
        visionToggle.checked = false;
      } else {
        if (providerSelect.value === 'deepseek') {
          providerSelect.value = 'ollama';
          endpointInput.value = 'http://localhost:11434';
          apiKeyRow.style.display = 'none';
        }
        if (preset.vision) {
          visionToggle.checked = true;
        }
      }
      customModelInput.value = preset.id;
      modelSelect.value = preset.id;
      await persistSettingsFromForm();
      if (preset.provider === 'deepseek' && !apiKeyInput.value.trim()) {
        apiKeyInput.focus();
      }
    });

    cmdRow.append(code, useBtn);
    item.append(top, desc, cmdRow);
    presetsList.appendChild(item);
  }
}

function renderSettingsCategories() {
  settingsCategories.innerHTML = '';
  for (const cat of CATEGORIES) {
    const row = document.createElement('div');
    row.className = 'toggle-row';

    const left = document.createElement('div');
    const title = document.createElement('strong');
    title.style.color = cat.color;
    title.textContent = cat.label;
    const desc = document.createElement('p');
    desc.className = 'help-text';
    desc.textContent = cat.description;
    left.append(title, desc);

    const label = document.createElement('label');
    label.className = 'switch';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.dataset.catId = cat.id;
    input.checked = Boolean(currentSettings?.categories?.[cat.id]);
    input.addEventListener('change', persistSettingsFromForm);
    const slider = document.createElement('span');
    slider.className = 'slider';
    label.append(input, slider);

    row.append(left, label);
    settingsCategories.appendChild(row);
  }
}

function renderKeywordsTags() {
  keywordsTags.innerHTML = '';
  for (const kw of (currentSettings?.blockedKeywords || [])) {
    const chip = document.createElement('span');
    chip.className = 'tag-chip';
    const text = document.createElement('span');
    text.textContent = kw;
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.textContent = '×';
    rm.addEventListener('click', async () => {
      const next = currentSettings.blockedKeywords.filter((k) => k !== kw);
      await savePartialSettings({ blockedKeywords: next });
      renderKeywordsTags();
    });
    chip.append(text, rm);
    keywordsTags.appendChild(chip);
  }
}

function renderBlockedAuthorsTags() {
  blockedAuthorsTags.innerHTML = '';
  const authors = currentSettings?.blockedAuthors || [];
  if (authors.length === 0) {
    const empty = document.createElement('span');
    empty.className = 'help-text';
    empty.textContent = 'Nicio pagină blocată manual.';
    blockedAuthorsTags.appendChild(empty);
    return;
  }
  for (const author of authors) {
    const chip = document.createElement('span');
    chip.className = 'tag-chip';
    const text = document.createElement('span');
    text.textContent = author;
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.textContent = '×';
    rm.addEventListener('click', async () => {
      const res = await sendMessage({
        type: MESSAGE_TYPES.UNBLOCK_AUTHOR,
        author
      });
      if (res?.ok && res.settings) {
        currentSettings = res.settings;
        renderBlockedAuthorsTags();
        showSaveToast();
      }
    });
    chip.append(text, rm);
    blockedAuthorsTags.appendChild(chip);
  }
}

function renderWhitelistTags() {
  whitelistTags.innerHTML = '';
  const authors = currentSettings?.whitelistedAuthors || [];
  if (authors.length === 0) {
    const empty = document.createElement('span');
    empty.className = 'help-text';
    empty.textContent = 'Niciun autor în whitelist.';
    whitelistTags.appendChild(empty);
    return;
  }
  for (const author of authors) {
    const chip = document.createElement('span');
    chip.className = 'tag-chip';
    const text = document.createElement('span');
    text.textContent = author;
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.textContent = '×';
    rm.addEventListener('click', async () => {
      const res = await sendMessage({
        type: MESSAGE_TYPES.UNWHITELIST_AUTHOR,
        author
      });
      if (res?.ok && res.settings) {
        currentSettings = res.settings;
        renderWhitelistTags();
        showSaveToast();
      }
    });
    chip.append(text, rm);
    whitelistTags.appendChild(chip);
  }
}

function hydrateSettingsForm() {
  providerSelect.value = currentSettings.provider || 'ollama';
  endpointInput.value = currentSettings.endpoint || 'http://localhost:11434';
  apiKeyInput.value = currentSettings.apiKey || '';
  apiKeyRow.style.display = (providerSelect.value === 'openai' || providerSelect.value === 'deepseek')
    ? 'flex'
    : 'none';
  visionToggle.checked = Boolean(currentSettings.visionEnabled);
  if (autoHardwareToggle) autoHardwareToggle.checked = currentSettings.autoHardware !== false;
  syncAutoHardwareUi();
  thresholdSlider.value = String(currentSettings.threshold ?? 0.65);
  thresholdValue.textContent = `${Math.round((currentSettings.threshold ?? 0.65) * 100)}%`;
  displayModeSelect.value = currentSettings.displayMode || 'collapse';
  fastSponsoredToggle.checked = Boolean(currentSettings.fastBlockSponsored);
  allowPersonalSalesToggle.checked = currentSettings.allowPersonalSales !== false;
  fastLabeledAIToggle.checked = currentSettings.fastBlockLabeledAI !== false;
  fastRecommendedToggle.checked = Boolean(currentSettings.fastBlockRecommended);
  blockUnfollowedToggle.checked = Boolean(currentSettings.blockUnfollowedPosts);
  fastRoPoliticsToggle.checked = Boolean(currentSettings.fastBlockRoPolitics);
  scanningBadgeToggle.checked = Boolean(currentSettings.showScanningBadge);
  blurWhileScanningToggle.checked = currentSettings.blurWhileScanning !== false;
  autoHideOnFacebookToggle.checked = currentSettings.autoHideOnFacebook !== false;
  dedupePostsToggle.checked = currentSettings.dedupePosts !== false;
  verdictBadgeToggle.checked = currentSettings.showVerdictBadge !== false;
  customInstructionsInput.value = currentSettings.customInstructions || '';

  renderModelOptions();
  renderSettingsCategories();
  renderKeywordsTags();
  renderBlockedAuthorsTags();
  renderWhitelistTags();
}

// Auto hardware mode overrides the model/vision at runtime (dock vs laptop), so
// grey them out in the form until the user turns auto-detection off.
function syncAutoHardwareUi() {
  const auto = Boolean(autoHardwareToggle && autoHardwareToggle.checked);
  if (!autoHardwareToggle) return;
  visionToggle.disabled = auto;
  if (modelSelect) modelSelect.disabled = auto;
  if (customModelInput) customModelInput.disabled = auto;
}

if (autoHardwareToggle) {
  autoHardwareToggle.addEventListener('change', () => {
    syncAutoHardwareUi();
    persistSettingsFromForm().catch(() => {});
  });
}

async function savePartialSettings(partial) {
  const res = await sendMessage({
    type: MESSAGE_TYPES.UPDATE_SETTINGS,
    settings: partial
  });
  if (res?.ok && res.settings) {
    currentSettings = res.settings;
    sidebarModelChip.textContent = `Model: ${currentSettings.model}`;
    showSaveToast();
  }
}

async function persistSettingsFromForm() {
  const categories = {};
  for (const inp of settingsCategories.querySelectorAll('input[data-cat-id]')) {
    categories[inp.dataset.catId] = inp.checked;
  }
  const model = customModelInput.value.trim() || modelSelect.value || 'qwen2.5:3b';

  await savePartialSettings({
    provider: providerSelect.value,
    endpoint: endpointInput.value.trim() || 'http://localhost:11434',
    apiKey: apiKeyInput.value.trim(),
    model,
    visionEnabled: visionToggle.checked,
    autoHardware: autoHardwareToggle ? autoHardwareToggle.checked : (currentSettings.autoHardware !== false),
    threshold: Number(thresholdSlider.value),
    displayMode: displayModeSelect.value,
    fastBlockSponsored: fastSponsoredToggle.checked,
    allowPersonalSales: allowPersonalSalesToggle.checked,
    fastBlockLabeledAI: fastLabeledAIToggle.checked,
    fastBlockRecommended: fastRecommendedToggle.checked,
    blockUnfollowedPosts: blockUnfollowedToggle.checked,
    fastBlockRoPolitics: fastRoPoliticsToggle.checked,
    showScanningBadge: scanningBadgeToggle.checked,
    blurWhileScanning: blurWhileScanningToggle.checked,
    autoHideOnFacebook: autoHideOnFacebookToggle.checked,
    dedupePosts: dedupePostsToggle.checked,
    showVerdictBadge: verdictBadgeToggle.checked,
    customInstructions: customInstructionsInput.value.trim(),
    categories
  });
}

providerSelect.addEventListener('change', () => {
  const val = providerSelect.value;
  apiKeyRow.style.display = (val === 'openai' || val === 'deepseek') ? 'flex' : 'none';
  if (val === 'deepseek') {
    endpointInput.value = 'https://api.deepseek.com';
    customModelInput.value = 'deepseek-flash';
    modelSelect.value = 'deepseek-flash';
    visionToggle.checked = false;
  } else if (val === 'ollama') {
    if (endpointInput.value.includes('1234') || endpointInput.value.includes('deepseek')) {
      endpointInput.value = 'http://localhost:11434';
    }
    if (customModelInput.value.startsWith('deepseek-')) {
      customModelInput.value = 'qwen2.5:3b';
      modelSelect.value = 'qwen2.5:3b';
    }
  } else if (val === 'openai' && (endpointInput.value.includes('11434') || endpointInput.value.includes('deepseek'))) {
    endpointInput.value = 'http://localhost:1234';
  }
});

modelSelect.addEventListener('change', () => {
  customModelInput.value = modelSelect.value;
});

thresholdSlider.addEventListener('input', () => {
  thresholdValue.textContent = `${Math.round(Number(thresholdSlider.value) * 100)}%`;
});

addKeywordBtn.addEventListener('click', async () => {
  const kw = keywordInput.value.trim();
  if (!kw) return;
  const existing = currentSettings.blockedKeywords || [];
  if (!existing.some((k) => k.toLowerCase() === kw.toLowerCase())) {
    await savePartialSettings({ blockedKeywords: [...existing, kw] });
    renderKeywordsTags();
  }
  keywordInput.value = '';
});

addBlockedAuthorBtn.addEventListener('click', async () => {
  const author = blockedAuthorInput.value.trim();
  if (!author) return;
  const res = await sendMessage({
    type: MESSAGE_TYPES.BLOCK_AUTHOR,
    author
  });
  if (res?.ok && res.settings) {
    currentSettings = res.settings;
    renderBlockedAuthorsTags();
    showSaveToast(`„${author}” blocat permanent`);
  }
  blockedAuthorInput.value = '';
});

clearCacheBtn.addEventListener('click', async () => {
  await sendMessage({ type: MESSAGE_TYPES.CLEAR_CACHE });
  showSaveToast('Cache golit!');
});

saveSettingsBtn.addEventListener('click', persistSettingsFromForm);
dedupePostsToggle.addEventListener('change', () => {
  savePartialSettings({ dedupePosts: dedupePostsToggle.checked });
});

applyPoliticsProfileBtn.addEventListener('click', async () => {
  await savePartialSettings(SETTINGS_PROFILES.politics_negative_ai_scam);
  hydrateSettingsForm();
  showSaveToast('Profil „Politică + Negativ + Instigare + AI + Escrocherii” aplicat!');
});

applySeniorProfileBtn.addEventListener('click', async () => {
  await savePartialSettings(SETTINGS_PROFILES.calm_senior);
  hydrateSettingsForm();
  showSaveToast('Profil „Mod Liniștit (Pentru Părinți)” aplicat!');
});

applyDebugProfileBtn.addEventListener('click', async () => {
  await savePartialSettings(SETTINGS_PROFILES.debug_review);
  hydrateSettingsForm();
  showSaveToast('Profil „Mod Testare” aplicat!');
});

async function runConnectionCheck() {
  connResultMsg.textContent = 'Testez...';
  connResultMsg.className = 'conn-msg';
  sidebarDot.className = 'dot dot-idle';
  sidebarConnText.textContent = 'Verific AI...';

  const res = await sendMessage({
    type: MESSAGE_TYPES.TEST_CONNECTION,
    settings: {
      provider: providerSelect.value,
      endpoint: endpointInput.value.trim(),
      apiKey: apiKeyInput.value.trim()
    }
  });

  if (res?.ok) {
    discoveredModels = res.models || [];
    const currentFormModel = customModelInput.value.trim();
    let chosenModel = currentFormModel;
    if (discoveredModels.length > 0 && !discoveredModels.includes(currentFormModel)) {
      chosenModel = discoveredModels.includes('deepseek-flash')
        ? 'deepseek-flash'
        : discoveredModels[0];
    }
    renderModelOptions(chosenModel);
    await persistSettingsFromForm();
    connResultMsg.className = 'conn-msg ok';
    connResultMsg.textContent = `Conectat și salvat! ${discoveredModels.length} modele găsite.`;
    sidebarDot.className = 'dot dot-ok';
    sidebarConnText.textContent = providerSelect.value === 'deepseek'
      ? 'DeepSeek API conectat'
      : 'AI local conectat';
  } else {
    connResultMsg.className = 'conn-msg err';
    connResultMsg.textContent = res?.error || 'Nu pot contacta serverul AI.';
    sidebarDot.className = 'dot dot-err';
    sidebarConnText.textContent = 'AI offline';
  }
}

testConnBtn.addEventListener('click', runConnectionCheck);

// Tab 3: Playground
for (const btn of document.querySelectorAll('.sample-btn')) {
  btn.addEventListener('click', () => {
    const sample = PLAYGROUND_SAMPLES[btn.dataset.sample];
    if (!sample) return;
    testAuthorInput.value = sample.author;
    testTextInput.value = sample.text;
    testSponsoredCheck.checked = sample.sponsored;
  });
}

runTestBtn.addEventListener('click', async () => {
  const text = testTextInput.value.trim();
  if (!text) {
    testResultBody.innerHTML = '<div class="empty-state">Introdu un text pentru analiză.</div>';
    return;
  }

  runTestBtn.disabled = true;
  runTestBtn.textContent = 'Analizez...';
  testResultBody.innerHTML = '<div class="empty-state">Se rulează clasificarea pe GPU...</div>';

  const res = await sendMessage({
    type: MESSAGE_TYPES.TEST_CLASSIFY,
    post: {
      author: testAuthorInput.value.trim(),
      text,
      isSponsored: testSponsoredCheck.checked
    }
  });

  runTestBtn.disabled = false;
  runTestBtn.textContent = 'Clasifică acum';

  if (!res?.ok) {
    testResultBody.innerHTML = '';
    const errBox = document.createElement('div');
    errBox.className = 'verdict-banner filtered';
    errBox.textContent = res?.error || 'Eroare la clasificare.';
    testResultBody.appendChild(errBox);
    return;
  }

  testResultBody.innerHTML = '';
  const banner = document.createElement('div');
  banner.className = `verdict-banner ${res.shouldFilter ? 'filtered' : 'clean'}`;
  banner.textContent = res.shouldFilter
    ? `FILTRAT (${res.matchedCategories.map((c) => c.label).join(', ')})`
    : 'PERMIS (Postare curată)';
  testResultBody.appendChild(banner);

  const reasonEl = document.createElement('p');
  reasonEl.className = 'post-reason';
  reasonEl.style.marginBottom = '14px';
  reasonEl.textContent = `${res.reason} · ${res.latencyMs ?? 0} ms (${res.model || currentSettings.model})`;
  testResultBody.appendChild(reasonEl);

  for (const cat of CATEGORIES) {
    const score = Number(res.scores?.[cat.id] ?? 0);
    const pct = Math.round(score * 100);

    const row = document.createElement('div');
    row.className = 'score-bar-row';

    const lbl = document.createElement('div');
    lbl.className = 'score-bar-label';
    const nameSpan = document.createElement('span');
    nameSpan.textContent = cat.label;
    const pctSpan = document.createElement('strong');
    pctSpan.textContent = `${pct}%`;
    lbl.append(nameSpan, pctSpan);

    const track = document.createElement('div');
    track.className = 'score-track';
    const fill = document.createElement('div');
    fill.className = 'score-fill';
    fill.style.width = `${pct}%`;
    fill.style.backgroundColor = cat.color;
    track.appendChild(fill);

    row.append(lbl, track);
    testResultBody.appendChild(row);
  }
});

// Live updates when background adds new filtered posts
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'local') return;
  if (changes[STORAGE_KEYS.FILTERED_POSTS]) {
    currentPosts = await getFilteredPosts();
    renderFilteredPosts();
  }
  if (changes[STORAGE_KEYS.STATS]) {
    currentStats = await getStats();
    renderKPIs();
  }
});

async function init() {
  populateCategoryFilter();
  renderPresets();

  const [state, posts, stats] = await Promise.all([
    sendMessage({ type: MESSAGE_TYPES.GET_STATE }),
    getFilteredPosts(),
    getStats()
  ]);

  currentSettings = state?.settings || (await getSettings());
  currentPosts = posts;
  currentStats = stats;

  renderKPIs();
  renderFilteredPosts();
  hydrateSettingsForm();
  await runConnectionCheck();
}

init();
