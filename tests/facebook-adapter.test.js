import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ADAPTER_PATH = path.resolve(__dirname, '../extension/content/adapters/facebook.js');

// Minimal DOM mock supporting querySelectorAll, closest, attributes, and parent traversal
function createMockElement(tagName, attrs = {}, children = []) {
  const el = {
    tagName: tagName.toUpperCase(),
    attrs: { ...attrs },
    children: [],
    parentElement: null,
    getAttribute(name) {
      return name in this.attrs ? this.attrs[name] : null;
    },
    get textContent() {
      if (this._text !== undefined) return this._text;
      return this.children.map((c) => c.textContent).join(' ');
    },
    set textContent(v) {
      this._text = String(v);
    },
    closest(selector) {
      let curr = this;
      while (curr) {
        if (matchesSelector(curr, selector)) return curr;
        curr = curr.parentElement;
      }
      return null;
    },
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    },
    querySelectorAll(selector) {
      const results = [];
      const visit = (node) => {
        for (const child of node.children || []) {
          if (matchesSelector(child, selector)) {
            results.push(child);
          }
          visit(child);
        }
      };
      visit(this);
      return results;
    }
  };

  for (const child of children) {
    if (typeof child === 'string') {
      const txt = { tagName: '#TEXT', children: [], parentElement: el, textContent: child, getAttribute: () => null };
      el.children.push(txt);
    } else {
      child.parentElement = el;
      el.children.push(child);
    }
  }
  return el;
}

function matchesSingleSelector(el, sel) {
  if (!el || el.tagName === '#TEXT') return false;
  const parts = sel.trim().split(/\s+/);
  const last = parts[parts.length - 1];
  if (!matchesAtom(el, last)) return false;
  if (parts.length === 1) return true;
  // Walk ancestors for simple descendant chains like "h2 a"
  let curr = el.parentElement;
  for (let i = parts.length - 2; i >= 0; i--) {
    while (curr && !matchesAtom(curr, parts[i])) {
      curr = curr.parentElement;
    }
    if (!curr) return false;
    curr = curr.parentElement;
  }
  return true;
}

function matchesAtom(el, atom) {
  let rem = atom;
  const tagMatch = rem.match(/^([a-zA-Z0-9]+)/);
  if (tagMatch) {
    if (el.tagName !== tagMatch[1].toUpperCase()) return false;
    rem = rem.slice(tagMatch[1].length);
  }
  const attrRe = /\[([^=\]*^$]+)(?:([*^$]?=)"([^"]*)")?\]/g;
  let m;
  while ((m = attrRe.exec(rem)) !== null) {
    const [, attrName, op, expected] = m;
    const actual = el.getAttribute(attrName);
    if (actual === null) return false;
    if (op === '=' && actual !== expected) return false;
    if (op === '^=' && !actual.startsWith(expected)) return false;
    if (op === '*=' && !actual.includes(expected)) return false;
  }
  return true;
}

function matchesSelector(el, selector) {
  return selector.split(',').some((part) => matchesSingleSelector(el, part));
}

function loadAdapter() {
  const code = fs.readFileSync(ADAPTER_PATH, 'utf8');
  const sandbox = { globalThis: {}, URL };
  vm.runInNewContext(code, sandbox);
  return sandbox.globalThis.FBGBAdapters.facebook;
}

test('FacebookAdapter excludes nested comments and extracts post fields + cleans permalink', () => {
  const adapter = loadAdapter();

  const nestedComment = createMockElement('div', { role: 'article', 'aria-label': 'Comentariu de la Ion' }, [
    createMockElement('div', { dir: 'auto' }, ['Acesta este un comentariu ignorat'])
  ]);

  const post = createMockElement('div', { role: 'article' }, [
    createMockElement('h3', {}, [
      createMockElement('a', { href: 'https://www.facebook.com/pagina.test?__tn__=123' }, ['Pagina Test'])
    ]),
    createMockElement('span', {}, ['Sponsorizat']),
    createMockElement('div', { 'data-ad-preview': 'message' }, [
      'Ofertă specială de vară! Comandă acum.'
    ]),
    createMockElement('a', {
      href: 'https://www.facebook.com/pagina.test/posts/998877?fbclid=ABC123&__cft__[0]=XYZ'
    }, ['Vezi postarea']),
    createMockElement('img', {
      src: 'https://scontent.fotp3-2.fna.fbcdn.net/v/photo.jpg',
      alt: 'Cutie cu produse promoționale',
      width: '500',
      height: '400'
    }),
    nestedComment
  ]);

  const root = createMockElement('div', {}, [post]);
  const found = adapter.findPostElements(root);
  assert.equal(found.length, 1);

  const extracted = adapter.extractPost(found[0]);
  assert.ok(extracted);
  assert.equal(extracted.author, 'Pagina Test');
  assert.equal(extracted.isSponsored, true);
  assert.match(extracted.text, /Ofertă specială de vară/);
  assert.doesNotMatch(extracted.text, /comentariu ignorat/);
  assert.equal(extracted.permalink, 'https://www.facebook.com/pagina.test/posts/998877');
  assert.deepEqual(Array.from(extracted.imageAlts), ['Cutie cu produse promoționale']);
  assert.equal(extracted.imageUrls.length, 1);
  assert.match(extracted.hash, /^[0-9a-f]{16}$/);
});

test('FacebookAdapter handles Casa Ofertelor social header + CTA, Sugestii de grupuri widget, Sosoaca follow, and group/colored posts', () => {
  const adapter = loadAdapter();

  // 1. Casa Ofertelor with social context line + Sponsorizat + Cumpara CTA
  const casaPost = createMockElement('div', { role: 'article' }, [
    createMockElement('span', {}, ['Alexandru Curticapean urmărește Casa Ofertelor.']),
    createMockElement('h3', {}, [
      createMockElement('a', { href: 'https://www.facebook.com/casaofertelor' }, ['Casa Ofertelor'])
    ]),
    createMockElement('span', {}, ['Sponsorizat']),
    createMockElement('div', { 'data-ad-preview': 'message' }, ['Ceasul de Perete Panda aduce un strop de veselie.']),
    createMockElement('a', { role: 'button' }, ['Cumpără'])
  ]);
  const casaExtracted = adapter.extractPost(casaPost);
  assert.equal(casaExtracted.author, 'Casa Ofertelor');
  assert.equal(casaExtracted.isSponsored, true);
  assert.equal(casaExtracted.hasCommercialCTA, true);

  // 2. Sugestii de grupuri inside [role="feed"] without role="article"
  const suggestionWidget = createMockElement('div', {}, [
    createMockElement('span', {}, ['Sugestii de grupuri']),
    createMockElement('div', {}, ['Femei vaduve singure 55-65ani']),
    createMockElement('div', { role: 'button' }, ['Înscrie-te în grup']),
    createMockElement('div', { role: 'button' }, ['Înscrie-te în grup'])
  ]);
  const feedRoot = createMockElement('div', { role: 'feed' }, [suggestionWidget]);
  const foundFeed = adapter.findPostElements(feedRoot);
  assert.equal(foundFeed.length, 1);
  const widgetExtracted = adapter.extractPost(foundFeed[0]);
  assert.equal(widgetExtracted.isSuggestionWidget, true);
  assert.equal(widgetExtracted.suggestionTitle, 'Sugestii de grupuri');

  // 3. Diana Iovanovici Sosoaca - Oficial · Urmărește
  const sosoacaPost = createMockElement('div', { role: 'article' }, [
    createMockElement('h3', {}, [
      createMockElement('a', { href: 'https://www.facebook.com/sosoaca' }, ['Diana Iovanovici Șoșoacă - Oficial · Urmărește'])
    ]),
    createMockElement('div', { role: 'button' }, ['Urmărește']),
    createMockElement('div', { 'data-ad-preview': 'message' }, ['Salutări din Moscova!'])
  ]);
  const sosoacaExtracted = adapter.extractPost(sosoacaPost);
  assert.equal(sosoacaExtracted.author, 'Diana Iovanovici Șoșoacă - Oficial');
  assert.equal(sosoacaExtracted.isUnfollowed, true);

  // 4. Group + colored background post (CALIN GEORGESCU PRESEDINTELE NOSTRU / Ion Exemplu)
  const georgescuPost = createMockElement('div', { role: 'article' }, [
    createMockElement('h2', {}, [
      createMockElement('a', { href: 'https://www.facebook.com/groups/12345' }, ['CALIN GEORGESCU PRESEDINTELE NOSTRU'])
    ]),
    createMockElement('h3', {}, [
      createMockElement('a', { href: 'https://www.facebook.com/ion.exemplu' }, ['Ion Exemplu'])
    ]),
    createMockElement('div', { style: 'background: linear-gradient(orange, pink);' }, [
      'D,l Călin sunteți iubit de popor pentru roadele ce le aveți'
    ])
  ]);
  const georgescuExtracted = adapter.extractPost(georgescuPost);
  assert.equal(georgescuExtracted.groupName, 'CALIN GEORGESCU PRESEDINTELE NOSTRU');
  assert.equal(georgescuExtracted.author, 'Ion Exemplu');
  assert.match(georgescuExtracted.text, /sunteți iubit de popor/);

  // 5. Affidea Hospitals - Metropolitan
  const affideaPost = createMockElement('div', { role: 'article' }, [
    createMockElement('h3', {}, [
      createMockElement('a', { href: 'https://www.facebook.com/affidea' }, ['Affidea Hospitals - Metropolitan'])
    ]),
    createMockElement('div', { 'data-ad-preview': 'message' }, [
      'Fibroscopia nazo-faringo-laringiană este o investigație endoscopică minim invazivă.'
    ]),
    createMockElement('img', { src: 'https://scontent.fna.fbcdn.net/affidea.jpg', width: '600', height: '600' })
  ]);
  const affideaExtracted = adapter.extractPost(affideaPost);
  assert.equal(affideaExtracted.author, 'Affidea Hospitals - Metropolitan');
  assert.match(affideaExtracted.text, /Fibroscopia/);
});

test('FacebookAdapter handles modern feed containers (aria-posinset, Poate ii cunosti, structural fallback) and CTA span rules', () => {
  const adapter = loadAdapter();

  // 1. Modern feed without role="article": [aria-posinset] + [role="feed"] > div ("Poate ii cunosti")
  const superProduse = createMockElement('div', { 'aria-posinset': '1' }, [
    createMockElement('h3', {}, [
      createMockElement('a', { href: 'https://www.facebook.com/superproduse' }, ['Super Produse'])
    ]),
    createMockElement('span', {}, ['Sponsorizat']),
    createMockElement('div', { 'data-ad-preview': 'message' }, ['50% reducere - stoc limitat']),
    createMockElement('a', { href: 'https://superproduse.ro', role: 'link' }, [
      createMockElement('span', {}, ['Cumpără'])
    ])
  ]);

  const poateIiCunosti = createMockElement('div', {}, [
    createMockElement('span', {}, ['Poate îi cunoști']),
    createMockElement('div', {}, ['Ion Popescu · Adaugă prieten'])
  ]);

  const modernFeed = createMockElement('div', { role: 'feed' }, [superProduse, poateIiCunosti]);
  const foundModern = adapter.findPostElements(modernFeed);
  assert.equal(foundModern.length, 2);

  const spExtracted = adapter.extractPost(foundModern[0]);
  assert.equal(spExtracted.author, 'Super Produse');
  assert.equal(spExtracted.isSponsored, true);
  assert.equal(spExtracted.hasCommercialCTA, true);

  const pykExtracted = adapter.extractPost(foundModern[1]);
  assert.equal(pykExtracted.isSuggestionWidget, true);
  assert.equal(pykExtracted.suggestionTitle, 'Poate îi cunoști');

  // 2. Plain span "cumpără" in normal prose (NOT inside a button/link) must NOT trigger CTA
  const normalPost = createMockElement('div', { role: 'article' }, [
    createMockElement('h3', {}, ['Ion']),
    createMockElement('div', { 'data-ad-preview': 'message' }, [
      'Azi am fost la piață și toată lumea ',
      createMockElement('span', {}, ['cumpără']),
      ' roșii proaspete.'
    ])
  ]);
  const normalExtracted = adapter.extractPost(normalPost);
  assert.equal(normalExtracted.hasCommercialCTA, false);

  // 3. Structural fallback inside [role="main"] when neither role="article", aria-posinset, nor role="feed" exists
  const unit1 = createMockElement('div', {}, [
    createMockElement('div', {}, [
      createMockElement('h3', {}, ['Pagina Unu']),
      createMockElement('div', { 'aria-label': 'Acțiuni pentru această postare' }, ['...']),
      createMockElement('div', { 'data-ad-preview': 'message' }, ['Text complet al primei postări fără role article.'])
    ])
  ]);
  const unit2 = createMockElement('div', {}, [
    createMockElement('div', {}, [
      createMockElement('h3', {}, ['Pagina Doi']),
      createMockElement('div', { 'aria-label': 'Actions for this post' }, ['...']),
      createMockElement('div', { 'data-ad-preview': 'message' }, ['Text complet al celei de-a doua postări.'])
    ])
  ]);
  const feedList = createMockElement('div', {}, [unit1, unit2]);
  const mainEl = createMockElement('div', { role: 'main' }, [feedList]);
  const docEl = createMockElement('div', {}, [mainEl]);

  const foundFallback = adapter.findPostElements(docEl);
  assert.equal(foundFallback.length, 2);
  assert.equal(adapter.extractPost(foundFallback[0]).author, 'Pagina Unu');
  assert.equal(adapter.extractPost(foundFallback[1]).author, 'Pagina Doi');
});

test('FacebookAdapter does not mistake bold/heading body text for author on group posts', () => {
  const adapter = loadAdapter();

  const groupPost = createMockElement('div', { role: 'article' }, [
    createMockElement('h2', {}, [
      createMockElement('a', { href: 'https://www.facebook.com/groups/999' }, ['Obiecte vechi din COMUNISM'])
    ]),
    createMockElement('span', {}, [
      createMockElement('strong', {}, [
        createMockElement('a', { href: 'https://www.facebook.com/maria.exemplu' }, ['Maria Exemplu'])
      ])
    ]),
    createMockElement('div', { 'data-ad-preview': 'message' }, [
      createMockElement('h3', {}, ['Cuier thonet si masa 350 ron azi, Bucuresti'])
    ])
  ]);

  const extracted = adapter.extractPost(groupPost);
  assert.equal(extracted.groupName, 'Obiecte vechi din COMUNISM');
  assert.equal(extracted.author, 'Maria Exemplu');
  assert.match(extracted.text, /Cuier thonet si masa 350 ron/);
});

test('FacebookAdapter detects real SVG/decoy Facebook ad structure (Confortis) alongside normal posts without AI', () => {
  const adapter = loadAdapter();

  const normalPost = createMockElement('div', { role: 'article' }, [
    createMockElement('h3', {}, [
      createMockElement('a', { href: 'https://www.facebook.com/ion' }, ['Ion Popescu'])
    ]),
    createMockElement('div', { 'aria-label': 'Acţiuni pentru această postare creată de Ion Popescu' }, ['...']),
    createMockElement('div', { 'data-ad-preview': 'message' }, ['Salutare tuturor! Ce mai faceți azi?'])
  ]);

  const decoyBlock = () => createMockElement('div', { 'aria-hidden': 'true', 'data-0': '0', 'data-1': '1' }, [
    createMockElement('blockquote', {}, ['Facebook'])
  ]);

  const confortisAd = createMockElement('div', {}, [
    decoyBlock(),
    decoyBlock(),
    decoyBlock(),
    decoyBlock(),
    createMockElement('div', { 'data-ad-rendering-role': 'profile_name' }, [
      createMockElement('h4', {}, [
        createMockElement('a', { href: 'https://www.facebook.com/profile.php?id=615000000000002' }, [
          'Confortis - Fotolii Masaj Profesionale'
        ])
      ])
    ]),
    createMockElement('a', { href: '/ads/about/?__cft__[0]=AZjo' }, [
      createMockElement('span', { 'aria-labelledby': '_r_11k_' }, [''])
    ]),
    createMockElement('div', { 'aria-label': 'Acţiuni pentru această postare creată de Confortis - Fotolii Masaj Profesionale' }, ['...']),
    createMockElement('a', { 'aria-label': 'Ascunde postarea de la Confortis - Fotolii Masaj Profesionale', href: '#' }, ['×']),
    createMockElement('div', { 'data-ad-preview': 'message' }, [
      'Corpul tău muncește zilnic - la birou, la volan sau ore întregi în picioare.'
    ]),
    createMockElement('div', { 'data-ad-rendering-role': 'cta-' }, [
      createMockElement('object', { type: 'nested/pressable' }, [
        createMockElement('a', { href: 'https://l.facebook.com/l.php?u=test' }, [''])
      ])
    ])
  ]);

  const feedContainer = createMockElement('div', {}, [normalPost, confortisAd]);
  const mainEl = createMockElement('div', { role: 'main' }, [feedContainer]);
  const docEl = createMockElement('div', {}, [mainEl]);

  const found = adapter.findPostElements(docEl);
  assert.equal(found.length, 2);

  const adExtracted = adapter.extractPost(found[1]);
  assert.equal(adExtracted.author, 'Confortis - Fotolii Masaj Profesionale');
  assert.equal(adExtracted.isSponsored, true);
  assert.equal(adExtracted.hasCommercialCTA, true);

  // Organic post containing anti-adblock decoy blocks (without /ads/about or Sponsorizat) must NOT trigger isSponsored
  const organicWithDecoy = createMockElement('div', { role: 'article' }, [
    decoyBlock(),
    decoyBlock(),
    decoyBlock(),
    createMockElement('h2', {}, [
      createMockElement('a', { href: 'https://www.facebook.com/groups/sell' }, ['DE VÂNZARE ÎN NICOLAE BĂLCESCU'])
    ]),
    createMockElement('h4', {}, [
      createMockElement('a', { href: 'https://www.facebook.com/elena.exemplu' }, ['Elena Exemplu'])
    ]),
    createMockElement('div', { 'data-ad-preview': 'message' }, ['Ouă de găină 1, 50 buc!'])
  ]);
  const organicExtracted = adapter.extractPost(organicWithDecoy);
  assert.equal(organicExtracted.isSponsored, false);
  assert.equal(organicExtracted.hasCommercialCTA, false);
});

test('FacebookAdapter detects follow suffix in header headings (Telepatia Universului · Urmărește)', () => {
  const adapter = loadAdapter();

  const post = createMockElement('div', { role: 'article' }, [
    createMockElement('h3', {}, [
      createMockElement('a', { href: 'https://www.facebook.com/telepatia' }, ['Telepatia Universului']),
      createMockElement('span', {}, [' · Urmărește'])
    ]),
    createMockElement('div', { 'data-ad-preview': 'message' }, [
      'Geometria holografică a paranormalului: oglinda reflexiei paradoxale.'
    ])
  ]);

  const extracted = adapter.extractPost(post);
  assert.equal(extracted.author, 'Telepatia Universului');
  assert.equal(extracted.isUnfollowed, true);
});

test('FacebookAdapter detects Facebook native Conținut AI / AI info label in header without false positives in post body', () => {
  const adapter = loadAdapter();

  const xenoPost = createMockElement('div', { role: 'article' }, [
    createMockElement('h3', {}, [
      createMockElement('a', { href: 'https://www.facebook.com/xenosphere' }, ['XenoSphere'])
    ]),
    createMockElement('div', {}, [
      createMockElement('span', {}, ['Conținut AI · 8h'])
    ]),
    createMockElement('div', { 'data-ad-preview': 'message' }, [
      'No one had ever read them a bedtime story before. Until tonight.'
    ])
  ]);
  const xenoExtracted = adapter.extractPost(xenoPost);
  assert.equal(xenoExtracted.author, 'XenoSphere');
  assert.equal(xenoExtracted.isLabeledAI, true);

  // Body text saying "Conținut AI" must NOT trigger header label detection
  const humanPost = createMockElement('div', { role: 'article' }, [
    createMockElement('h3', {}, [
      createMockElement('a', { href: 'https://www.facebook.com/alex' }, ['Alex Popescu'])
    ]),
    createMockElement('div', { 'data-ad-preview': 'message' }, [
      createMockElement('span', {}, ['Conținut AI']),
      ' este un subiect discutat azi la conferință.'
    ])
  ]);
  const humanExtracted = adapter.extractPost(humanPost);
  assert.equal(humanExtracted.isLabeledAI, false);

  // 40 decoy blocks (200+ DOM nodes) preceding Retete Gustoase Ro + "Conținut AI · 2zile"
  const decoyWall = Array.from({ length: 40 }, () =>
    createMockElement('div', { 'aria-hidden': 'true', 'data-0': '0', 'data-1': '1' }, [
      createMockElement('blockquote', {}, [
        createMockElement('span', {}, [createMockElement('span', {}, ['Facebook'])])
      ]),
      createMockElement('div', { role: 'button' }, [''])
    ])
  );
  const retetePost = createMockElement('div', { role: 'article' }, [
    ...decoyWall,
    createMockElement('h4', {}, [
      createMockElement('a', { href: 'https://www.facebook.com/retetegustoase' }, ['Retete Gustoase Ro'])
    ]),
    createMockElement('div', {}, [
      createMockElement('span', {}, ['Conținut AI · 2zile'])
    ]),
    createMockElement('div', { 'data-ad-preview': 'message' }, [
      'Mai știi cum se cheamă și care erau regulile jocului?'
    ])
  ]);
  const reteteExtracted = adapter.extractPost(retetePost);
  assert.equal(reteteExtracted.author, 'Retete Gustoase Ro');
  assert.equal(reteteExtracted.isLabeledAI, true);
  assert.equal(reteteExtracted.isSponsored, false);
});

test('FacebookAdapter detects fake "... Vezi mai mult" plain-text clickbait while sparing genuine expand buttons', () => {
  const adapter = loadAdapter();

  const fakePost = createMockElement('div', { 'aria-posinset': '4' }, [
    createMockElement('h4', {}, [
      createMockElement('a', { href: 'https://www.facebook.com/pagina-blocata-test' }, ['Pagina Blocată Test'])
    ]),
    createMockElement('div', { 'data-ad-rendering-role': 'story_message' }, [
      createMockElement('div', {}, [
        'A demisionat Ursula von der Leyen? Ce se știe despre anunțul care... Vezi mai mult'
      ])
    ]),
    createMockElement('a', { href: 'https://www.facebook.com/photo/?fbid=100000000000001' }, ['Link'])
  ]);
  const fakeExtracted = adapter.extractPost(fakePost);
  assert.equal(fakeExtracted.isFakeSeeMore, true);

  const realPost = createMockElement('div', { 'aria-posinset': '5' }, [
    createMockElement('h4', {}, [
      createMockElement('a', { href: 'https://www.facebook.com/gradina' }, ['Grădina Bunicului'])
    ]),
    createMockElement('div', { 'data-ad-rendering-role': 'story_message' }, [
      'Astăzi am altoit merii și perii din livadă și vă arătăm metoda… ',
      createMockElement('div', { role: 'button' }, ['Vezi mai mult'])
    ])
  ]);
  const realExtracted = adapter.extractPost(realPost);
  assert.equal(realExtracted.isFakeSeeMore, false);
});

test('FacebookAdapter strips hidden decoy hashes/domains and ignores Stories tray', () => {
  const adapter = loadAdapter();

  const hiddenTrap = createMockElement('div', { 'aria-hidden': 'true' }, [
    createMockElement('div', { 'data-ad-rendering-role': 'story_message' }, [
      'C7HB9bkwYapr7E2YJXih8fgSvSuJ3rO6JjJPiCeIACGDi2hTycCcTb6c10Vt3rU0OxEk28'
    ]),
    createMockElement('a', { href: '?__cft__[0]=AZtest#?fje', target: '_blank' }, [
      createMockElement('span', {}, ['wAeZG9.com']),
      createMockElement('span', {}, ['Fotografii din postarea lui Test'])
    ])
  ]);

  const cleanPost = createMockElement('div', { 'aria-posinset': '8' }, [
    createMockElement('h4', {}, [
      createMockElement('a', { href: 'https://www.facebook.com/groups/natura' }, ['Frumusețile României'])
    ]),
    hiddenTrap,
    createMockElement('div', { 'data-ad-rendering-role': 'story_message' }, ['Lacul Colibița dimineața devreme.'])
  ]);

  const extracted = adapter.extractPost(cleanPost);
  assert.equal(extracted.text, 'Lacul Colibița dimineața devreme.');
  assert.equal(extracted.linkPreview, '');

  const storiesTray = createMockElement('div', { 'aria-label': 'Povești' }, [
    createMockElement('a', { href: 'https://www.facebook.com/stories/111' }, ['Maria Monica']),
    createMockElement('a', { href: 'https://www.facebook.com/stories/222' }, ['Stelian State'])
  ]);
  const feed = createMockElement('div', { role: 'feed' }, [storiesTray, cleanPost]);
  const found = adapter.findPostElements(feed);
  assert.equal(found.length, 1);
  assert.equal(found[0], cleanPost);
});

test('FacebookAdapter computes collision-safe dedupKeys for cross-posted listings with same CDN photo', () => {
  const adapter = loadAdapter();

  const post1 = createMockElement('div', { 'aria-posinset': '10' }, [
    createMockElement('h4', {}, [
      createMockElement('a', { href: 'https://www.facebook.com/groups/bijuterii1' }, ['bijuterii argint'])
    ]),
    createMockElement('div', { 'data-ad-rendering-role': 'profile_name' }, [
      createMockElement('a', { href: 'https://www.facebook.com/diverse' }, ['Diverse Obiecte Adunate'])
    ]),
    createMockElement('div', { 'data-ad-rendering-role': 'story_message' }, ['Esprit Functional ... Vezi mai mult']),
    createMockElement('img', {
      src: 'https://scontent.fbcm1-1.fna.fbcdn.net/v/t39.30808-6/933948312_2403981790359885_6005118741149364817_n.jpg?stp=dst-jpg_p526x296',
      width: '526',
      height: '526'
    })
  ]);

  const post2 = createMockElement('div', { 'aria-posinset': '11' }, [
    createMockElement('h4', {}, [
      createMockElement('a', { href: 'https://www.facebook.com/groups/bijuterii2' }, ['Bijuterii Vechi Autentice'])
    ]),
    createMockElement('div', { 'data-ad-rendering-role': 'profile_name' }, [
      createMockElement('a', { href: 'https://www.facebook.com/diverse' }, ['Diverse Obiecte Adunate'])
    ]),
    createMockElement('div', { 'data-ad-rendering-role': 'story_message' }, ['Esprit Functional ... Vezi mai mult']),
    createMockElement('img', {
      src: 'https://scontent.fotp3-2.fna.fbcdn.net/v/t39.30808-6/933948312_2403981790359885_6005118741149364817_n.jpg?stp=c0.0.500.500a',
      width: '500',
      height: '500'
    })
  ]);

  const ext1 = adapter.extractPost(post1);
  const ext2 = adapter.extractPost(post2);
  assert.ok(ext1.dedupKeys.some((k) => k.startsWith('img:')));
  assert.equal(ext1.dedupKeys[0], ext2.dedupKeys[0]);

  // Two distinct photos with the same short greeting must NOT produce colliding dedupKeys
  const greetingA = adapter.computeDedupKeys({
    author: 'Ion',
    text: 'Bună dimineața!',
    imageUrls: ['https://scontent.fbcm1-1.fna.fbcdn.net/v/t39/111111111_222222222_333333333_n.jpg?stp=a']
  });
  const greetingB = adapter.computeDedupKeys({
    author: 'Ion',
    text: 'Bună dimineața!',
    imageUrls: ['https://scontent.fbcm1-1.fna.fbcdn.net/v/t39/444444444_555555555_666666666_n.jpg?stp=b']
  });
  assert.notEqual(greetingA[0], greetingB[0]);
  assert.equal(greetingA.length, 1);
  assert.equal(greetingB.length, 1);
});

test('FacebookAdapter skips loading skeletons (role=article shimmer / loading-state) until hydrated', () => {
  const adapter = loadAdapter();

  const emptyArticleSkeleton = createMockElement('div', { role: 'article' }, [
    createMockElement('div', {}, [''])
  ]);
  const progressSkeleton = createMockElement('div', { 'aria-posinset': '2' }, [
    createMockElement('div', { 'data-visualcompletion': 'loading-state', role: 'progressbar' }, ['Se încarcă...'])
  ]);

  assert.equal(adapter.isLoadingSkeleton(emptyArticleSkeleton), true);
  assert.equal(adapter.isLoadingSkeleton(progressSkeleton), true);

  const realPost = createMockElement('div', { 'aria-posinset': '1' }, [
    createMockElement('h3', {}, [
      createMockElement('a', { href: 'https://www.facebook.com/pagina.curata' }, ['Pagina Curată'])
    ]),
    createMockElement('div', { 'data-ad-rendering-role': 'story_message' }, [
      'Astăzi am pregătit o rețetă simplă de plăcintă cu mere.'
    ]),
    createMockElement('img', { src: 'https://scontent.fna.fbcdn.net/v/placinta.jpg', width: '500', height: '400' })
  ]);

  const feed = createMockElement('div', { role: 'feed' }, [realPost, emptyArticleSkeleton, progressSkeleton]);
  const initialFound = adapter.findPostElements(feed);
  assert.equal(initialFound.length, 1);
  assert.equal(initialFound[0], realPost);

  // Simulate hydration of emptyArticleSkeleton into a real post
  const hydratedAuthor = createMockElement('h3', {}, [
    createMockElement('a', { href: 'https://www.facebook.com/bucatarie' }, ['Rețete de Casă'])
  ]);
  const hydratedMsg = createMockElement('div', { 'data-ad-rendering-role': 'story_message' }, [
    'Sfaturi utile pentru grădinărit în luna decembrie.'
  ]);
  const hydratedImg = createMockElement('img', {
    src: 'https://scontent.fna.fbcdn.net/v/gradina.jpg',
    width: '500',
    height: '400'
  });
  hydratedAuthor.parentElement = emptyArticleSkeleton;
  hydratedMsg.parentElement = emptyArticleSkeleton;
  hydratedImg.parentElement = emptyArticleSkeleton;
  emptyArticleSkeleton.children.push(hydratedAuthor, hydratedMsg, hydratedImg);

  assert.equal(adapter.isLoadingSkeleton(emptyArticleSkeleton), false);
  const afterHydration = adapter.findPostElements(feed);
  assert.equal(afterHydration.length, 2);
  assert.equal(afterHydration[1], emptyArticleSkeleton);
  const extracted = adapter.extractPost(emptyArticleSkeleton);
  assert.equal(extracted.author, 'Rețete de Casă');
  assert.match(extracted.text, /grădinărit/);
});

test('FacebookAdapter ignores articles/widgets inside Messenger chat popups and Messages UI', () => {
  const adapter = loadAdapter();

  const mwChatPopup = createMockElement('div', { 'data-pagelet': 'MWChatTab' }, [
    createMockElement('div', { role: 'dialog', 'aria-label': 'Conversație cu Maria' }, [
      createMockElement('div', { role: 'article' }, [
        createMockElement('h3', {}, ['Maria']),
        createMockElement('div', { 'data-ad-preview': 'message' }, ['Salut, ne auzim mâine la cafea!'])
      ])
    ])
  ]);

  const messengerDock = createMockElement('div', { role: 'region', 'aria-label': 'Messenger' }, [
    createMockElement('div', { role: 'article' }, [
      createMockElement('div', { 'data-ad-preview': 'message' }, ['Mesaj privat important de la familie'])
    ])
  ]);

  const normalFeedPost = createMockElement('div', { 'aria-posinset': '1' }, [
    createMockElement('h3', {}, [
      createMockElement('a', { href: 'https://www.facebook.com/gradinarit' }, ['Grădinărit Simplu'])
    ]),
    createMockElement('div', { 'data-ad-rendering-role': 'story_message' }, ['Cum îngrijim trandafirii iarna.']),
    createMockElement('img', { src: 'https://scontent.fna.fbcdn.net/v/rose.jpg', width: '500', height: '400' })
  ]);

  const doc = createMockElement('div', {}, [mwChatPopup, messengerDock, normalFeedPost]);
  assert.equal(adapter.isInsideMessagingUI(mwChatPopup), true);
  assert.equal(adapter.isInsideMessagingUI(mwChatPopup.querySelector('[role="article"]')), true);
  assert.equal(adapter.isInsideMessagingUI(messengerDock.querySelector('[role="article"]')), true);
  assert.equal(adapter.isInsideMessagingUI(normalFeedPost), false);

  const found = adapter.findPostElements(doc);
  assert.equal(found.length, 1);
  assert.equal(found[0], normalFeedPost);
});

test('FacebookAdapter finds native Facebook Hide post button while ignoring decoys, comments, and FBGB UI', () => {
  const adapter = loadAdapter();

  const decoyBtn = createMockElement('div', { 'aria-hidden': 'true', 'data-0': '0' }, [
    createMockElement('a', { role: 'link', 'aria-label': 'Ascunde postarea de la Decoy' }, ['X'])
  ]);
  const fbgbUiBtn = createMockElement('div', { class: 'fbgb-ui' }, [
    createMockElement('button', { 'aria-label': 'Ascunde postarea' }, ['FBGB'])
  ]);
  const commentBtn = createMockElement('div', { role: 'article', 'aria-label': 'Comentariu de la Ana' }, [
    createMockElement('div', { role: 'button', 'aria-label': 'Hide post' }, ['X'])
  ]);
  const realHideLink = createMockElement('a', {
    href: '#',
    role: 'link',
    'aria-label': 'Ascunde postarea de la Pagina Blocată Test'
  }, ['X']);

  const roPost = createMockElement('div', { 'aria-posinset': '2' }, [
    decoyBtn,
    fbgbUiBtn,
    commentBtn,
    realHideLink
  ]);
  assert.equal(adapter.findNativeHideButton(roPost), realHideLink);

  const enHideBtn = createMockElement('div', { role: 'button', 'aria-label': 'Hide post' }, ['X']);
  const enPost = createMockElement('div', { role: 'article' }, [enHideBtn]);
  assert.equal(adapter.findNativeHideButton(enPost), enHideBtn);

  const withoutHide = createMockElement('div', { role: 'article' }, [
    createMockElement('div', { 'data-ad-preview': 'message' }, ['Postare simplă fără buton nativ.'])
  ]);
  assert.equal(adapter.findNativeHideButton(withoutHide), null);
});
