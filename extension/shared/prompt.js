import { CATEGORY_IDS, CATEGORY_MAP } from './constants.js';

export const CLASSIFICATION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['categories', 'reason'],
  properties: {
    categories: {
      type: 'object',
      additionalProperties: false,
      required: [
        'hate',
        'negativity',
        'politics',
        'ai_slop',
        'sales',
        'recommended',
        'scams_pseudoscience',
        'clickbait_manipulation'
      ],
      properties: {
        hate: { type: 'number', minimum: 0, maximum: 1 },
        negativity: { type: 'number', minimum: 0, maximum: 1 },
        politics: { type: 'number', minimum: 0, maximum: 1 },
        ai_slop: { type: 'number', minimum: 0, maximum: 1 },
        sales: { type: 'number', minimum: 0, maximum: 1 },
        recommended: { type: 'number', minimum: 0, maximum: 1 },
        scams_pseudoscience: { type: 'number', minimum: 0, maximum: 1 },
        clickbait_manipulation: { type: 'number', minimum: 0, maximum: 1 }
      }
    },
    reason: { type: 'string' }
  }
};

const RO_POLITICIANS_AND_CULTS = [
  'sosoaca',
  'diana iovanovici',
  'calin georgescu',
  'george simion',
  'marcel ciolacu',
  'nicolae ciuca',
  'elena lasconi',
  'victor ponta',
  'ilie bolojan',
  'nicusor dan',
  'crin antonescu',
  'klaus iohannis',
  'kelemen hunor',
  'sorin grindeanu',
  'catalin drula',
  'clotilde armand',
  'gabriela firea',
  'traian basescu',
  'liviu dragnea',
  'rares bogdan',
  'anamaria gavrila',
  'alexandru rogobete',
  'alexandru rafila',
  'mihai tudose',
  'ludovic orban',
  'mircea geoana',
  'dancila',
  'presedintele nostru'
];

const RO_POLITICAL_TITLES = [
  'ministrul ',
  'ministerul ',
  'prim-ministru',
  'guvernul romaniei',
  'parlamentul romaniei',
  'senatul romaniei',
  'camera deputatilor',
  'alegeri prezidentiale',
  'alegeri parlamentare',
  'europarlamentar',
  'partidul '
];

const RO_PARTY_ACRONYMS_RE = /\b(psd|pnl|usr|udmr|sos romania|aur romania|partidul aur|partidul pot)\b/;

export function normalizeDiacritics(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[șş]/gi, 's')
    .replace(/[țţ]/gi, 't')
    .replace(/[ăâ]/gi, 'a')
    .replace(/î/gi, 'i')
    .toLowerCase();
}

export function matchRoPolitics(post) {
  const hay = normalizeDiacritics(
    `${post?.groupName || ''} ${post?.author || ''} ${post?.text || ''} ${post?.linkPreview || ''}`
  );
  if (!hay.trim()) return null;

  for (const term of RO_POLITICIANS_AND_CULTS) {
    if (hay.includes(term)) return term;
  }
  for (const title of RO_POLITICAL_TITLES) {
    if (hay.includes(title)) return title.trim();
  }
  const acronymMatch = hay.match(RO_PARTY_ACRONYMS_RE);
  if (acronymMatch) {
    return acronymMatch[1].toUpperCase();
  }
  return null;
}

// ---- Pharma / fake-cure scam heuristic -------------------------------------
// Only the "scammy" sales: health "miracle" products (leacuri false, emulgel,
// suplimente-minune, vindecări miraculoase) that also carry price/ad signals.
// Plain sales (honey, furniture, clothes...) are NOT matched and stay visible.
const PHARMA_SCAM_TERMS = [
  'miracul', 'minune', 'vindec', 'leac', 'remediu', 'remedii',
  'artroz', 'artrit', 'reumatism', 'osteopor', 'varice', 'prostat', 'hemoro',
  'detox', 'parazi', 'psoriazis', 'celulit', 'slabire', 'slabeste',
  'anticancer', 'tumoare', 'cancer', 'diabet', 'colesterol', 'tiroid',
  'emulgel'
];

const COMMERCIAL_SIGNAL_RE = /(\d+[.,]?\d*\s*(lei|ron|eur|euro|€|\$))|reducere|black friday|ofert|pret\b|comanda|cumpara|livrare|gratuit|stoc limitat|doar azi|in loc de|promotie|\d+\s*%/i;

export function detectPharmaScam(post) {
  const hay = normalizeDiacritics(
    `${post?.groupName || ''} ${post?.author || ''} ${post?.text || ''} ${post?.linkPreview || ''} ${Array.isArray(post?.imageAlts) ? post.imageAlts.join(' ') : ''}`
  );
  if (!hay.trim()) return false;
  if (!PHARMA_SCAM_TERMS.some((term) => hay.includes(term))) return false;
  return Boolean(post?.isSponsored || post?.hasCommercialCTA || COMMERCIAL_SIGNAL_RE.test(hay));
}

function truncate(text, maxLen) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return clean.slice(0, maxLen - 1) + '…';
}

export function clampScore(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  if (n < 0) return 0;
  if (n > 1) return 1;
  return Math.round(n * 1000) / 1000;
}

export function buildClassificationMessages(post, settings = {}) {
  const allowPersonalSales = settings.allowPersonalSales !== false;
  const salesRule = allowPersonalSales
    ? '- sales: reclame Sponsorizat, magazine online, promovări de firme/clinici/spitale private (ex. Affidea Hospitals, investigații medicale, numere de telefon/programări), dropshipping, cursuri sau butoane CTA („Cumpără”, „Află mai multe”). NU bloca anunțurile personale second-hand între persoane fizice în grupuri (ex. „Cuier thonet și masă 350 ron, București” în grupuri de obiecte vechi) — dă-le scor sales <= 0.25.'
    : '- sales: vânzări, reclame, produse, prețuri, reduceri, promoții, servicii comerciale, clinici/firme și anunțuri de vânzare în grupuri.';

  const systemLines = [
    'Ești un evaluator strict și precis pentru postări de pe Facebook din România (RO și EN).',
    'Analizează ÎMPREUNĂ: numele grupului, numele autorului/paginii, textul, link-ul și (dacă primești) imaginea (inclusiv textul de pe banere).',
    'Acordă scoruri calibrate între 0.00 și 1.00 pentru fiecare categorie:',
    '- hate: instigare la ură, rasism, xenofobie, homofobie, insulte, hărțuire, dezumanizare, incitare la violență.',
    '- negativity: rage-bait, panică/clickbait senzaționalist (ex: „VINE URGIA!”, „ALERTĂ MAXIMĂ”, „ȘOC”), scandal, manipulare emoțională agresivă.',
    '- politics: propagandă politică, cult al personalității („președintele nostru”, elogii mesianice), mesaje conspiraționiste/geopolitice partizane sau postări de politicieni fără substanță și raționament real (ex: „Salutări din Moscova”). Dacă postarea este o analiză civică/economică calmă, argumentată cu fapte și raționament real, dă scor mic (<= 0.30).',
    '- ai_slop: conținut generat cu AI sau engagement-farming/clickbait sintetic (imagini AI cu bătrâni, icoane sau aspect de plastic, texte tip ChatGPT, pagini generice tip „Refugiul Inimii” / „Puterea Rugăciunii”, titluri momeală precum „bătrânii nu uitau acest obicei”, „Iată ce este bine să faci astăzi! 👇”, „Sfântul X — ce să faci pentru sănătate și spor în casă”, povești emotive fabricate). Fotografiile/videoclipurile reale cu terapeuți, kinetoterapeuți sau medici care demonstrează exerciții ori tratamente NU sunt AI slop — dă ai_slop <= 0.35.',
    salesRule,
    '- recommended: sugestii de grupuri/pagini, carusele de recomandări sau spam viral generic de pagini neurmărite.',
    '- scams_pseudoscience: tratamente-minacol false („vindecă artrita/osteoporoza/diabetul în 3 zile”), leacuri dubioase, suplimente/emulgel/creme „minune” vândute cu reduceri și „plătești la livrare”, reclame Sponsorizat cu produse-minune pentru varice/reumatism/artroză/prostată/diabet etc., concursuri/premii false, scheme crypto/financiare, ezoterism/parapsihologie (ex. „Telepatia Universului”). Dacă o reclamă Sponsorizat promovează un astfel de produs-minune, dă scams_pseudoscience >= 0.85 (chiar dacă pare și sales). Clinicile/spitalele private care promovează servicii medicale reale (recuperare, kinetoterapie, hiperbară, investigații, programări) NU sunt escrocherii — dă scams_pseudoscience <= 0.35 (eventual sales), chiar dacă au prețuri sau reduceri. NU bloca medici reali cu sfaturi medicale echilibrate și educative (ortopedie, recuperare, prevenție) și nici vânzări obișnuite (miere, mobilă, haine, decorațiuni) — acelea sunt doar sales, nu scams.',
    '- clickbait_manipulation: manipulare emoțională/religioasă („scrie Amin”, „distribuie dacă ai suflet”, „ce să faci azi de Sfântul X pentru spor în casă”), titluri momeală exagerate, povești lacrimogene fabricate.',
    'Postările personale neutre sau pozitive/educative (prieteni, familie, hobby-uri, grădinărit, pomi fructiferi, natură, animale, știință, medici reali, artă umană, rețete, umor benign) primesc scoruri mici (< 0.25).',
    'Format JSON exact cu cheile: {"categories":{"hate":0,"negativity":0,"politics":0,"ai_slop":0,"sales":0,"recommended":0,"scams_pseudoscience":0,"clickbait_manipulation":0},"reason":"..."}.',
    'Răspunde EXCLUSIV în JSON valid conform schemei. În câmpul reason, scrie o propoziție concretă în română (8–18 cuvinte) despre ce ai observat în postare sau imagine; nu copia instrucțiuni generice.'
  ];

  const custom = truncate(settings.customInstructions || '', 600);
  if (custom) {
    systemLines.push(`Instrucțiuni suplimentare de la utilizator: ${custom}`);
  }

  const userParts = [];
  if (post.groupName) {
    userParts.push(`Grup: ${truncate(post.groupName, 120)}`);
  }
  if (post.author) {
    userParts.push(`Autor / Pagină: ${truncate(post.author, 100)}`);
  }

  const signals = [];
  if (post.isSponsored) signals.push('Sponsorizat / Reclamă');
  if (post.isLabeledAI) signals.push('Etichetat de Facebook „Conținut AI”');
  if (post.hasCommercialCTA) signals.push('Buton CTA comercial (ex: Cumpără / Află mai multe)');
  if (!allowPersonalSales && post.isMarketplaceHint) signals.push('Listare tip Marketplace / preț');
  if (post.isSuggestionWidget) signals.push(`Widget sugestii (${post.suggestionTitle || 'Grupuri/Pagini'})`);
  if (post.isRecommended) signals.push('Recomandat pentru tine');
  if (post.isUnfollowed) signals.push('Pagină/grup neurmărit (buton Urmărește/Înscrie-te)');
  if (signals.length > 0) {
    userParts.push(`Semnale platformă: ${signals.join('; ')}.`);
  }

  const textBody = truncate(post.text || '', 750);
  userParts.push(`Text postare:\n${textBody || '(fără text)'}`);

  if (post.linkPreview) {
    userParts.push(`Link atașat: ${truncate(post.linkPreview, 240)}`);
  }
  if (Array.isArray(post.imageAlts) && post.imageAlts.length > 0) {
    userParts.push(`Descriere/alt imagini: ${truncate(post.imageAlts.join(' | '), 240)}`);
  }

  return [
    { role: 'system', content: systemLines.join('\n') },
    { role: 'user', content: userParts.join('\n') }
  ];
}

export function stripThinkAndFences(rawText) {
  let text = String(rawText || '').trim();
  text = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    text = fenceMatch[1].trim();
  }
  return text;
}

function extractBalancedJson(text) {
  const start = text.indexOf('{');
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return text.slice(start, i + 1);
      }
    }
  }
  return null;
}

export function parseModelOutput(rawText) {
  const cleaned = stripThinkAndFences(rawText);
  let parsed = null;

  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const candidate = extractBalancedJson(cleaned);
    if (candidate) {
      parsed = JSON.parse(candidate);
    }
  }

  if (!parsed || typeof parsed !== 'object') {
    const catMatch = cleaned.match(/"categories"\s*:\s*/);
    if (catMatch) {
      const catSlice = cleaned.slice(catMatch.index + catMatch[0].length);
      const catJson = extractBalancedJson(catSlice);
      if (catJson) {
        try {
          const parsedCats = JSON.parse(catJson);
          if (parsedCats && typeof parsedCats === 'object') {
            const reasonMatch = cleaned.match(/"reason"\s*:\s*"([^"\n]{4,140})/);
            let partialReason = reasonMatch ? reasonMatch[1].trim() : '';
            if (partialReason && reasonMatch && cleaned.slice(reasonMatch.index + reasonMatch[0].length)[0] !== '"') {
              partialReason = partialReason.replace(/\s+\S*$/, '').trim();
            }
            parsed = {
              categories: parsedCats,
              reason: partialReason || 'Clasificare automată AI.'
            };
          }
        } catch {
          // Fall through and throw error below
        }
      }
    }
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Modelul nu a returnat un obiect JSON valid.');
  }

  const rawCategories = (parsed.categories && typeof parsed.categories === 'object')
    ? parsed.categories
    : parsed;

  const scores = {};
  for (const id of CATEGORY_IDS) {
    scores[id] = clampScore(rawCategories[id] ?? 0);
  }

  const reason = truncate(
    typeof parsed.reason === 'string' && parsed.reason.trim()
      ? parsed.reason
      : 'Clasificare automată AI.',
    180
  );

  return { scores, reason };
}

function createZeroScores() {
  const out = {};
  for (const id of CATEGORY_IDS) out[id] = 0;
  return out;
}

function matchesAuthorOrUrl(rawEntry, post, exactNameOnly = false) {
  const raw = String(rawEntry || '').trim();
  if (!raw) return false;

  const authorNorm = normalizeDiacritics(post?.author || '').trim();
  const groupNorm = normalizeDiacritics(post?.groupName || '').trim();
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

  const target = normalizeDiacritics(raw).trim();
  if (!target) return false;
  if (exactNameOnly) {
    return target === authorNorm || target === groupNorm;
  }
  return Boolean(
    (authorNorm && authorNorm.includes(target)) ||
    (groupNorm && groupNorm.includes(target))
  );
}

export function checkFastPath(post, settings) {
  const hasAuthorTarget = Boolean(
    post?.author || post?.groupName || post?.authorUrl || post?.permalink
  );

  // 1. Whitelist (author, group, or profile URL/ID)
  if (hasAuthorTarget && Array.isArray(settings.whitelistedAuthors)) {
    const isWhitelisted = settings.whitelistedAuthors.some((a) =>
      matchesAuthorOrUrl(a, post, true)
    );
    if (isWhitelisted) {
      return {
        handled: true,
        shouldFilter: false,
        source: 'whitelist',
        scores: createZeroScores(),
        matchedCategories: [],
        reason: 'Autor / grup permis (whitelist).'
      };
    }
  }

  // 2. Blocked authors/pages/groups or profile URLs/IDs (diacritic-insensitive)
  if (hasAuthorTarget && Array.isArray(settings.blockedAuthors)) {
    for (const rawBlocked of settings.blockedAuthors) {
      if (matchesAuthorOrUrl(rawBlocked, post, false)) {
        return {
          handled: true,
          shouldFilter: true,
          source: 'blocked-author',
          scores: createZeroScores(),
          matchedCategories: [
            { id: 'blocked_author', label: `Pagină blocată: ${rawBlocked}`, score: 1, color: '#ef4444' }
          ],
          reason: `Autor/pagină blocată manual („${rawBlocked}”).`
        };
      }
    }
  }

  // 3. Blocked keywords (diacritic-insensitive)
  const searchable = normalizeDiacritics(
    `${post?.groupName || ''} ${post?.author || ''} ${post?.text || ''} ${post?.linkPreview || ''}`
  );
  if (Array.isArray(settings.blockedKeywords) && settings.blockedKeywords.length > 0) {
    for (const rawKw of settings.blockedKeywords) {
      const kw = normalizeDiacritics(rawKw).trim();
      if (kw && searchable.includes(kw)) {
        return {
          handled: true,
          shouldFilter: true,
          source: 'keyword',
          scores: createZeroScores(),
          matchedCategories: [
            { id: 'keyword', label: `Cuvânt blocat: ${rawKw}`, score: 1, color: '#ec4899' }
          ],
          reason: `Conține cuvântul blocat „${rawKw}”.`
        };
      }
    }
  }

  // 4. Sponsored / Commercial CTA fast path
  if (settings.fastBlockSponsored && settings.categories?.sales && (post?.isSponsored || post?.hasCommercialCTA)) {
    return {
      handled: true,
      shouldFilter: true,
      source: 'sponsored',
      scores: { ...createZeroScores(), sales: 1 },
      matchedCategories: [
        {
          id: 'sales',
          label: CATEGORY_MAP.sales.label,
          shortLabel: CATEGORY_MAP.sales.shortLabel,
          score: 1,
          color: CATEGORY_MAP.sales.color
        }
      ],
      reason: post?.isSponsored
        ? 'Postare sponsorizată detectată automat.'
        : 'Reclamă / buton comercial („Cumpără” / ofertă) detectat automat.'
    };
  }

  // 4b. Facebook native "Conținut AI" / "AI info" label fast path
  if (settings.fastBlockLabeledAI !== false && settings.categories?.ai_slop && post?.isLabeledAI) {
    return {
      handled: true,
      shouldFilter: true,
      source: 'ai-label',
      scores: { ...createZeroScores(), ai_slop: 1 },
      matchedCategories: [
        {
          id: 'ai_slop',
          label: CATEGORY_MAP.ai_slop.label,
          shortLabel: CATEGORY_MAP.ai_slop.shortLabel,
          score: 1,
          color: CATEGORY_MAP.ai_slop.color
        }
      ],
      reason: 'Etichetă Facebook „Conținut AI / AI info” detectată automat.'
    };
  }

  // 4c. Fake "... Vezi mai mult" plain-text clickbait/spam link fast path
  if (
    post?.isFakeSeeMore &&
    (settings.categories?.clickbait_manipulation !== false || settings.categories?.scams_pseudoscience)
  ) {
    const catId = settings.categories?.clickbait_manipulation !== false
      ? 'clickbait_manipulation'
      : 'scams_pseudoscience';
    return {
      handled: true,
      shouldFilter: true,
      source: 'fake-see-more',
      scores: { ...createZeroScores(), [catId]: 1 },
      matchedCategories: [
        {
          id: catId,
          label: CATEGORY_MAP[catId].label,
          shortLabel: CATEGORY_MAP[catId].shortLabel,
          score: 1,
          color: CATEGORY_MAP[catId].color
        }
      ],
      reason: 'Link fals „... Vezi mai mult” scris ca text simplu (clickbait / spam).'
    };
  }

  // 4d. Pharma / fake-cure scam fast path ("leacuri false", emulgel/minune ads)
  if (settings.categories?.scams_pseudoscience && detectPharmaScam(post)) {
    return {
      handled: true,
      shouldFilter: true,
      source: 'pharma-scam',
      scores: { ...createZeroScores(), scams_pseudoscience: 1 },
      matchedCategories: [
        {
          id: 'scams_pseudoscience',
          label: CATEGORY_MAP.scams_pseudoscience.label,
          shortLabel: CATEGORY_MAP.scams_pseudoscience.shortLabel,
          score: 1,
          color: CATEGORY_MAP.scams_pseudoscience.color
        }
      ],
      reason: 'Reclamă/produs „minune” pentru sănătate (pharma fake news / leacuri false).'
    };
  }

  // 5. Romanian politicians & propaganda groups fast path
  if (settings.fastBlockRoPolitics && settings.categories?.politics) {
    const matchedTerm = matchRoPolitics(post);
    if (matchedTerm) {
      return {
        handled: true,
        shouldFilter: true,
        source: 'ro-politics',
        scores: { ...createZeroScores(), politics: 1 },
        matchedCategories: [
          {
            id: 'politics',
            label: CATEGORY_MAP.politics.label,
            shortLabel: CATEGORY_MAP.politics.shortLabel,
            score: 1,
            color: CATEGORY_MAP.politics.color
          }
        ],
        reason: `Politică / propagandă RO detectată („${matchedTerm}”).`
      };
    }
  }

  // 6. Recommended widgets / unfollowed pages fast path
  if (settings.fastBlockRecommended && settings.categories?.recommended) {
    if (post?.isSuggestionWidget) {
      return {
        handled: true,
        shouldFilter: true,
        source: 'recommended',
        scores: { ...createZeroScores(), recommended: 1 },
        matchedCategories: [
          {
            id: 'recommended',
            label: CATEGORY_MAP.recommended.label,
            shortLabel: CATEGORY_MAP.recommended.shortLabel,
            score: 1,
            color: CATEGORY_MAP.recommended.color
          }
        ],
        reason: `Sugestie Facebook: ${post.suggestionTitle || 'Pagini/Grupuri recomandate'}.`
      };
    }
    if (post?.isRecommended) {
      return {
        handled: true,
        shouldFilter: true,
        source: 'recommended',
        scores: { ...createZeroScores(), recommended: 1 },
        matchedCategories: [
          {
            id: 'recommended',
            label: CATEGORY_MAP.recommended.label,
            shortLabel: CATEGORY_MAP.recommended.shortLabel,
            score: 1,
            color: CATEGORY_MAP.recommended.color
          }
        ],
        reason: 'Postare recomandată de Facebook.'
      };
    }
    if (settings.blockUnfollowedPosts && post?.isUnfollowed) {
      return {
        handled: true,
        shouldFilter: true,
        source: 'unfollowed',
        scores: { ...createZeroScores(), recommended: 1 },
        matchedCategories: [
          {
            id: 'recommended',
            label: CATEGORY_MAP.recommended.label,
            shortLabel: CATEGORY_MAP.recommended.shortLabel,
            score: 1,
            color: CATEGORY_MAP.recommended.color
          }
        ],
        reason: 'Pagină/grup neurmărit (buton Urmărește/Înscrie-te).'
      };
    }
  }

  return { handled: false };
}

export function evaluateVerdict(scores, settings, reason = '') {
  const threshold = Number.isFinite(Number(settings.threshold))
    ? Number(settings.threshold)
    : 0.65;
  const enabledCategories = settings.categories || {};

  const normalizedScores = createZeroScores();
  const matchedCategories = [];
  for (const id of CATEGORY_IDS) {
    const score = clampScore(scores?.[id] ?? 0);
    normalizedScores[id] = score;
    if (!enabledCategories[id]) continue;
    if (score >= threshold) {
      const meta = CATEGORY_MAP[id];
      matchedCategories.push({
        id,
        label: meta.label,
        shortLabel: meta.shortLabel,
        score,
        color: meta.color
      });
    }
  }

  matchedCategories.sort((a, b) => b.score - a.score);

  return {
    shouldFilter: matchedCategories.length > 0,
    matchedCategories,
    scores: normalizedScores,
    reason: reason || 'Clasificare automată AI.'
  };
}
