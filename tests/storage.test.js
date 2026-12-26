import test from 'node:test';
import assert from 'node:assert/strict';

import { mergeSettings } from '../extension/shared/storage.js';
import {
  DEFAULT_SETTINGS,
  FILTER_ONLY_POLITICS_NEGATIVE,
  SETTINGS_VERSION
} from '../extension/shared/constants.js';

test('mergeSettings migrates legacy installs to politics + negative + incitement only', () => {
  const legacy = {
    allowPersonalSales: true,
    apiKey: 'sk-test',
    autoHideOnFacebook: true,
    blurWhileScanning: true,
    blockUnfollowedPosts: true,
    dedupePosts: true,
    displayMode: 'banner',
    endpoint: 'http://localhost:11434',
    fastBlockLabeledAI: true,
    fastBlockRecommended: true,
    fastBlockRoPolitics: true,
    fastBlockSponsored: true,
    model: 'gemma3:4b',
    provider: 'ollama',
    threshold: 0.65,
    visionEnabled: true,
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
    blockedKeywords: ['crypto'],
    blockedAuthors: ['Pagina Blocată'],
    whitelistedAuthors: ['Prieten']
  };

  const migrated = mergeSettings(legacy);

  assert.equal(migrated.settingsVersion, SETTINGS_VERSION);
  assert.deepEqual(migrated.categories, FILTER_ONLY_POLITICS_NEGATIVE.categories);
  assert.equal(migrated.fastBlockSponsored, false);
  assert.equal(migrated.fastBlockLabeledAI, false);
  assert.equal(migrated.fastBlockRecommended, false);
  assert.equal(migrated.blockUnfollowedPosts, false);
  assert.equal(migrated.dedupePosts, false);
  assert.equal(migrated.blurWhileScanning, true);
  assert.equal(migrated.showScanningBadge, false);
  assert.equal(migrated.showVerdictBadge, false);
  assert.equal(migrated.fastBlockRoPolitics, true);

  // user data / model configuration must survive the migration
  assert.equal(migrated.provider, 'ollama');
  assert.equal(migrated.model, 'gemma3:4b');
  assert.equal(migrated.apiKey, 'sk-test');
  assert.equal(migrated.threshold, 0.65);
  // vision is turned off for the three text-only themes (local 4 GB model is far too slow with images)
  assert.equal(migrated.visionEnabled, false);
  assert.equal(migrated.displayMode, 'hide');
  assert.equal(migrated.autoHideOnFacebook, true);
  assert.deepEqual(migrated.blockedKeywords, ['crypto']);
  assert.deepEqual(migrated.blockedAuthors, ['Pagina Blocată']);
  assert.deepEqual(migrated.whitelistedAuthors, ['Prieten']);
});

test('mergeSettings keeps explicit choices made after migration', () => {
  const afterMigration = mergeSettings({
    ...DEFAULT_SETTINGS,
    settingsVersion: SETTINGS_VERSION,
    categories: {
      ...DEFAULT_SETTINGS.categories,
      sales: true,
      clickbait_manipulation: true
    }
  });

  assert.equal(afterMigration.settingsVersion, SETTINGS_VERSION);
  assert.equal(afterMigration.categories.sales, true);
  assert.equal(afterMigration.categories.clickbait_manipulation, true);
  assert.equal(afterMigration.categories.politics, true);
  assert.equal(afterMigration.categories.ai_slop, false);
});

test('fresh installs default to only the three requested themes', () => {
  const fresh = mergeSettings(undefined);
  assert.deepEqual(fresh.categories, FILTER_ONLY_POLITICS_NEGATIVE.categories);
  assert.equal(fresh.fastBlockSponsored, false);
  assert.equal(fresh.dedupePosts, false);
  assert.equal(fresh.blurWhileScanning, true);
  assert.equal(fresh.showScanningBadge, false);
  assert.equal(fresh.showVerdictBadge, false);
  assert.equal(fresh.autoHideOnFacebook, true);
  assert.equal(fresh.fastBlockRoPolitics, true);
});
