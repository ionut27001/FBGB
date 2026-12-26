export const CATEGORIES = [
  {
    id: 'hate',
    label: 'Instigare la ură',
    shortLabel: 'Ură',
    description: 'Rasism, xenofobie, homofobie, insulte, hărțuire, dezumanizare sau incitare la violență.',
    color: '#ef4444'
  },
  {
    id: 'negativity',
    label: 'Sentimente negative',
    shortLabel: 'Negativ',
    description: 'Rage-bait, panică/clickbait senzaționalist („VINE URGIA!”), pesimism toxic, scandal sau spam emoțional.',
    color: '#f97316'
  },
  {
    id: 'politics',
    label: 'Politică & Propagandă',
    shortLabel: 'Politică',
    description: 'Propagandă politică, cult al personalității, sloganuri și atacuri politice fără substanță sau raționament real.',
    color: '#8b5cf6'
  },
  {
    id: 'ai_slop',
    label: 'Conținut generat cu AI',
    shortLabel: 'AI Slop',
    description: 'Texte tipic ChatGPT/LLM, povești inventate emotive sau imagini sintetice/AI slop.',
    color: '#06b6d4'
  },
  {
    id: 'sales',
    label: 'Vânzări & Reclame',
    shortLabel: 'Vânzări',
    description: 'Postări sponsorizate, servicii comerciale, clinici/firme promoționale, anunțuri de vânzare, linkuri afiliate.',
    color: '#eab308'
  },
  {
    id: 'recommended',
    label: 'Pagini & Grupuri recomandate',
    shortLabel: 'Recomandat',
    description: 'Sugestii de grupuri, pagini recomandate, postări neurmărite (Urmărește / Înscrie-te) și carusele Facebook.',
    color: '#ec4899'
  },
  {
    id: 'scams_pseudoscience',
    label: 'Escrocherii & Leacuri false',
    shortLabel: 'Escrocherii',
    description: 'Tratamente-minune false, suplimente dubioase, concursuri/premii false, scheme financiare, ezoterism/pseudo-știință (păstrează medicii reali).',
    color: '#f43f5e'
  },
  {
    id: 'clickbait_manipulation',
    label: 'Clickbait & Manipulare emoțională',
    shortLabel: 'Clickbait',
    description: '„Scrie AMIN”, „Distribuie dacă ai suflet”, superstiții momeală („ce să faci azi pentru spor”), povești lacrimogene false.',
    color: '#a855f7'
  }
];

export const CATEGORY_IDS = CATEGORIES.map((c) => c.id);

export const CATEGORY_MAP = Object.fromEntries(
  CATEGORIES.map((c) => [c.id, c])
);

export const MODEL_PRESETS = [
  {
    id: 'deepseek-flash',
    name: 'DeepSeek Flash (Cloud API — ultra-rapid & precis)',
    vram: 'Cloud API (0 VRAM)',
    vision: false,
    speed: 'Ultra-rapid (×4 paralel)',
    provider: 'deepseek',
    notes: 'Recomandat pentru filtrare rapidă în timp real pe limba română, sarcasm, propagandă și AI slop.'
  },
  {
    id: 'deepseek-v4-pro',
    name: 'DeepSeek V4 Pro (Cloud API — acuratețe maximă)',
    vram: 'Cloud API (0 VRAM)',
    vision: false,
    speed: 'Rapid (×4 paralel)',
    provider: 'deepseek',
    notes: 'Rationament aprofundat pentru nuanțe subtile, pseudostiință și manipulare.'
  },
  {
    id: 'qwen2.5:3b',
    name: 'Qwen 2.5 3B (Recomandat)',
    vram: '~1.9 GB VRAM',
    vision: false,
    speed: 'Foarte rapid',
    notes: 'Ideal pentru RTX 3050 Ti (4 GB). Bun la română + engleză și JSON stabil.'
  },
  {
    id: 'gemma3:4b',
    name: 'Gemma 3 4B (Multimodal)',
    vram: '~3.3 GB VRAM',
    vision: true,
    speed: 'Rapid',
    notes: 'Suportă și analiza imaginilor (citește banere tip „VINE URGIA!” / AI slop vizual). Foarte bun pe română.'
  },
  {
    id: 'qwen3:4b',
    name: 'Qwen 3 4B',
    vram: '~2.6 GB VRAM',
    vision: false,
    speed: 'Mediu-Rapid',
    notes: 'Acuratețe ridicată la clasificare nuanțată (rulează cu think: false).'
  },
  {
    id: 'llama3.2:3b',
    name: 'Llama 3.2 3B',
    vram: '~2.0 GB VRAM',
    vision: false,
    speed: 'Foarte rapid',
    notes: 'Ușor și rapid, bun mai ales pentru postări în engleză.'
  },
  {
    id: 'qwen2.5vl:3b',
    name: 'Qwen 2.5 VL 3B (Multimodal)',
    vram: '~3.2 GB VRAM',
    vision: true,
    speed: 'Mediu',
    notes: 'Specializat pe analiză combinată text + imagine.'
  }
];

export const SETTINGS_VERSION = 6;

// Whether a model can accept images (Ollama/OpenAI-compatible vision models).
export function modelSupportsVision(model) {
  const m = String(model || '').toLowerCase();
  return /(gemma3|gemma-3|qwen.*vl|vision|llava|minicpm-v|moondream|pixtral|internvl|phi-?3.*vision|llama.*vision)/i.test(m);
}

// Default filter set: politics, negative sentiment, incitement/hate, AI-generated
// content, and scammy health/fake-cure posts (pharma fake news). Normal sales /
// ads are NOT blocked — only the scammy ones (see detectPharmaScam fast path and
// the scams_pseudoscience AI category). Recommended widgets and generic clickbait
// stay OFF. Vision is ON: images/video posters are analyzed too (when the model
// supports vision — e.g. gemma3:4b).
export const FILTER_PRESET = {
  categories: {
    hate: true,
    negativity: true,
    politics: true,
    ai_slop: true,
    sales: false,
    recommended: false,
    scams_pseudoscience: true,
    clickbait_manipulation: false
  },
  fastBlockSponsored: false,
  fastBlockLabeledAI: true,
  fastBlockRecommended: false,
  blockUnfollowedPosts: false,
  fastBlockRoPolitics: true,
  dedupePosts: false,
  // Cover pending posts, analyze a batch, then reveal them already filtered.
  blurWhileScanning: true,
  visionEnabled: true,
  // Auto-adapt to the hardware (dock RTX 3080 vs laptop RTX 3050 Ti): model,
  // vision, batch size and parallel requests are chosen automatically from the
  // local GPU profile endpoint. Turn off for manual control.
  autoHardware: true,
  // Filtered posts are hidden, not turned into banners, and nothing is reordered.
  displayMode: 'hide',
  // No FBGB labels on the feed (neither "✓ Curat" nor "analizează...").
  showScanningBadge: false,
  showVerdictBadge: false
};

export const DEFAULT_SETTINGS = {
  settingsVersion: SETTINGS_VERSION,
  enabled: true,
  provider: 'ollama', // 'ollama' | 'openai' | 'deepseek'
  endpoint: 'http://localhost:11434',
  apiKey: '',
  model: 'qwen2.5:3b',
  visionEnabled: true,
  autoHardware: true,
  threshold: 0.65,
  displayMode: 'hide', // 'collapse' | 'hide' | 'blur'
  showScanningBadge: false,
  blurWhileScanning: true,
  autoHideOnFacebook: true,
  showVerdictBadge: false,
  fastBlockSponsored: false,
  allowPersonalSales: true,
  fastBlockLabeledAI: true,
  fastBlockRecommended: false,
  blockUnfollowedPosts: false,
  fastBlockRoPolitics: true,
  dedupePosts: false,
  categories: {
    hate: true,
    negativity: true,
    politics: true,
    ai_slop: true,
    sales: false,
    recommended: false,
    scams_pseudoscience: true,
    clickbait_manipulation: false
  },
  blockedKeywords: [],
  blockedAuthors: [],
  whitelistedAuthors: [],
  customInstructions: ''
};

export const SETTINGS_PROFILES = {
  politics_negative_ai_scam: {
    ...FILTER_PRESET,
    displayMode: 'hide',
    threshold: 0.65
  },
  calm_senior: {
    displayMode: 'hide',
    blurWhileScanning: true,
    showScanningBadge: false,
    showVerdictBadge: false,
    threshold: 0.60,
    fastBlockSponsored: true,
    allowPersonalSales: true,
    fastBlockLabeledAI: true,
    fastBlockRecommended: true,
    blockUnfollowedPosts: false,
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
    customInstructions:
      'Scopul este un feed calm, pozitiv și educativ pentru o persoană în vârstă. PĂSTREAZĂ postările de la prieteni și familie, sfaturi medicale serioase de la medici reali (ortopedie, recuperare, nutriție echilibrată), grădinărit, pomi fructiferi, rețete, natură, animale, artă, istorie și comunități de seniori. FILTREAZĂ tragedii/accidente/crime șocante, panică, scandal, politică toxică, manipulare religioasă („scrie Amin”), leacuri-miracol false și conținut AI.'
  },
  debug_review: {
    displayMode: 'blur',
    blurWhileScanning: true,
    showScanningBadge: true,
    showVerdictBadge: true,
    threshold: 0.65
  }
};

export const MESSAGE_TYPES = {
  ANALYZE_POST: 'FBGB_ANALYZE_POST',
  TEST_CLASSIFY: 'FBGB_TEST_CLASSIFY',
  TEST_CONNECTION: 'FBGB_TEST_CONNECTION',
  GET_STATE: 'FBGB_GET_STATE',
  UPDATE_SETTINGS: 'FBGB_UPDATE_SETTINGS',
  SETTINGS_UPDATED: 'FBGB_SETTINGS_UPDATED',
  HARDWARE_UPDATED: 'FBGB_HARDWARE_UPDATED',
  WHITELIST_AUTHOR: 'FBGB_WHITELIST_AUTHOR',
  UNWHITELIST_AUTHOR: 'FBGB_UNWHITELIST_AUTHOR',
  BLOCK_AUTHOR: 'FBGB_BLOCK_AUTHOR',
  UNBLOCK_AUTHOR: 'FBGB_UNBLOCK_AUTHOR',
  CLEAR_CACHE: 'FBGB_CLEAR_CACHE',
  OPEN_DASHBOARD: 'FBGB_OPEN_DASHBOARD',
  PING_CONTENT: 'FBGB_PING_CONTENT',
  RESCAN_NOW: 'FBGB_RESCAN_NOW',
  ENSURE_INJECTED: 'FBGB_ENSURE_INJECTED',
  REPORT_ERROR: 'FBGB_REPORT_ERROR'
};

export const STORAGE_KEYS = {
  SETTINGS: 'fbgb_settings',
  FILTERED_POSTS: 'fbgb_filtered_posts',
  STATS: 'fbgb_stats',
  ANALYSIS_CACHE: 'fbgb_analysis_cache',
  ERROR_LOG: 'fbgb_error_log'
};

export const LIMITS = {
  MAX_FILTERED_POSTS: 500,
  MAX_CACHE_ENTRIES: 1000,
  MAX_ERROR_LOG: 100,
  ERROR_LOG_ENDPOINT: 'http://127.0.0.1:17420/log',
  CACHE_TTL_MS: 24 * 60 * 60 * 1000,
  LLM_TIMEOUT_MS: 90000,
  IMAGE_FETCH_TIMEOUT_MS: 4000,
  // gemma3:4b's vision encoder works at ~896px, so keep the detail (ad text,
  // product labels, prices) instead of downscaling to 512. Tokens stay the same.
  IMAGE_MAX_SIDE: 896,
  QUEUE_MAX_SIZE: 80
};
