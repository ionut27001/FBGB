import test from 'node:test';
import assert from 'node:assert/strict';

import {
  HARDWARE_PROFILES,
  manualRuntime,
  normalizeHardware,
  runtimeFromHardware
} from '../extension/shared/hardware.js';
import { DEFAULT_SETTINGS } from '../extension/shared/constants.js';

test('hardware profiles adapt model, vision and parallelism to dock vs laptop', () => {
  const dock = runtimeFromHardware(
    {
      profile: 'dock',
      vramMB: 10240,
      gpus: [{ name: 'NVIDIA GeForce RTX 3080', vramMB: 10240 }]
    },
    { ...DEFAULT_SETTINGS }
  );
  assert.equal(dock.key, 'dock');
  assert.equal(dock.model, 'gemma3:4b');
  assert.equal(dock.vision, true);
  assert.equal(dock.concurrency, 4);
  assert.equal(dock.batch, 4);
  assert.equal(dock.imageSide, 896);

  // RTX 3050 Ti 4 GB: Vision was measured to be unusably slow there, so the
  // laptop profile keeps gemma3:4b text-only, 1 request at a time, batch 2.
  const laptop = runtimeFromHardware({ profile: 'laptop', vramMB: 4096 }, { ...DEFAULT_SETTINGS });
  assert.equal(laptop.key, 'laptop');
  assert.equal(laptop.model, 'gemma3:4b');
  assert.equal(laptop.vision, false);
  assert.equal(laptop.concurrency, 1);
  assert.equal(laptop.batch, 2);
  assert.equal(laptop.ctx, 2048);

  const cpu = runtimeFromHardware({ profile: 'cpu', vramMB: 0 }, { ...DEFAULT_SETTINGS });
  assert.equal(cpu.key, 'cpu');
  assert.equal(cpu.model, 'qwen2.5:3b');
  assert.equal(cpu.vision, false);
  assert.equal(cpu.concurrency, 1);
  assert.equal(cpu.batch, 1);
});

test('manual mode and unknown profiles keep the user settings', () => {
  assert.equal(DEFAULT_SETTINGS.autoHardware, true);

  // autoHardware: false -> user's own model/vision are respected
  const manual = runtimeFromHardware(
    { profile: 'laptop' },
    { ...DEFAULT_SETTINGS, autoHardware: false, model: 'gemma3:4b', visionEnabled: true }
  );
  assert.equal(manual.key, 'manual');
  assert.equal(manual.model, 'gemma3:4b');
  assert.equal(manual.vision, true);

  // watcher unreachable -> keep user settings instead of guessing
  const none = runtimeFromHardware(null, {
    ...DEFAULT_SETTINGS,
    model: 'gemma3:4b',
    visionEnabled: true
  });
  assert.equal(none.key, 'manual');
  assert.equal(none.model, 'gemma3:4b');
  assert.equal(none.vision, true);

  assert.equal(manualRuntime({ model: 'qwen2.5:3b', visionEnabled: false }).key, 'manual');
  assert.equal(normalizeHardware({ profile: 'nope' }), null);
  assert.equal(normalizeHardware(null), null);
  assert.equal(normalizeHardware({ profile: 'dock' }).key, 'dock');
  assert.equal(HARDWARE_PROFILES.dock.model, 'gemma3:4b');
  assert.equal(HARDWARE_PROFILES.dock.vision, true);
  assert.equal(HARDWARE_PROFILES.laptop.model, 'gemma3:4b');
  assert.equal(HARDWARE_PROFILES.laptop.vision, false);
});
