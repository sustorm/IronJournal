// Vercel serverless function: POST /api/swap
// Calls Claude for exercise-swap suggestions with a key that lives only on
// the server (ANTHROPIC_API_KEY, deliberately NOT a VITE_ variable so Vite
// never bakes it into the public bundle).
import { SWAP_SYSTEM_PROMPT, sanitizeSwapInput, buildSwapUserMessage } from './_swapPrompt.js';

// Fixed on the server so callers can't pick a pricier model or longer output.
const MODEL = 'claude-sonnet-4-6';
const MAX_TOKENS = 550;
const MAX_BODY_BYTES = 20_000;

// Best-effort per-IP rate limit. Serverless instances don't share memory, so
// this caps bursts per warm instance rather than being a hard global limit.
// The real backstop is a monthly spend limit in the Anthropic Console.
const WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_WINDOW = 15;
const hits = new Map();

function rateLimited(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter(t => now - t < WINDOW_MS);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) hits.clear();
  return recent.length > MAX_PER_WINDOW;
}

// Only accept requests from a page served by this same deployment (prod or a
// preview URL), from localhost during development, or from origins listed in
// ALLOWED_ORIGINS. Browsers always send Origin on cross-origin POSTs, so this
// stops other websites from using the endpoint through visitors' browsers.
function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return false;
  let host;
  try {
    host = new URL(origin).host;
  } catch {
    return false;
  }
  if (host === req.headers['x-forwarded-host'] || host === req.headers.host) return true;
  if (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return true;
  const extra = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  return extra.includes(origin);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!originAllowed(req)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  if (rateLimited(ip)) {
    return res.status(429).json({ error: 'Too many swap requests — try again in a few minutes.' });
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'Swap suggestions are not configured on the server.' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    if (body.length > MAX_BODY_BYTES) return res.status(413).json({ error: 'Request too large' });
    try { body = JSON.parse(body); } catch { body = null; }
  } else if (body && JSON.stringify(body).length > MAX_BODY_BYTES) {
    return res.status(413).json({ error: 'Request too large' });
  }
  const input = sanitizeSwapInput(body);
  if (!input) {
    return res.status(400).json({ error: 'Invalid request' });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);
  try {
    const upstream = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: MAX_TOKENS,
        temperature: 1,
        system: SWAP_SYSTEM_PROMPT,
        messages: [{ role: 'user', content: buildSwapUserMessage(input) }],
      }),
      signal: controller.signal,
    });
    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      console.error('Anthropic API error', upstream.status, data?.error?.type);
      return res.status(502).json({ error: 'The suggestion service returned an error — please try again.' });
    }
    const text = (data.content || []).map(b => b.text || '').join('').trim();
    return res.status(200).json({ text });
  } catch (e) {
    if (e.name === 'AbortError') {
      return res.status(504).json({ error: 'Request took too long — please try again.' });
    }
    console.error('Swap request failed', e);
    return res.status(502).json({ error: 'Connection error — please try again.' });
  } finally {
    clearTimeout(timeout);
  }
}
