import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildClassificationMessages,
  checkFastPath,
  CLASSIFICATION_SCHEMA,
  evaluateVerdict,
  matchRoPolitics,
  normalizeDiacritics,
  parseModelOutput
} from '../extension/shared/prompt.js';
import {
  CATEGORIES,
  DEFAULT_SETTINGS,
  SETTINGS_PROFILES
} from '../extension/shared/constants.js';

test('buildClassificationMessages builds system + user prompt with post metadata', () => {
  const messages = buildClassificationMessages(
    {
      author: 'Magazin Online',
      text: 'Reducere 50% doar azi la toate produsele!',
      linkPreview: 'Super Oferte',
      imageAlts: ['Laptop la reducere'],
      isSponsored: true
    },
    {
      ...DEFAULT_SETTINGS,
      customInstructions: 'Ignoră știrile IT.'
    }
  );

  assert.equal(messages.length, 2);
  assert.equal(messages[0].role, 'system');
  assert.match(messages[0].content, /Ignoră știrile IT\./);
  assert.equal(messages[1].role, 'user');
  assert.match(messages[1].content, /Magazin Online/);
  assert.match(messages[1].content, /Sponsorizat/);
  assert.match(messages[1].content, /Laptop la reducere/);
});

test('parseModelOutput handles <think> blocks, markdown fences, and clamps scores', () => {
  const raw = `<think>Analizez postarea...</think>
\`\`\`json
{
  "categories": {
    "hate": -0.2,
    "negativity": 0.45,
    "politics": 1.3,
    "ai_slop": 0.1,
    "sales": 0.05
  },
  "reason": "Postare despre alegeri și partide."
}
\`\`\``;

  const parsed = parseModelOutput(raw);
  assert.equal(parsed.scores.hate, 0);
  assert.equal(parsed.scores.negativity, 0.45);
  assert.equal(parsed.scores.politics, 1);
  assert.equal(parsed.scores.ai_slop, 0.1);
  assert.equal(parsed.scores.sales, 0.05);
  assert.equal(parsed.reason, 'Postare despre alegeri și partide.');
});

test('parseModelOutput extracts JSON embedded in surrounding prose', () => {
  const raw = 'Iată clasificarea: {"categories":{"hate":0,"negativity":0.8,"politics":0,"ai_slop":0,"sales":0},"reason":"Ton agresiv"} Mulțumesc.';
  const parsed = parseModelOutput(raw);
  assert.equal(parsed.scores.negativity, 0.8);
  assert.equal(parsed.reason, 'Ton agresiv');
});

test('evaluateVerdict respects category toggles and threshold', () => {
  const scores = {
    hate: 0.2,
    negativity: 0.72,
    politics: 0.91,
    ai_slop: 0.1,
    sales: 0.60
  };

  const settings = {
    ...DEFAULT_SETTINGS,
    threshold: 0.65,
    categories: {
      hate: true,
      negativity: true,
      politics: false, // disabled by toggle
      ai_slop: true,
      sales: true
    }
  };

  const verdict = evaluateVerdict(scores, settings, 'Ton negativ.');
  assert.equal(verdict.shouldFilter, true);
  assert.equal(verdict.matchedCategories.length, 1);
  assert.equal(verdict.matchedCategories[0].id, 'negativity');
  assert.equal(verdict.matchedCategories[0].score, 0.72);
});

test('checkFastPath prioritizes whitelist, then blocked keywords, then sponsored', () => {
  const settings = {
    ...DEFAULT_SETTINGS,
    whitelistedAuthors: ['Prieten Bun'],
    blockedKeywords: ['crypto', 'pariuri'],
    fastBlockSponsored: true,
    categories: { ...DEFAULT_SETTINGS.categories, sales: true }
  };

  const allowed = checkFastPath(
    { author: 'prieten bun', text: 'crypto ofertă!', isSponsored: true },
    settings
  );
  assert.equal(allowed.handled, true);
  assert.equal(allowed.shouldFilter, false);
  assert.equal(allowed.source, 'whitelist');

  const kwBlocked = checkFastPath(
    { author: 'Altul', text: 'Investește în CRYPTO azi!' },
    settings
  );
  assert.equal(kwBlocked.handled, true);
  assert.equal(kwBlocked.shouldFilter, true);
  assert.equal(kwBlocked.source, 'keyword');

  const spBlocked = checkFastPath(
    { author: 'Brand X', text: 'Produs nou', isSponsored: true },
    settings
  );
  assert.equal(spBlocked.handled, true);
  assert.equal(spBlocked.shouldFilter, true);
  assert.equal(spBlocked.source, 'sponsored');
});

test('normalizeDiacritics and matchRoPolitics detect RO politicians without diacritics and avoid false positives', () => {
  assert.equal(normalizeDiacritics('Diana Iovanovici Șoșoacă - Oficial'), 'diana iovanovici sosoaca - oficial');
  assert.equal(
    matchRoPolitics({ author: 'Diana Iovanovici Șoșoacă - Oficial', text: 'Salutări din Moscova!' }),
    'sosoaca'
  );
  assert.equal(
    matchRoPolitics({ groupName: 'CALIN GEORGESCU PRESEDINTELE NOSTRU', author: 'Ion Exemplu', text: 'D,l Călin sunteți iubit' }),
    'calin georgescu'
  );
  assert.equal(
    matchRoPolitics({ text: 'Ministrul Sănătății a făcut un anunț și PSD a votat' }),
    'ministrul'
  );
  assert.equal(
    matchRoPolitics({ author: 'Prieten', text: 'Am fost la munte și am făcut o ciorbă bună.' }),
    null
  );
});

test('checkFastPath handles blockedAuthors, recommended widgets, and unfollowed toggle', () => {
  const settings = {
    ...DEFAULT_SETTINGS,
    blockedAuthors: ['Affidea', 'Șoșoacă'],
    fastBlockSponsored: true,
    fastBlockRecommended: true,
    blockUnfollowedPosts: true,
    categories: { ...DEFAULT_SETTINGS.categories, recommended: true, sales: true }
  };

  const blockedPage = checkFastPath(
    { author: 'Affidea Hospitals - Metropolitan', text: 'Fibroscopie' },
    settings
  );
  assert.equal(blockedPage.handled, true);
  assert.equal(blockedPage.shouldFilter, true);
  assert.equal(blockedPage.source, 'blocked-author');

  const widget = checkFastPath(
    { isSuggestionWidget: true, suggestionTitle: 'Sugestii de grupuri', text: 'Femei vaduve' },
    settings
  );
  assert.equal(widget.handled, true);
  assert.equal(widget.shouldFilter, true);
  assert.equal(widget.source, 'recommended');

  const unfollowedOn = checkFastPath(
    { author: 'Pagina Oarecare', text: 'Postare random', isUnfollowed: true },
    settings
  );
  assert.equal(unfollowedOn.handled, true);
  assert.equal(unfollowedOn.source, 'unfollowed');

  const unfollowedOff = checkFastPath(
    { author: 'Pagina Oarecare', text: 'Postare random', isUnfollowed: true },
    { ...settings, blockUnfollowedPosts: false }
  );
  assert.equal(unfollowedOff.handled, false);

  const ctaBlocked = checkFastPath(
    { author: 'Super Produse', text: '50% reducere', hasCommercialCTA: true },
    settings
  );
  assert.equal(ctaBlocked.handled, true);
  assert.equal(ctaBlocked.shouldFilter, true);
  assert.equal(ctaBlocked.source, 'sponsored');
});

test('buildClassificationMessages avoids literal template echo and respects allowPersonalSales', () => {
  const shPost = {
    groupName: 'Obiecte vechi din COMUNISM',
    author: 'Maria Exemplu',
    text: 'Cuier thonet si masa 350 ron azi, Bucuresti',
    isMarketplaceHint: true
  };

  const msgsAllow = buildClassificationMessages(shPost, {
    ...DEFAULT_SETTINGS,
    allowPersonalSales: true
  });
  assert.doesNotMatch(msgsAllow[0].content, /"explicație scurtă în română"/);
  assert.match(msgsAllow[0].content, /second-hand/);
  assert.match(msgsAllow[0].content, /Refugiul Inimii/);
  assert.doesNotMatch(msgsAllow[1].content, /Listare tip Marketplace/);

  const msgsStrict = buildClassificationMessages(shPost, {
    ...DEFAULT_SETTINGS,
    allowPersonalSales: false
  });
  assert.match(msgsStrict[1].content, /Listare tip Marketplace/);
});

test('checkFastPath blocks Facebook native Conținut AI label instantly when fastBlockLabeledAI is enabled', () => {
  const aiEnabled = {
    ...DEFAULT_SETTINGS,
    fastBlockLabeledAI: true,
    categories: { ...DEFAULT_SETTINGS.categories, ai_slop: true }
  };
  const res = checkFastPath(
    { author: 'XenoSphere', text: 'A stranger from another world...', isLabeledAI: true },
    aiEnabled
  );
  assert.equal(res.handled, true);
  assert.equal(res.shouldFilter, true);
  assert.equal(res.source, 'ai-label');
  assert.equal(res.scores.ai_slop, 1);

  const disabled = checkFastPath(
    { author: 'XenoSphere', text: 'A stranger from another world...', isLabeledAI: true },
    { ...aiEnabled, fastBlockLabeledAI: false }
  );
  assert.equal(disabled.handled, false);
});

test('CLASSIFICATION_SCHEMA and SETTINGS_PROFILES.calm_senior include all 8 categories and senior-safe defaults', () => {
  assert.equal(CATEGORIES.length, 8);
  assert.deepEqual(
    CLASSIFICATION_SCHEMA.properties.categories.required,
    [
      'hate',
      'negativity',
      'politics',
      'ai_slop',
      'sales',
      'recommended',
      'scams_pseudoscience',
      'clickbait_manipulation'
    ]
  );

  const parsed = parseModelOutput(
    '{"categories":{"hate":0,"negativity":0.1,"politics":0,"ai_slop":0,"sales":0,"recommended":0,"scams_pseudoscience":0.9,"clickbait_manipulation":0.75},"reason":"Leac miraculos fals."}'
  );
  assert.equal(parsed.scores.scams_pseudoscience, 0.9);
  assert.equal(parsed.scores.clickbait_manipulation, 0.75);

  const verdict = evaluateVerdict(
    parsed.scores,
    {
      ...DEFAULT_SETTINGS,
      categories: {
        ...DEFAULT_SETTINGS.categories,
        scams_pseudoscience: true,
        clickbait_manipulation: true
      }
    },
    parsed.reason
  );
  assert.equal(verdict.shouldFilter, true);
  assert.deepEqual(
    verdict.matchedCategories.map((c) => c.id),
    ['scams_pseudoscience', 'clickbait_manipulation']
  );

  // Defaults: politics, negative sentiment, incitement, AI and scam/pharma content
  // are filtered; normal sales/ads, generic recommendations and clickbait stay off.
  assert.equal(DEFAULT_SETTINGS.categories.hate, true);
  assert.equal(DEFAULT_SETTINGS.categories.negativity, true);
  assert.equal(DEFAULT_SETTINGS.categories.politics, true);
  assert.equal(DEFAULT_SETTINGS.categories.ai_slop, true);
  assert.equal(DEFAULT_SETTINGS.categories.sales, false);
  assert.equal(DEFAULT_SETTINGS.categories.recommended, false);
  assert.equal(DEFAULT_SETTINGS.categories.scams_pseudoscience, true);
  assert.equal(DEFAULT_SETTINGS.categories.clickbait_manipulation, false);
  assert.equal(DEFAULT_SETTINGS.fastBlockSponsored, false);
  assert.equal(DEFAULT_SETTINGS.fastBlockLabeledAI, true);
  assert.equal(DEFAULT_SETTINGS.fastBlockRecommended, false);
  assert.equal(DEFAULT_SETTINGS.autoHideOnFacebook, true);

  const senior = SETTINGS_PROFILES.calm_senior;
  assert.equal(senior.displayMode, 'hide');
  assert.equal(senior.showVerdictBadge, false);
  assert.equal(senior.blockUnfollowedPosts, false);
  assert.match(senior.customInstructions, /medici reali/);
});

test('parseModelOutput recovers valid categories when reason is truncated by repetition loop', () => {
  const truncated = `{
    "categories": {
      "hate": 0,
      "negativity": 0,
      "politics": 0.85,
      "ai_slop": 0,
      "sales": 0,
      "recommended": 0,
      "scams_pseudoscience": 0,
      "clickbait_manipulation": 0.4
    },
    "reason": "Postare cu mesaj politic partizan de fel de fel de fel de`;

  const parsed = parseModelOutput(truncated);
  assert.equal(parsed.scores.politics, 0.85);
  assert.equal(parsed.scores.clickbait_manipulation, 0.4);
  assert.ok(parsed.reason.length > 0);
});

test('checkFastPath blocks fake "... Vezi mai mult" clickbait links instantly without AI', () => {
  const res = checkFastPath(
    { author: 'Pagina Blocată Test', text: 'A demisionat Ursula... Vezi mai mult', isFakeSeeMore: true },
    {
      ...DEFAULT_SETTINGS,
      categories: { ...DEFAULT_SETTINGS.categories, clickbait_manipulation: true }
    }
  );
  assert.equal(res.handled, true);
  assert.equal(res.shouldFilter, true);
  assert.equal(res.source, 'fake-see-more');
  assert.equal(res.matchedCategories[0].id, 'clickbait_manipulation');
});

test('checkFastPath matches Facebook profile URLs, profile IDs, and page slugs in blockedAuthors', () => {
  const settings = {
    ...DEFAULT_SETTINGS,
    blockedAuthors: [
      'https://www.facebook.com/profile.php?id=615000000000001',
      'https://www.facebook.com/pagina-blocata-test'
    ]
  };

  const blockedById = checkFastPath(
    {
      author: 'Elena Test',
      authorUrl: 'https://www.facebook.com/profile.php?id=615000000000001',
      text: 'Poze editate.'
    },
    settings
  );
  assert.equal(blockedById.handled, true);
  assert.equal(blockedById.shouldFilter, true);
  assert.equal(blockedById.source, 'blocked-author');

  const blockedBySlug = checkFastPath(
    {
      author: 'Pagina Blocată Test',
      authorUrl: 'https://www.facebook.com/pagina-blocata-test',
      text: 'Știre falsă.'
    },
    settings
  );
  assert.equal(blockedBySlug.handled, true);
  assert.equal(blockedBySlug.shouldFilter, true);
  assert.equal(blockedBySlug.source, 'blocked-author');

  const otherProfile = checkFastPath(
    {
      author: 'Prieten Real',
      authorUrl: 'https://www.facebook.com/profile.php?id=999999999999999',
      text: 'Bună dimineața!'
    },
    settings
  );
  assert.equal(otherProfile.handled, false);
});

test('checkFastPath blocks pharma fake-news ads but lets normal sales through', () => {
  const settings = { ...DEFAULT_SETTINGS };

  // VariCool / Calmare-style sponsored "miracle" product (emulgel + price + Sponsorizat)
  const variCool = {
    author: 'Sanatate din Natura',
    text: 'Black Friday la Calmare: 2 cutii VariCool Emulgel 300 ml la 109,90 lei în loc de 200 lei... Vezi mai mult',
    linkPreview: 'CALMARE.RO 2 cutii VariCool 300 ml – 109,90 lei. Plătești la livrare',
    isSponsored: true,
    hasCommercialCTA: true
  };
  const scam = checkFastPath(variCool, settings);
  assert.equal(scam.handled, true);
  assert.equal(scam.shouldFilter, true);
  assert.equal(scam.source, 'pharma-scam');
  assert.equal(scam.matchedCategories[0].id, 'scams_pseudoscience');
  assert.equal(scam.scores.scams_pseudoscience, 1);

  // Plain sales/ads must NOT be blocked by the fast path (sales category is off).
  const honey = {
    author: 'Honey-Land.net',
    text: 'CANTITATE MARE! Miere naturală direct de la producător, comandă acum.',
    isSponsored: true,
    hasCommercialCTA: true
  };
  assert.equal(checkFastPath(honey, settings).handled, false);

  const homeDecor = {
    author: 'La Mia Casa',
    text: 'Colecție nouă de decorațiuni, 20% reducere, livrare gratuită',
    isSponsored: true
  };
  assert.equal(checkFastPath(homeDecor, settings).handled, false);

  // Organic "miracle cure" post without price/ad signals is left for the AI.
  const organic = {
    author: 'Sanatate din Natura',
    text: 'Vindecă artrita în 3 zile cu acest leac minune'
  };
  assert.equal(checkFastPath(organic, settings).handled, false);
});
