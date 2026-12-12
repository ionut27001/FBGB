import { CATEGORIES, MESSAGE_TYPES } from '../shared/constants.js';

const masterToggle = document.getElementById('masterToggle');
const statusDot = document.getElementById('statusDot');
const statusText = document.getElementById('statusText');
const statusBar = document.getElementById('statusBar');
const refreshConnBtn = document.getElementById('refreshConnBtn');
const tabStatusText = document.getElementById('tabStatusText');
const rescanBtn = document.getElementById('rescanBtn');
const categoryList = document.getElementById('categoryList');
const displayModeGroup = document.getElementById('displayModeGroup');
const todayCount = document.getElementById('todayCount');
const totalCount = document.getElementById('totalCount');
const openDashboardBtn = document.getElementById('openDashboardBtn');

let currentSettings = null;
let currentStats = null;

function sendMessage(payload) {
  return chrome.runtime.sendMessage(payload);
}

function renderCategories() {
  categoryList.innerHTML = '';
  const enabledCats = currentSettings?.categories || {};
  const byCat = currentStats?.byCategory || {};

  for (const cat of CATEGORIES) {
    const row = document.createElement('div');
    row.className = 'category-row';

    const info = document.createElement('div');
    info.className = 'cat-info';

    const swatch = document.createElement('span');
    swatch.className = 'cat-swatch';
    swatch.style.backgroundColor = cat.color;
    info.appendChild(swatch);

    const name = document.createElement('span');
    name.className = 'cat-name';
    name.textContent = cat.label;
    info.appendChild(name);

    const right = document.createElement('div');
    right.className = 'cat-right';

    const count = document.createElement('span');
    count.className = 'cat-count';
    count.textContent = String(byCat[cat.id] || 0);
    right.appendChild(count);

    const label = document.createElement('label');
    label.className = 'switch small';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = Boolean(enabledCats[cat.id]);
    input.addEventListener('change', async () => {
      const res = await sendMessage({
        type: MESSAGE_TYPES.UPDATE_SETTINGS,
        settings: {
          categories: {
            ...currentSettings.categories,
            [cat.id]: input.checked
          }
        }
      });
      if (res?.ok && res.settings) {
        currentSettings = res.settings;
      }
    });
    const slider = document.createElement('span');
    slider.className = 'slider';
    label.appendChild(input);
    label.appendChild(slider);
    right.appendChild(label);

    row.appendChild(info);
    row.appendChild(right);
    categoryList.appendChild(row);
  }
}

function renderDisplayMode() {
  const mode = currentSettings?.displayMode || 'collapse';
  const buttons = displayModeGroup.querySelectorAll('.seg-btn');
  for (const btn of buttons) {
    btn.classList.toggle('active', btn.dataset.mode === mode);
  }
}

function renderState() {
  masterToggle.checked = Boolean(currentSettings?.enabled);
  categoryList.classList.toggle('disabled-area', !currentSettings?.enabled);
  todayCount.textContent = String(currentStats?.todayFiltered || 0);
  totalCount.textContent = String(currentStats?.totalFiltered || 0);
  renderCategories();
  renderDisplayMode();
}

async function checkConnection() {
  statusDot.className = 'dot dot-idle';
  statusText.textContent = `Verific ${currentSettings?.model || 'AI'}...`;
  statusBar.title = '';

  const res = await sendMessage({ type: MESSAGE_TYPES.TEST_CONNECTION });
  if (res?.ok) {
    const modelLoaded = res.models?.some((m) => m === currentSettings?.model || m.startsWith(`${currentSettings?.model}:`));
    statusDot.className = 'dot dot-ok';
    statusText.textContent = modelLoaded
      ? `Conectat · ${currentSettings.model}`
      : `Conectat · ${currentSettings.model} (verifică pull)`;
    statusBar.title = `Modele disponibile: ${(res.models || []).join(', ') || 'niciunul'}`;
  } else {
    statusDot.className = 'dot dot-err';
    if (res?.errorCode === 'CORS_BLOCKED') {
      statusText.textContent = 'Eroare 403 CORS la Ollama';
    } else if (res?.errorCode === 'AUTH_ERROR') {
      statusText.textContent = 'Cheie API invalidă / lipsă (401)';
    } else if (res?.errorCode === 'INSUFFICIENT_BALANCE') {
      statusText.textContent = 'Sold API insuficient (402)';
    } else {
      statusText.textContent = currentSettings?.provider === 'deepseek'
        ? 'DeepSeek API indisponibil'
        : 'AI offline — pornește Ollama';
    }
    statusBar.title = res?.error || 'Serverul AI nu răspunde.';
  }
}

masterToggle.addEventListener('change', async () => {
  const res = await sendMessage({
    type: MESSAGE_TYPES.UPDATE_SETTINGS,
    settings: { enabled: masterToggle.checked }
  });
  if (res?.ok && res.settings) {
    currentSettings = res.settings;
    renderState();
  }
});

displayModeGroup.addEventListener('click', async (e) => {
  const btn = e.target.closest('.seg-btn');
  if (!btn) return;
  const mode = btn.dataset.mode;
  const res = await sendMessage({
    type: MESSAGE_TYPES.UPDATE_SETTINGS,
    settings: { displayMode: mode }
  });
  if (res?.ok && res.settings) {
    currentSettings = res.settings;
    renderDisplayMode();
  }
});

refreshConnBtn.addEventListener('click', () => {
  checkConnection();
});

async function getActiveFacebookTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = tabs?.[0];
  if (!tab || !tab.url || !tab.url.includes('facebook.com')) {
    return null;
  }
  return tab;
}

function updateTabStatusUI(info) {
  if (!info) {
    tabStatusText.textContent = 'Deschide facebook.com pentru filtrare';
    rescanBtn.disabled = true;
    return;
  }
  rescanBtn.disabled = false;
  const found = info.foundPosts ?? info.trackedCount ?? 0;
  const analyzed = info.analyzedPosts ?? 0;
  const filtered = info.filteredPosts ?? 0;
  tabStatusText.textContent = `FB: ${found} postări · ${analyzed} analizate · ${filtered} filtrate`;
}

async function checkActiveTabStatus(autoInject = true) {
  const tab = await getActiveFacebookTab();
  if (!tab) {
    updateTabStatusUI(null);
    return;
  }
  try {
    const ping = await chrome.tabs.sendMessage(tab.id, { type: MESSAGE_TYPES.PING_CONTENT });
    if (ping?.ok) {
      updateTabStatusUI(ping);
      return;
    }
  } catch {
    // Content script not yet injected into pre-existing tab
  }

  if (autoInject) {
    tabStatusText.textContent = 'Injectez în tab-ul Facebook...';
    const res = await sendMessage({ type: MESSAGE_TYPES.ENSURE_INJECTED, tabId: tab.id });
    if (res?.ok) {
      updateTabStatusUI(res);
      return;
    }
  }
  tabStatusText.textContent = 'Reîncarcă pagina Facebook (F5)';
  rescanBtn.disabled = false;
}

rescanBtn.addEventListener('click', async () => {
  const tab = await getActiveFacebookTab();
  if (!tab) return;
  rescanBtn.disabled = true;
  tabStatusText.textContent = 'Scanez feed-ul...';
  const res = await sendMessage({ type: MESSAGE_TYPES.ENSURE_INJECTED, tabId: tab.id });
  if (res?.ok) {
    updateTabStatusUI(res);
  }
  const state = await sendMessage({ type: MESSAGE_TYPES.GET_STATE });
  if (state?.ok) {
    currentSettings = state.settings;
    currentStats = state.stats;
    renderState();
  }
  rescanBtn.disabled = false;
});

openDashboardBtn.addEventListener('click', async () => {
  await sendMessage({ type: MESSAGE_TYPES.OPEN_DASHBOARD });
  window.close();
});

async function init() {
  const state = await sendMessage({ type: MESSAGE_TYPES.GET_STATE });
  if (state?.ok) {
    currentSettings = state.settings;
    currentStats = state.stats;
    renderState();
    await Promise.all([checkConnection(), checkActiveTabStatus(true)]);
  }
}

init();
