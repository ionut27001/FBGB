import test from 'node:test';
import assert from 'node:assert/strict';

import { mergeSettings } from '../extension/shared/storage.js';
import {
  DEFAULT_SETTINGS,
  FILTER_PRESET,
  modelSupportsVision,
  SETTINGS_VERSION
} from '../extension/shared/constants.js';

test('mergeSettings migrates legacy installs to the main filter preset', () => {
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
  assert.deepEqual(migrated.categories, FILTER_PRESET.categories);
  assert.equal(migrated.fastBlockSponsored, false);
  assert.equal(migrated.fastBlockLabeledAI, true);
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
  // vision is on: images/video posters are analyzed when the model supports it
  assert.equal(migrated.visionEnabled, true);
  assert.equal(migrated.autoHardware, true);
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
  assert.equal(afterMigration.categories.ai_slop, true);
});

test('fresh installs default to the main filter preset', () => {
  const fresh = mergeSettings(undefined);
  assert.deepEqual(fresh.categories, FILTER_PRESET.categories);
  assert.equal(fresh.fastBlockSponsored, false);
  assert.equal(fresh.fastBlockLabeledAI, true);
  assert.equal(fresh.dedupePosts, false);
  assert.equal(fresh.blurWhileScanning, true);
  assert.equal(fresh.showScanningBadge, false);
  assert.equal(fresh.showVerdictBadge, false);
  assert.equal(fresh.autoHideOnFacebook, true);
  assert.equal(fresh.fastBlockRoPolitics, true);
  assert.equal(fresh.autoHardware, true);
});

test('modelSupportsVision only enables image analysis for vision-capable models', () => {
  assert.equal(modelSupportsVision('gemma3:4b'), true);
  assert.equal(modelSupportsVision('qwen2.5vl:3b'), true);
  assert.equal(modelSupportsVision('llava:7b'), true);
  assert.equal(modelSupportsVision('qwen2.5:3b'), false);
  assert.equal(modelSupportsVision('llama3.2:3b'), false);
});
