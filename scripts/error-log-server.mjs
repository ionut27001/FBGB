import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HOST = '127.0.0.1';
const PORT = Number(process.env.FBGB_LOG_PORT || 17420);
const LOG_DIR = path.resolve(__dirname, '../logs');
const LOG_FILE = path.join(LOG_DIR, 'fbgb-errors.jsonl');
const MAX_BODY_BYTES = 128 * 1024;
const SENSITIVE_KEY_RE = /api[-_]?key|authorization|access[-_]?token|refresh[-_]?token|auth[-_]?token|bearer|secret/i;

fs.mkdirSync(LOG_DIR, { recursive: true });

function redactSensitive(value, depth = 0) {
  if (depth > 8 || value == null) return value;
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitive(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactSensitive(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function sendJson(res, status, data) {
  setCorsHeaders(res);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let aborted = false;

    req.on('data', (chunk) => {
      if (aborted) return;
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        aborted = true;
        const err = new Error('Payload too large');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (!aborted) {
        resolve(Buffer.concat(chunks).toString('utf8'));
      }
    });

    req.on('error', (err) => {
      if (!aborted) reject(err);
    });
  });
}

const server = http.createServer(async (req, res) => {
  setCorsHeaders(res);

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const reqPath = (req.url || '/').split('?')[0];

  if (req.method === 'GET' && reqPath === '/health') {
    sendJson(res, 200, { ok: true, port: PORT, logFile: LOG_FILE });
    return;
  }

  if (req.method === 'POST' && reqPath === '/clear') {
    try {
      fs.writeFileSync(LOG_FILE, '', 'utf8');
      sendJson(res, 200, { ok: true });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err.message });
    }
    return;
  }

  if (req.method === 'POST' && reqPath === '/log') {
    try {
      const bodyText = await readRequestBody(req);
      let parsed;
      try {
        parsed = bodyText ? JSON.parse(bodyText) : {};
      } catch {
        parsed = { raw: bodyText };
      }

      const sanitized = redactSensitive(
        parsed && typeof parsed === 'object' ? parsed : { value: parsed }
      );
      const entry = {
        ...sanitized,
        receivedAt: sanitized.receivedAt || new Date().toISOString()
      };

      fs.appendFileSync(LOG_FILE, JSON.stringify(entry) + '\n', 'utf8');
      sendJson(res, 200, { ok: true });
    } catch (err) {
      const status = err.statusCode || 500;
      sendJson(res, status, { ok: false, error: err.message });
    }
    return;
  }

  sendJson(res, 404, { ok: false, error: 'Not found' });
});

server.listen(PORT, HOST, () => {
  console.log(`[FBGB Error Log Server] Ascult pe http://${HOST}:${PORT}`);
  console.log(`[FBGB Error Log Server] Fișier log: ${LOG_FILE}`);
});
