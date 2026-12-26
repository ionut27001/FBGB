import test from 'node:test';
import assert from 'node:assert/strict';

import {
  classifyWithLLM,
  testConnectionAndListModels
} from '../extension/shared/llm-client.js';
import { DEFAULT_SETTINGS } from '../extension/shared/constants.js';

test('classifyWithLLM sends optimized Ollama /api/chat payload with optional images', async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = '';
  let capturedBody = null;

  globalThis.fetch = async (url, init) => {
    capturedUrl = url;
    capturedBody = JSON.parse(init.body);
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          message: {
            content: JSON.stringify({
              categories: {
                hate: 0,
                negativity: 0.1,
                politics: 0,
                ai_slop: 0.88,
                sales: 0
              },
              reason: 'Imagine și text tipic generate cu AI.'
            })
          }
        };
      }
    };
  };

  try {
    const res = await classifyWithLLM({
      post: { author: 'Page', text: 'Look at this miracle cake!' },
      settings: {
        ...DEFAULT_SETTINGS,
        provider: 'ollama',
        endpoint: 'http://localhost:11434/',
        model: 'gemma3:4b',
        visionEnabled: true
      },
      imageBase64List: ['AAAA']
    });

    assert.equal(capturedUrl, 'http://localhost:11434/api/chat');
    assert.equal(capturedBody.model, 'gemma3:4b');
    assert.equal(capturedBody.think, false);
    assert.equal(capturedBody.options.num_ctx, 4096);
    assert.equal(capturedBody.options.num_predict, 220);
    assert.equal(capturedBody.keep_alive, '24h');
    assert.deepEqual(capturedBody.messages[1].images, ['AAAA']);
    assert.equal(res.scores.ai_slop, 0.88);
    assert.equal(res.reason, 'Imagine și text tipic generate cu AI.');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('classifyWithLLM retries without think when Ollama returns 400 on unknown think param', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;

  globalThis.fetch = async (_url, init) => {
    calls += 1;
    const body = JSON.parse(init.body);
    if (calls === 1) {
      assert.equal(body.think, false);
      return {
        ok: false,
        status: 400,
        async text() {
          return 'unknown field "think"';
        }
      };
    }
    assert.equal('think' in body, false);
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          message: {
            content: '{"categories":{"hate":0,"negativity":0,"politics":0,"ai_slop":0,"sales":0},"reason":"Curat"}'
          }
        };
      }
    };
  };

  try {
    const res = await classifyWithLLM({
      post: { text: 'Salut prieteni!' },
      settings: DEFAULT_SETTINGS
    });
    assert.equal(calls, 2);
    assert.equal(res.reason, 'Curat');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('classifyWithLLM supports OpenAI-compatible endpoints and maps 403 CORS errors', async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = '';
  let capturedHeaders = null;

  globalThis.fetch = async (url, init) => {
    capturedUrl = url;
    capturedHeaders = init.headers;
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          choices: [
            {
              message: {
                content: '{"categories":{"hate":0,"negativity":0,"politics":0,"ai_slop":0,"sales":0.9},"reason":"Reclamă produs."}'
              }
            }
          ]
        };
      }
    };
  };

  try {
    const res = await classifyWithLLM({
      post: { text: 'Cumpără acum cu 50% reducere!' },
      settings: {
        ...DEFAULT_SETTINGS,
        provider: 'openai',
        endpoint: 'http://localhost:1234',
        apiKey: 'local-key',
        model: 'qwen2.5-3b-instruct'
      }
    });
    assert.equal(capturedUrl, 'http://localhost:1234/v1/chat/completions');
    assert.equal(capturedHeaders.Authorization, 'Bearer local-key');
    assert.equal(res.scores.sales, 0.9);
  } finally {
    globalThis.fetch = originalFetch;
  }

  // Test 403 mapping in testConnectionAndListModels
  globalThis.fetch = async () => ({
    ok: false,
    status: 403,
    async text() {
      return 'Forbidden';
    }
  });

  try {
    const conn = await testConnectionAndListModels(DEFAULT_SETTINGS);
    assert.equal(conn.ok, false);
    assert.equal(conn.errorCode, 'CORS_BLOCKED');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('classifyWithLLM supports DeepSeek API (strips vision images, maps 401/402 errors)', async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = '';
  let capturedHeaders = null;
  let capturedBody = null;

  globalThis.fetch = async (url, init) => {
    capturedUrl = url;
    capturedHeaders = init.headers;
    capturedBody = JSON.parse(init.body);
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          choices: [
            {
              message: {
                content: '{"categories":{"hate":0,"negativity":0.2,"politics":0.9,"ai_slop":0.8,"sales":0,"recommended":0},"reason":"Propagandă și text pseudo-științific."}'
              }
            }
          ]
        };
      }
    };
  };

  try {
    const res = await classifyWithLLM({
      post: { author: 'Telepatia Universului', text: 'Războiul tăcut parapsihologic...' },
      settings: {
        ...DEFAULT_SETTINGS,
        provider: 'deepseek',
        endpoint: 'http://localhost:11434',
        apiKey: 'sk-test-123',
        model: 'qwen2.5:3b',
        visionEnabled: true
      },
      imageBase64List: ['SHOULD_NOT_BE_SENT']
    });

    assert.equal(capturedUrl, 'https://api.deepseek.com/v1/chat/completions');
    assert.equal(capturedHeaders.Authorization, 'Bearer sk-test-123');
    assert.equal(capturedBody.model, 'deepseek-flash');
    assert.deepEqual(capturedBody.thinking, { type: 'disabled' });
    assert.ok(capturedBody.max_tokens >= 512);

    await classifyWithLLM({
      post: { author: 'Test', text: 'Test deepseek-chat fallback' },
      settings: {
        ...DEFAULT_SETTINGS,
        provider: 'deepseek',
        apiKey: 'sk-test-123',
        model: 'deepseek-chat'
      }
    });
    assert.equal(capturedBody.model, 'deepseek-flash');

    await classifyWithLLM({
      post: { author: 'Test', text: 'Test deepseek-v4-pro preserved' },
      settings: {
        ...DEFAULT_SETTINGS,
        provider: 'deepseek',
        apiKey: 'sk-test-123',
        model: 'deepseek-v4-pro'
      }
    });
    assert.equal(capturedBody.model, 'deepseek-v4-pro');
    assert.equal(typeof capturedBody.messages[1].content, 'string');
    assert.equal(res.scores.politics, 0.9);
    assert.equal(res.scores.ai_slop, 0.8);
  } finally {
    globalThis.fetch = originalFetch;
  }

  for (const [status, expectedCode] of [[401, 'AUTH_ERROR'], [402, 'INSUFFICIENT_BALANCE']]) {
    globalThis.fetch = async () => ({
      ok: false,
      status,
      async text() {
        return 'Error';
      }
    });
    try {
      const conn = await testConnectionAndListModels({
        ...DEFAULT_SETTINGS,
        provider: 'deepseek',
        apiKey: 'bad-key'
      });
      assert.equal(conn.ok, false);
      assert.equal(conn.errorCode, expectedCode);
    } finally {
      globalThis.fetch = originalFetch;
    }
  }
});

test('classifyWithLLM attaches debug payload on invalid JSON and recovers from reasoning_content', async () => {
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async () => ({
    ok: true,
    async json() {
      return {
        choices: [
          {
            finish_reason: 'length',
            message: {
              content: '{"categories":{"hate":0.1',
              reasoning_content: 'Thinking...'
            }
          }
        ],
        usage: { completion_tokens: 180 }
      };
    }
  });

  try {
    await assert.rejects(
      () =>
        classifyWithLLM({
          post: { author: 'Test', text: 'Trunchiat' },
          settings: {
            ...DEFAULT_SETTINGS,
            provider: 'deepseek',
            apiKey: 'sk-test-123',
            model: 'deepseek-flash'
          }
        }),
      (err) => {
        assert.equal(err.code, 'INVALID_JSON');
        assert.equal(err.debug?.finishReason, 'length');
        assert.equal(err.debug?.rawContent, '{"categories":{"hate":0.1');
        return true;
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
  }

  globalThis.fetch = async () => ({
    ok: true,
    async json() {
      return {
        choices: [
          {
            finish_reason: 'stop',
            message: {
              content: '',
              reasoning_content:
                'Analiză rapidă: {"categories":{"politics":0.95},"reason":"Propagandă politică clară."}'
            }
          }
        ]
      };
    }
  });

  try {
    const recovered = await classifyWithLLM({
      post: { author: 'Test', text: 'Reasoning fallback' },
      settings: {
        ...DEFAULT_SETTINGS,
        provider: 'deepseek',
        apiKey: 'sk-test-123',
        model: 'deepseek-v4-pro'
      }
    });
    assert.equal(recovered.scores.politics, 0.95);
    assert.equal(recovered.reason, 'Propagandă politică clară.');
  } finally {
    globalThis.fetch = originalFetch;
  }

  let attempts = 0;
  let retryBody = null;
  globalThis.fetch = async (_url, options) => {
    attempts += 1;
    const body = JSON.parse(options.body);
    if (attempts === 1) {
      return {
        ok: false,
        status: 400,
        async text() {
          return '{"error":{"message":"Unknown parameter: thinking"}}';
        }
      };
    }
    retryBody = body;
    return {
      ok: true,
      async json() {
        return {
          choices: [
            {
              message: {
                content: JSON.stringify({
                  categories: {
                    hate: 0,
                    negativity: 0,
                    politics: 0,
                    ai_slop: 0.9,
                    sales: 0,
                    recommended: 0,
                    scams_pseudoscience: 0,
                    clickbait_manipulation: 0
                  },
                  reason: 'Conținut AI.'
                })
              }
            }
          ]
        };
      }
    };
  };

  try {
    const retried = await classifyWithLLM({
      post: { author: 'Test', text: 'Retry thinking fallback' },
      settings: {
        ...DEFAULT_SETTINGS,
        provider: 'deepseek',
        apiKey: 'sk-test-123',
        model: 'deepseek-flash'
      }
    });
    assert.equal(attempts, 2);
    assert.equal(retryBody.thinking, undefined);
    assert.ok(retryBody.max_tokens >= 2048);
    assert.equal(retried.scores.ai_slop, 0.9);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('classifyWithLLM retries with a larger budget when reasoning content exhausts max_tokens', async () => {
  const originalFetch = globalThis.fetch;
  let attempts = 0;
  let retryBody = null;

  globalThis.fetch = async (_url, options) => {
    attempts += 1;
    const body = JSON.parse(options.body);
    if (attempts === 1) {
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            choices: [
              {
                finish_reason: 'length',
                message: {
                  content: '',
                  reasoning_content: 'We need answer JSON only. Need evaluate the post: negativity is high because...'
                }
              }
            ],
            usage: { completion_tokens: 512 }
          };
        }
      };
    }
    retryBody = body;
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          choices: [
            {
              finish_reason: 'stop',
              message: {
                content: JSON.stringify({
                  categories: {
                    hate: 0,
                    negativity: 0.88,
                    politics: 0,
                    ai_slop: 0,
                    sales: 0,
                    recommended: 0,
                    scams_pseudoscience: 0,
                    clickbait_manipulation: 0
                  },
                  reason: 'Rage-bait și panică.'
                })
              }
            }
          ]
        };
      }
    };
  };

  try {
    const recovered = await classifyWithLLM({
      post: { author: 'Test', text: 'Postare trunchiată de reasoning' },
      settings: {
        ...DEFAULT_SETTINGS,
        provider: 'deepseek',
        apiKey: 'sk-test-123',
        model: 'deepseek-flash'
      }
    });
    assert.equal(attempts, 2);
    assert.ok(retryBody.max_tokens >= 4096, 'retry must raise the token budget');
    assert.equal(recovered.scores.negativity, 0.88);
    assert.equal(recovered.reason, 'Rage-bait și panică.');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
