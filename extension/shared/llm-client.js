import { LIMITS } from './constants.js';
import {
  buildClassificationMessages,
  CLASSIFICATION_SCHEMA,
  parseModelOutput
} from './prompt.js';

export function normalizeEndpoint(endpoint) {
  return String(endpoint || 'http://localhost:11434').trim().replace(/\/+$/, '');
}

export function buildOpenAIChatUrl(endpoint) {
  const base = normalizeEndpoint(endpoint);
  if (base.endsWith('/v1')) {
    return `${base}/chat/completions`;
  }
  return `${base}/v1/chat/completions`;
}

export function buildOpenAIModelsUrl(endpoint) {
  const base = normalizeEndpoint(endpoint);
  if (base.endsWith('/v1')) {
    return `${base}/models`;
  }
  return `${base}/v1/models`;
}

function mapHttpOrNetworkError(err, status, bodyText = '', settings = {}) {
  const debug = err?.debug || {
    provider: settings?.provider || null,
    model: settings?.model || null,
    endpoint: settings?.endpoint || null,
    status: status || null,
    bodyText: String(bodyText || '').slice(0, 1500)
  };

  if (err?.name === 'AbortError') {
    const e = new Error('Timeout: modelul AI a durat prea mult să răspundă.');
    e.code = 'TIMEOUT';
    e.debug = debug;
    return e;
  }

  if (status === 401) {
    const e = new Error('API Key invalid sau lipsă (401). Verifică cheia în Setări.');
    e.code = 'AUTH_ERROR';
    e.debug = debug;
    return e;
  }

  if (status === 402) {
    const e = new Error('Sold insuficient în contul API (402).');
    e.code = 'INSUFFICIENT_BALANCE';
    e.debug = debug;
    return e;
  }

  if (status === 429) {
    const e = new Error('Prea multe cereri (429 Rate Limit). Încerc din nou mai lent.');
    e.code = 'RATE_LIMIT';
    e.debug = debug;
    return e;
  }

  if (status === 403) {
    const e = new Error(
      'Acces refuzat (403 CORS). Pornește Ollama cu OLLAMA_ORIGINS=* (vezi scripts/start-ollama-cors.cmd).'
    );
    e.code = 'CORS_BLOCKED';
    e.debug = debug;
    return e;
  }

  if (status === 404) {
    const e = new Error(
      `Modelul „${settings.model}” nu a fost găsit (404). Rulează: ollama pull ${settings.model}`
    );
    e.code = 'MODEL_NOT_FOUND';
    e.debug = debug;
    return e;
  }

  if (status >= 400) {
    const e = new Error(`Eroare server AI (${status}): ${bodyText.slice(0, 200)}`);
    e.code = 'HTTP_ERROR';
    e.debug = debug;
    return e;
  }

  const msg = String(err?.message || err || '');
  if (
    msg.includes('Failed to fetch') ||
    msg.includes('NetworkError') ||
    msg.includes('ECONNREFUSED') ||
    err?.name === 'TypeError'
  ) {
    const e = new Error(
      `Nu mă pot conecta la ${normalizeEndpoint(settings.endpoint)}. Verifică dacă Ollama / serverul AI rulează.`
    );
    e.code = 'OFFLINE';
    e.debug = debug;
    return e;
  }

  const result = err instanceof Error ? err : new Error(msg);
  result.debug = debug;
  return result;
}

async function fetchWithTimeout(url, options, timeoutMs, externalSignal) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal
    });
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

async function callOllamaChat({ post, settings, imageBase64List, signal, includeThink = true }) {
  const endpoint = normalizeEndpoint(settings.endpoint);
  const messages = buildClassificationMessages(post, settings);

  if (settings.visionEnabled && Array.isArray(imageBase64List) && imageBase64List.length > 0) {
    messages[1].images = imageBase64List;
  }

  const payload = {
    model: settings.model,
    stream: false,
    format: CLASSIFICATION_SCHEMA,
    keep_alive: '24h',
    options: {
      temperature: 0.1,
      repeat_penalty: 1.18,
      num_ctx: Number(settings.numCtx) > 0 ? Number(settings.numCtx) : 4096,
      num_predict: 220
    },
    messages
  };

  if (includeThink) {
    payload.think = false;
  }

  const res = await fetchWithTimeout(
    `${endpoint}/api/chat`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    },
    LIMITS.LLM_TIMEOUT_MS,
    signal
  );

  if (!res.ok) {
    const bodyText = await res.text().catch(() => '');
    // Older Ollama builds reject unknown `think` field with 400
    if (res.status === 400 && includeThink && bodyText.toLowerCase().includes('think')) {
      return callOllamaChat({
        post,
        settings,
        imageBase64List,
        signal,
        includeThink: false
      });
    }
    throw mapHttpOrNetworkError(null, res.status, bodyText, settings);
  }

  const data = await res.json();
  const rawContent = data?.message?.content ?? data?.response ?? '';
  try {
    return parseModelOutput(rawContent);
  } catch (err) {
    if (!err.code) err.code = 'INVALID_JSON';
    err.debug = {
      provider: 'ollama',
      model: settings.model,
      endpoint,
      doneReason: data?.done_reason ?? null,
      rawContent: String(rawContent).slice(0, 1500)
    };
    throw err;
  }
}

function resolveProviderSettings(settings) {
  const provider = settings?.provider || 'ollama';
  if (provider === 'deepseek') {
    const rawEndpoint = String(settings?.endpoint || '').trim();
    const endpoint = (!rawEndpoint || rawEndpoint.includes('localhost') || rawEndpoint.includes('127.0.0.1'))
      ? 'https://api.deepseek.com'
      : rawEndpoint;
    const rawModel = String(settings?.model || '').trim();
    const model = (!rawModel || rawModel.includes(':') || rawModel === 'deepseek-chat')
      ? 'deepseek-flash'
      : rawModel;
    return {
      ...settings,
      provider,
      endpoint,
      model,
      visionEnabled: false
    };
  }
  return {
    ...settings,
    provider,
    endpoint: normalizeEndpoint(settings?.endpoint)
  };
}

async function callOpenAIChat({
  post,
  settings,
  imageBase64List,
  signal,
  includeResponseFormat = true,
  disableThinking = true,
  maxTokensOverride = null
}) {
  const effective = resolveProviderSettings(settings);
  const url = buildOpenAIChatUrl(effective.endpoint);
  const baseMessages = buildClassificationMessages(post, effective);

  let userContent = baseMessages[1].content;
  if (
    effective.provider !== 'deepseek' &&
    effective.visionEnabled &&
    Array.isArray(imageBase64List) &&
    imageBase64List.length > 0
  ) {
    userContent = [
      { type: 'text', text: baseMessages[1].content },
      ...imageBase64List.map((b64) => ({
        type: 'image_url',
        image_url: {
          url: b64.startsWith('data:') ? b64 : `data:image/jpeg;base64,${b64}`
        }
      }))
    ];
  }

  const headers = { 'Content-Type': 'application/json' };
  if (effective.apiKey) {
    headers.Authorization = `Bearer ${effective.apiKey}`;
  }

  const useNoThink = effective.provider === 'deepseek' && disableThinking;
  const payload = {
    model: effective.model,
    temperature: 0.1,
    max_tokens: maxTokensOverride || (useNoThink ? 512 : 2048),
    messages: [
      baseMessages[0],
      { role: 'user', content: userContent }
    ]
  };
  if (useNoThink) {
    payload.thinking = { type: 'disabled' };
  }
  if (includeResponseFormat) {
    payload.response_format = { type: 'json_object' };
  }

  const res = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(payload)
    },
    LIMITS.LLM_TIMEOUT_MS,
    signal
  );

  if (!res.ok) {
    const bodyText = await res.text().catch(() => '');
    const lowerBody = bodyText.toLowerCase();
    if (res.status === 400 && disableThinking && lowerBody.includes('thinking')) {
      return callOpenAIChat({
        post,
        settings,
        imageBase64List,
        signal,
        includeResponseFormat,
        disableThinking: false
      });
    }
    if (
      res.status === 400 &&
      includeResponseFormat &&
      lowerBody.includes('response_format')
    ) {
      return callOpenAIChat({
        post,
        settings,
        imageBase64List,
        signal,
        includeResponseFormat: false,
        disableThinking
      });
    }
    throw mapHttpOrNetworkError(null, res.status, bodyText, effective);
  }

  const data = await res.json();
  const msg = data?.choices?.[0]?.message || {};
  const rawContent = msg.content ?? '';
  const reasoningContent = msg.reasoning_content ?? '';
  const finishReason = data?.choices?.[0]?.finish_reason ?? null;

  try {
    return parseModelOutput(rawContent);
  } catch (primaryErr) {
    if (reasoningContent && reasoningContent.includes('{')) {
      try {
        return parseModelOutput(reasoningContent);
      } catch {
        // Fall through and report original error with both raw & reasoning snippets
      }
    }
    // Reasoning models can spend the entire token budget on reasoning_content and
    // return an empty answer with finish_reason="length". Retry once with a bigger
    // budget instead of failing the whole post with "invalid JSON".
    if (!maxTokensOverride && finishReason === 'length' && !String(rawContent).trim()) {
      return callOpenAIChat({
        post,
        settings,
        imageBase64List,
        signal,
        includeResponseFormat,
        disableThinking,
        maxTokensOverride: 4096
      });
    }
    if (!primaryErr.code) primaryErr.code = 'INVALID_JSON';
    primaryErr.debug = {
      provider: effective.provider,
      model: effective.model,
      endpoint: effective.endpoint,
      finishReason,
      usage: data?.usage || null,
      rawContent: String(rawContent).slice(0, 1500),
      reasoningSnippet: String(reasoningContent).slice(0, 800),
      messageKeys: Object.keys(msg)
    };
    throw primaryErr;
  }
}

export async function classifyWithLLM({ post, settings, imageBase64List = [], signal }) {
  const startedAt = Date.now();
  const effective = resolveProviderSettings(settings);
  try {
    const result = (effective.provider === 'openai' || effective.provider === 'deepseek')
      ? await callOpenAIChat({ post, settings: effective, imageBase64List, signal })
      : await callOllamaChat({ post, settings: effective, imageBase64List, signal });

    return {
      ...result,
      latencyMs: Date.now() - startedAt
    };
  } catch (err) {
    if (err?.code) throw err;
    throw mapHttpOrNetworkError(err, 0, '', effective);
  }
}

export async function testConnectionAndListModels(settings) {
  const effective = resolveProviderSettings(settings);
  const provider = effective.provider;
  try {
    if (provider === 'openai' || provider === 'deepseek') {
      const headers = {};
      if (effective.apiKey) {
        headers.Authorization = `Bearer ${effective.apiKey}`;
      }
      const res = await fetchWithTimeout(
        buildOpenAIModelsUrl(effective.endpoint),
        { method: 'GET', headers },
        6000
      );
      if (!res.ok) {
        const bodyText = await res.text().catch(() => '');
        throw mapHttpOrNetworkError(null, res.status, bodyText, effective);
      }
      const data = await res.json();
      const models = Array.isArray(data?.data)
        ? data.data.map((m) => m.id).filter(Boolean)
        : [];
      return { ok: true, provider, models, error: null };
    }

    const endpoint = normalizeEndpoint(effective.endpoint);
    const res = await fetchWithTimeout(`${endpoint}/api/tags`, { method: 'GET' }, 6000);
    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      throw mapHttpOrNetworkError(null, res.status, bodyText, effective);
    }
    const data = await res.json();
    const models = Array.isArray(data?.models)
      ? data.models.map((m) => m.name).filter(Boolean)
      : [];
    return { ok: true, provider, models, error: null };
  } catch (err) {
    const mapped = err?.code ? err : mapHttpOrNetworkError(err, 0, '', effective);
    return {
      ok: false,
      provider,
      models: [],
      error: mapped.message,
      errorCode: mapped.code || 'UNKNOWN'
    };
  }
}
