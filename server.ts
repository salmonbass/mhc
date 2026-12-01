import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);

function loadOrCreateSealKey(): Buffer {
  const envSecret = (process.env.SESSION_SECRET || '').trim();
  if (envSecret) {
    return crypto.createHash('sha256').update(envSecret).digest();
  }
  const keyPath = path.join(os.tmpdir(), '.mhc_mal_seal_key');
  try {
    const existing = fs.readFileSync(keyPath, 'utf8').trim();
    if (/^[a-f0-9]{64}$/i.test(existing)) {
      return Buffer.from(existing, 'hex');
    }
  } catch {
    // Key file not created yet
  }
  const generated = crypto.randomBytes(32);
  try {
    fs.writeFileSync(keyPath, generated.toString('hex'), { mode: 0o600 });
  } catch {
    // Ignore write failure in read-only filesystems
  }
  return generated;
}

const SEAL_KEY = loadOrCreateSealKey();

const MAL_COOKIE_NAME = 'kiroku_mal_session';
const MAL_PKCE_COOKIE_NAME = 'kiroku_mal_pkce';

interface DevaluePayload {
  type?: string;
  nodes?: Array<{ type?: string; data?: unknown[] } | null>;
}

interface MalLoadItem {
  status?: number;
  score?: number;
  num_watched_episodes?: number;
  anime_title?: string;
  anime_title_eng?: string;
  anime_num_episodes?: number;
  anime_id?: number;
  notes?: string;
  editable_notes?: string;
}

interface AniListResolvedMedia {
  id: number;
  idMal: number | null;
  isAdult?: boolean;
  title: { romaji: string; english: string | null; native: string | null };
  coverImage: { extraLarge: string | null; large: string | null; medium: string | null };
  bannerImage: string | null;
  format: string | null;
  status: string | null;
  episodes: number | null;
  genres: string[];
  nextAiringEpisode: { episode: number; airingAt: number } | null;
}

interface MalTokenSession {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  username: string;
}

interface PendingPkceState {
  codeVerifier: string;
  redirectUri: string;
  mode: 'popup' | 'redirect';
  createdAt: number;
}

interface SealedPkceCookie extends PendingPkceState {
  state: string;
}

const pendingPkceMap = new Map<string, PendingPkceState>();

function prunePendingPkce() {
  const cutoff = Date.now() - 10 * 60 * 1000;
  for (const [key, val] of pendingPkceMap.entries()) {
    if (val.createdAt < cutoff) pendingPkceMap.delete(key);
  }
}

function createTtlCache<T>(maxSize = 250) {
  const store = new Map<string, { value: T; expiresAt: number }>();
  return {
    get(key: string): T | undefined {
      const hit = store.get(key);
      if (!hit) return undefined;
      if (hit.expiresAt <= Date.now()) {
        store.delete(key);
        return undefined;
      }
      return hit.value;
    },
    set(key: string, value: T, ttlMs: number): void {
      if (store.size >= maxSize) {
        const oldest = store.keys().next().value;
        if (oldest !== undefined) store.delete(oldest);
      }
      store.set(key, { value, expiresAt: Date.now() + ttlMs });
    },
  };
}

const malAniListCache = createTtlCache<AniListResolvedMedia>(1500);
const aniembedCheckCache = createTtlCache<Record<string, unknown>>(250);
const aniembedReleasesCache = createTtlCache<Record<string, unknown>>(30);

function sealObject<T>(payload: T): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', SEAL_KEY, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString('base64url');
}

function unsealObject<T>(token: string): T | null {
  try {
    const raw = Buffer.from(token, 'base64url');
    if (raw.length < 29) return null;
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const ciphertext = raw.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', SEAL_KEY, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    return JSON.parse(decrypted) as T;
  } catch {
    return null;
  }
}

function sealSession(payload: MalTokenSession): string {
  return sealObject(payload);
}

function unsealSession(token: string): MalTokenSession | null {
  const parsed = unsealObject<MalTokenSession>(token);
  if (!parsed || typeof parsed.accessToken !== 'string') return null;
  return parsed;
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

function appendSetCookie(res: express.Response, cookieLine: string) {
  const prev = res.getHeader('Set-Cookie');
  if (!prev) {
    res.setHeader('Set-Cookie', cookieLine);
  } else if (Array.isArray(prev)) {
    res.setHeader('Set-Cookie', [...prev, cookieLine]);
  } else {
    res.setHeader('Set-Cookie', [String(prev), cookieLine]);
  }
}

function isInsecureLocalRequest(req?: express.Request): boolean {
  if (!req) return false;
  const rawHost = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
  const rawProto = (req.get('x-forwarded-proto') || req.protocol || '').split(',')[0].trim().toLowerCase();
  return rawProto === 'http' && /^(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$/i.test(rawHost);
}

function setMalSessionCookie(res: express.Response, sealed: string, req?: express.Request) {
  const localHttp = isInsecureLocalRequest(req);
  const parts = [
    `${MAL_COOKIE_NAME}=${encodeURIComponent(sealed)}`,
    'Path=/',
    'HttpOnly',
    ...(localHttp ? ['SameSite=Lax'] : ['Secure', 'SameSite=None']),
    `Max-Age=${30 * 24 * 60 * 60}`,
  ];
  appendSetCookie(res, parts.join('; '));
}

function clearMalSessionCookie(res: express.Response, req?: express.Request) {
  const localHttp = isInsecureLocalRequest(req);
  const parts = [
    `${MAL_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    ...(localHttp ? ['SameSite=Lax'] : ['Secure', 'SameSite=None']),
    'Max-Age=0',
  ];
  appendSetCookie(res, parts.join('; '));
}

function setMalPkceCookie(res: express.Response, sealed: string, req?: express.Request) {
  const localHttp = isInsecureLocalRequest(req);
  const parts = [
    `${MAL_PKCE_COOKIE_NAME}=${encodeURIComponent(sealed)}`,
    'Path=/',
    'HttpOnly',
    ...(localHttp ? ['SameSite=Lax'] : ['Secure', 'SameSite=None']),
    'Max-Age=900',
  ];
  appendSetCookie(res, parts.join('; '));
}

function clearMalPkceCookie(res: express.Response, req?: express.Request) {
  const localHttp = isInsecureLocalRequest(req);
  const parts = [
    `${MAL_PKCE_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    ...(localHttp ? ['SameSite=Lax'] : ['Secure', 'SameSite=None']),
    'Max-Age=0',
  ];
  appendSetCookie(res, parts.join('; '));
}

function extractMalSession(req: express.Request): { session: MalTokenSession | null; viaCookie: boolean } {
  const authHeader = req.get('authorization');
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    const session = unsealSession(token);
    if (session) return { session, viaCookie: false };
  }
  const cookies = parseCookies(req.get('cookie'));
  if (cookies[MAL_COOKIE_NAME]) {
    const session = unsealSession(cookies[MAL_COOKIE_NAME]);
    if (session) return { session, viaCookie: true };
  }
  return { session: null, viaCookie: false };
}

function normalizeHostName(rawHost: string): string {
  const first = rawHost.split(',')[0].trim().toLowerCase();
  return first.replace(/:(80|443)$/, '');
}

function verifySameOriginMutation(req: express.Request): boolean {
  const origin = req.get('origin');
  const rawHost = req.get('x-forwarded-host') || req.get('host');
  if (origin && rawHost) {
    try {
      const originHost = normalizeHostName(new URL(origin).host);
      const reqHost = normalizeHostName(rawHost);
      if (originHost !== reqHost) return false;
      return true;
    } catch {
      return false;
    }
  }
  const xrw = req.get('x-requested-with');
  return xrw === 'Kiroku' || xrw === 'MHC';
}

function normalizeBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed || trimmed.includes('MY_APP_URL')) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

function getMalRedirectUri(req: express.Request): string {
  const rawHost = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
  const rawProto = (req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim().toLowerCase();
  const isLocal = /^(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$/i.test(rawHost);
  const reqProto = isLocal ? (rawProto === 'https' ? 'https' : 'http') : 'https';
  const reqBase = rawHost ? `${reqProto}://${rawHost.replace(/:(80|443)$/, '')}` : '';

  const envBase = normalizeBaseUrl(process.env.APP_URL || '');
  const renderBase = normalizeBaseUrl(process.env.RENDER_EXTERNAL_URL || '');

  // If APP_URL is configured and matches this deployment (or request host is internal/unavailable), honor APP_URL.
  // If hosted on Render / custom domain while APP_URL still points elsewhere (e.g. copied .run.app URL), prefer live reqBase.
  let chosenBase = '';
  if (envBase) {
    try {
      const envHost = new URL(envBase).hostname.toLowerCase();
      const liveHost = rawHost.split(':')[0].toLowerCase();
      if (!liveHost || isLocal || envHost === liveHost || (envHost.endsWith('.run.app') && liveHost.endsWith('.run.app'))) {
        chosenBase = envBase;
      } else {
        chosenBase = reqBase || envBase;
      }
    } catch {
      chosenBase = reqBase || renderBase;
    }
  } else {
    chosenBase = reqBase || renderBase;
  }

  return `${chosenBase.replace(/\/+$/, '')}/auth/mal/callback`;
}

async function refreshMalToken(
  session: MalTokenSession,
  res: express.Response
): Promise<{ session: MalTokenSession; refreshedToken: string } | null> {
  const clientId = (process.env.MAL_CLIENT_ID || '').trim();
  const clientSecret = (process.env.MAL_CLIENT_SECRET || '').trim();
  if (!clientId || !session.refreshToken) {
    return null;
  }

  const body = new URLSearchParams({
    client_id: clientId,
    grant_type: 'refresh_token',
    refresh_token: session.refreshToken,
  });
  if (clientSecret) {
    body.set('client_secret', clientSecret);
  }

  try {
    const tokenRes = await fetch('https://myanimelist.net/v1/oauth2/token', {
      method: 'POST',
      signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });

    if (!tokenRes.ok) {
      return null;
    }

    const tokenData = (await tokenRes.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    };
    if (!tokenData.access_token) return null;

    const updated: MalTokenSession = {
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token || session.refreshToken,
      expiresAt: Date.now() + Number(tokenData.expires_in || 3600) * 1000,
      username: session.username,
    };
    const sealed = sealSession(updated);
    setMalSessionCookie(res, sealed);
    return { session: updated, refreshedToken: sealed };
  } catch {
    return null;
  }
}

async function ensureValidMalToken(
  session: MalTokenSession,
  res: express.Response
): Promise<{ session: MalTokenSession; refreshedToken?: string } | null> {
  if (session.expiresAt > Date.now() + 60_000) {
    return { session };
  }
  return refreshMalToken(session, res);
}

function resolveDevalueValue(table: unknown[], idx: unknown, seen = new Set<number>()): unknown {
  if (typeof idx !== 'number') return idx;
  if (idx < 0 || idx >= table.length) return null;
  if (seen.has(idx)) return null;

  const raw = table[idx];
  if (raw === null || typeof raw !== 'object') return raw;

  seen.add(idx);
  if (Array.isArray(raw)) {
    const out = raw.map((item) => resolveDevalueValue(table, item, seen));
    seen.delete(idx);
    return out;
  }

  const obj = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, valIdx] of Object.entries(obj)) {
    out[key] = resolveDevalueValue(table, valIdx, seen);
  }
  seen.delete(idx);
  return out;
}

function parseSvelteKitNodeData(json: DevaluePayload, nodeIndex: number): Record<string, unknown> | null {
  const node = json?.nodes?.[nodeIndex];
  if (!node || !Array.isArray(node.data) || node.data.length === 0) return null;
  const resolved = resolveDevalueValue(node.data, 0);
  if (!resolved || typeof resolved !== 'object' || Array.isArray(resolved)) return null;
  return resolved as Record<string, unknown>;
}

function mapMalStatusCode(code: number | undefined): string {
  switch (code) {
    case 1:
      return 'watching';
    case 2:
      return 'completed';
    case 3:
      return 'on_hold';
    case 4:
      return 'dropped';
    case 6:
    default:
      return 'plan_to_watch';
  }
}

function mapMalStringStatus(status: string | undefined): string {
  switch (status) {
    case 'watching':
    case 'completed':
    case 'on_hold':
    case 'dropped':
    case 'plan_to_watch':
      return status;
    default:
      return 'plan_to_watch';
  }
}

async function resolveMalIdsViaAniList(malIds: number[]): Promise<Map<number, AniListResolvedMedia>> {
  const map = new Map<number, AniListResolvedMedia>();
  const unique = Array.from(new Set(malIds.filter((id) => Number.isInteger(id) && id > 0)));
  const missing: number[] = [];

  for (const malId of unique) {
    const cached = malAniListCache.get(String(malId));
    if (cached) {
      map.set(malId, cached);
    } else {
      missing.push(malId);
    }
  }

  if (missing.length === 0) {
    return map;
  }

  const query = `
    query ResolveMalBatch($ids: [Int]) {
      Page(page: 1, perPage: 50) {
        media(idMal_in: $ids, type: ANIME) {
          id
          idMal
          isAdult
          title { romaji english native }
          coverImage { extraLarge large medium }
          bannerImage
          format
          status
          episodes
          genres
          nextAiringEpisode { episode airingAt }
        }
      }
    }
  `;

  for (let i = 0; i < missing.length; i += 50) {
    const chunk = missing.slice(i, i + 50);
    let res = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      signal: AbortSignal.timeout(8000),
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ query, variables: { ids: chunk } }),
    });

    if (res.status === 429) {
      const retryAfterSec = Math.min(5, Math.max(1, Number(res.headers.get('retry-after') || 2)));
      await new Promise((r) => setTimeout(r, retryAfterSec * 1000));
      res = await fetch('https://graphql.anilist.co', {
        method: 'POST',
        signal: AbortSignal.timeout(8000),
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ query, variables: { ids: chunk } }),
      });
    }

    if (!res.ok) {
      throw new Error(`AniList batch mapping failed (${res.status})`);
    }

    const json = (await res.json()) as {
      data?: { Page?: { media?: AniListResolvedMedia[] } };
    };
    const list = json?.data?.Page?.media || [];
    for (const m of list) {
      if (typeof m.idMal === 'number') {
        map.set(m.idMal, m);
        malAniListCache.set(String(m.idMal), m, 30 * 60 * 1000);
      }
    }

    if (i + 50 < missing.length) {
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  return map;
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));

// --- MyAnimeList OAuth 2.0 (PKCE) & Two-Way Sync Routes ---

app.get('/api/mal/oauth/status', (req, res) => {
  const configured = Boolean((process.env.MAL_CLIENT_ID || '').trim());
  const hasSecret = Boolean((process.env.MAL_CLIENT_SECRET || '').trim());
  const { session } = extractMalSession(req);
  res.json({
    configured,
    hasSecret,
    connected: Boolean(session),
    username: session?.username || '',
    redirectUri: getMalRedirectUri(req),
  });
});

app.get('/api/mal/oauth/url', (req, res) => {
  const clientId = (process.env.MAL_CLIENT_ID || '').trim();
  const redirectUri = getMalRedirectUri(req);
  if (!clientId) {
    res.status(400).json({
      error: 'MAL_CLIENT_ID is not configured on the server.',
      configured: false,
      redirectUri,
    });
    return;
  }

  prunePendingPkce();
  const state = crypto.randomBytes(16).toString('hex');
  // MAL PKCE uses plain code_challenge (43-128 chars from unreserved set)
  const codeVerifier = crypto.randomBytes(48).toString('base64url');
  const mode: 'popup' | 'redirect' = req.query.mode === 'redirect' ? 'redirect' : 'popup';
  const pkceEntry: PendingPkceState = {
    codeVerifier,
    redirectUri,
    mode,
    createdAt: Date.now(),
  };
  pendingPkceMap.set(state, pkceEntry);
  setMalPkceCookie(res, sealObject<SealedPkceCookie>({ ...pkceEntry, state }), req);

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    code_challenge: codeVerifier,
    code_challenge_method: 'plain',
    state,
    redirect_uri: redirectUri,
  });

  res.json({
    configured: true,
    redirectUri,
    url: `https://myanimelist.net/v1/oauth2/authorize?${params.toString()}`,
  });
});

async function handleMalOAuthCallback(req: express.Request, res: express.Response) {
  const code = String(req.query.code || '');
  const state = String(req.query.state || '');
  const oauthError = String(req.query.error || '');
  const oauthErrorDesc = String(req.query.error_description || req.query.message || '');

  let pkce = pendingPkceMap.get(state);
  pendingPkceMap.delete(state);
  if (!pkce && state) {
    const cookies = parseCookies(req.get('cookie'));
    if (cookies[MAL_PKCE_COOKIE_NAME]) {
      const fromCookie = unsealObject<SealedPkceCookie>(cookies[MAL_PKCE_COOKIE_NAME]);
      if (
        fromCookie &&
        fromCookie.state === state &&
        typeof fromCookie.codeVerifier === 'string' &&
        Date.now() - Number(fromCookie.createdAt || 0) < 15 * 60 * 1000
      ) {
        pkce = fromCookie;
      }
    }
  }
  clearMalPkceCookie(res, req);
  const flowMode: 'popup' | 'redirect' = pkce?.mode === 'redirect' ? 'redirect' : 'popup';

  const sendPopupResult = (payload: Record<string, unknown>) => {
    const safeJson = JSON.stringify(payload)
      .replace(/</g, '\\u003c')
      .replace(/>/g, '\\u003e')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
    const isOk = payload.type === 'MAL_OAUTH_SUCCESS';
    const rawMsg = isOk
      ? 'MyAnimeList connected. Returning to MHC...'
      : String(payload.error || 'Authorization failed. You may close this window.');
    const safeMsg = rawMsg
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!doctype html>
<html>
  <body style="background:#0b0d12;color:#f4f5f7;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;">
    <div style="text-align:center;padding:24px;max-width:440px;">
      <p id="msg" style="margin:0 0 16px;font-size:14px;line-height:1.5;">${safeMsg}</p>
      <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;">
        <button type="button" onclick="window.close()" style="padding:8px 16px;background:#263547;color:#f4f5f7;border:1px solid #4982B8;cursor:pointer;font-weight:bold;font-size:12px;">Close Window</button>
        <a href="/" style="padding:8px 16px;background:#F6A623;color:#2F1D00;border:1px solid #B5720C;text-decoration:none;font-weight:bold;font-size:12px;">Return to MHC</a>
      </div>
    </div>
    <script>
      (function() {
        var payload = ${safeJson};
        var flowMode = ${JSON.stringify(flowMode)};
        try {
          if (payload.type === 'MAL_OAUTH_SUCCESS' && payload.sessionToken) {
            localStorage.setItem('mhc_mal_session_v1', String(payload.sessionToken));
          }
        } catch (e) {}
        try {
          localStorage.setItem('mhc_mal_oauth_result_v1', JSON.stringify({ payload: payload, ts: Date.now() }));
        } catch (e) {}
        try {
          if (typeof BroadcastChannel !== 'undefined') {
            var ch = new BroadcastChannel('mhc_mal_oauth');
            ch.postMessage(payload);
            ch.close();
          }
        } catch (e) {}
        try {
          if (window.opener && !window.opener.closed) {
            window.opener.postMessage(payload, '*');
          }
        } catch (e) {}
        if (${isOk ? 'true' : 'false'}) {
          if (flowMode === 'redirect' && !window.opener) {
            setTimeout(function() { window.location.replace('/'); }, 250);
          } else {
            setTimeout(function() { window.close(); }, 350);
          }
        }
      })();
    </script>
  </body>
</html>`);
  };

  if (oauthError || !code || !state) {
    const msg = oauthErrorDesc ? `${oauthError}: ${oauthErrorDesc}` : oauthError || 'Missing authorization code.';
    sendPopupResult({ type: 'MAL_OAUTH_ERROR', error: msg });
    return;
  }

  if (!pkce) {
    sendPopupResult({ type: 'MAL_OAUTH_ERROR', error: 'Expired or invalid OAuth state. Please try connecting again.' });
    return;
  }

  const clientId = (process.env.MAL_CLIENT_ID || '').trim();
  const clientSecret = (process.env.MAL_CLIENT_SECRET || '').trim();
  if (!clientId) {
    sendPopupResult({ type: 'MAL_OAUTH_ERROR', error: 'MAL_CLIENT_ID is not configured.' });
    return;
  }

  try {
    const body = new URLSearchParams({
      client_id: clientId,
      grant_type: 'authorization_code',
      code,
      code_verifier: pkce.codeVerifier,
      redirect_uri: pkce.redirectUri || getMalRedirectUri(req),
    });
    if (clientSecret) {
      body.set('client_secret', clientSecret);
    }

    const tokenRes = await fetch('https://myanimelist.net/v1/oauth2/token', {
      method: 'POST',
      signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });

    if (!tokenRes.ok) {
      const errText = await tokenRes.text();
      sendPopupResult({
        type: 'MAL_OAUTH_ERROR',
        error: `Token exchange failed (${tokenRes.status}): ${errText.slice(0, 160)}`,
      });
      return;
    }

    const tokenData = (await tokenRes.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    };

    if (!tokenData.access_token) {
      sendPopupResult({ type: 'MAL_OAUTH_ERROR', error: 'Missing access token from MyAnimeList.' });
      return;
    }

    const profileRes = await fetch('https://api.myanimelist.net/v2/users/@me?fields=id,name', {
      signal: AbortSignal.timeout(6000),
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });

    const profile = profileRes.ok
      ? ((await profileRes.json()) as { name?: string })
      : { name: '' };

    const session: MalTokenSession = {
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token || '',
      expiresAt: Date.now() + Number(tokenData.expires_in || 3600) * 1000,
      username: profile.name || '',
    };

    const sealed = sealSession(session);
    setMalSessionCookie(res, sealed, req);
    sendPopupResult({
      type: 'MAL_OAUTH_SUCCESS',
      username: session.username,
      sessionToken: sealed,
    });
  } catch (err) {
    sendPopupResult({
      type: 'MAL_OAUTH_ERROR',
      error: err instanceof Error ? err.message : 'MyAnimeList OAuth exchange error.',
    });
  }
}

app.get(['/auth/mal/callback', '/auth/mal/callback/'], handleMalOAuthCallback);

app.post('/api/mal/oauth/disconnect', (req, res) => {
  if (!verifySameOriginMutation(req)) {
    res.status(403).json({ error: 'Forbidden origin.' });
    return;
  }
  clearMalSessionCookie(res, req);
  res.json({ disconnected: true });
});

app.get('/api/mal/me/list', async (req, res) => {
  const { session } = extractMalSession(req);
  if (!session) {
    res.status(401).json({ error: 'Not authenticated with MyAnimeList.' });
    return;
  }

  let valid = await ensureValidMalToken(session, res);
  if (!valid) {
    clearMalSessionCookie(res);
    res.status(401).json({ error: 'MyAnimeList session expired. Please reconnect.' });
    return;
  }

  try {
    interface MalApiListNode {
      node: {
        id: number;
        title: string;
        num_episodes?: number;
        media_type?: string;
        status?: string;
        genres?: Array<{ name: string }>;
      };
      list_status: {
        status?: string;
        score?: number;
        num_episodes_watched?: number;
        num_watched_episodes?: number;
        updated_at?: string;
        comments?: string;
      };
    }

    const rawItems: MalApiListNode[] = [];
    let nextUrl: string | null =
      'https://api.myanimelist.net/v2/users/@me/animelist?fields=list_status{status,score,num_episodes_watched,updated_at,comments},num_episodes,media_type,status,genres&limit=500&nsfw=true';
    let triedRefreshOn401 = false;

    for (let page = 0; page < 6 && nextUrl; page += 1) {
      let apiRes = await fetch(nextUrl, {
        signal: AbortSignal.timeout(8000),
        headers: { Authorization: `Bearer ${valid.session.accessToken}` },
      });

      if (apiRes.status === 401 && !triedRefreshOn401 && valid.session.refreshToken) {
        triedRefreshOn401 = true;
        const refreshed = await refreshMalToken(valid.session, res);
        if (refreshed) {
          valid = refreshed;
          apiRes = await fetch(nextUrl, {
            signal: AbortSignal.timeout(8000),
            headers: { Authorization: `Bearer ${valid.session.accessToken}` },
          });
        }
      }

      if (apiRes.status === 401) {
        clearMalSessionCookie(res);
        res.status(401).json({ error: 'MyAnimeList access revoked or expired.' });
        return;
      }

      if (!apiRes.ok) {
        const errBody = await apiRes.text().catch(() => '');
        res.status(502).json({
          error: `MyAnimeList API responded with ${apiRes.status}${errBody ? `: ${errBody.slice(0, 120)}` : '.'}`,
        });
        return;
      }

      const json = (await apiRes.json()) as {
        data?: MalApiListNode[];
        paging?: { next?: string };
      };
      if (Array.isArray(json.data)) {
        rawItems.push(...json.data);
      }
      nextUrl = json.paging?.next || null;
    }

    const malIds = rawItems.map((item) => item.node.id);
    const anilistMap = await resolveMalIdsViaAniList(malIds);

    const entries = rawItems
      .map((item) => {
        const malId = item.node.id;
        const al = anilistMap.get(malId);
        if (!al || al.isAdult) return null;

        const updatedAtMs = item.list_status?.updated_at
          ? Date.parse(item.list_status.updated_at) || Date.now()
          : Date.now();

        const watchedRaw =
          item.list_status?.num_episodes_watched ??
          item.list_status?.num_watched_episodes ??
          0;
        const watchStatus = mapMalStringStatus(item.list_status?.status);
        const totalEpisodes = Math.max(0, Math.min(5000, Number(al.episodes ?? item.node.num_episodes ?? 0)));
        const currentEpisode =
          watchStatus === 'completed' && totalEpisodes > 0
            ? totalEpisodes
            : Math.max(0, Math.min(5000, Number(watchedRaw || 0)));

        return {
          anilistId: al.id,
          malId,
          title: al.title.english || al.title.romaji || item.node.title || `Anime #${al.id}`,
          titleRomaji: al.title.romaji || item.node.title || '',
          coverImage: al.coverImage.extraLarge || al.coverImage.large || al.coverImage.medium || '',
          bannerImage: al.bannerImage || '',
          format: al.format || (item.node.media_type ? item.node.media_type.toUpperCase() : 'TV'),
          releaseStatus: al.status || 'FINISHED',
          watchStatus,
          currentEpisode,
          totalEpisodes,
          rating: Math.max(0, Math.min(10, Number(item.list_status?.score || 0))),
          preferredLang: 'sub',
          notes: String(item.list_status?.comments || '').slice(0, 1000),
          genres: (al.genres || []).slice(0, 10),
          nextAiringEpisode: al.nextAiringEpisode?.episode ?? 0,
          nextAiringAt: al.nextAiringEpisode?.airingAt ?? 0,
          malUpdatedAtMs: updatedAtMs,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    res.json({
      username: valid.session.username,
      totalMalCount: rawItems.length,
      matchedCount: entries.length,
      refreshedToken: valid.refreshedToken,
      entries,
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to fetch authenticated MAL list.',
    });
  }
});

app.put('/api/mal/status', async (req, res) => {
  if (!verifySameOriginMutation(req)) {
    res.status(403).json({ error: 'Forbidden origin.' });
    return;
  }

  const { session } = extractMalSession(req);
  if (!session) {
    res.status(401).json({ error: 'Not authenticated with MyAnimeList.' });
    return;
  }

  let valid = await ensureValidMalToken(session, res);
  if (!valid) {
    clearMalSessionCookie(res);
    res.status(401).json({ error: 'MyAnimeList session expired.' });
    return;
  }

  const malId = Number(req.body?.malId);
  if (!Number.isInteger(malId) || malId <= 0) {
    res.status(400).json({ error: 'Valid positive integer malId is required.' });
    return;
  }

  const status = mapMalStringStatus(String(req.body?.watchStatus || 'watching'));
  const numWatched = Math.max(0, Math.min(5000, Math.floor(Number(req.body?.currentEpisode || 0))));
  const score = Math.max(0, Math.min(10, Math.floor(Number(req.body?.rating || 0))));
  const comments = typeof req.body?.notes === 'string' ? req.body.notes.slice(0, 1000) : undefined;

  const form = new URLSearchParams({
    status,
    num_watched_episodes: String(numWatched),
    score: String(score),
  });
  if (comments !== undefined) {
    form.set('comments', comments);
  }

  try {
    let malRes = await fetch(`https://api.myanimelist.net/v2/anime/${malId}/my_list_status`, {
      method: 'PUT',
      signal: AbortSignal.timeout(8000),
      headers: {
        Authorization: `Bearer ${valid.session.accessToken}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form,
    });

    if (malRes.status === 401 && valid.session.refreshToken) {
      const refreshed = await refreshMalToken(valid.session, res);
      if (refreshed) {
        valid = refreshed;
        malRes = await fetch(`https://api.myanimelist.net/v2/anime/${malId}/my_list_status`, {
          method: 'PUT',
          signal: AbortSignal.timeout(8000),
          headers: {
            Authorization: `Bearer ${valid.session.accessToken}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: form,
        });
      }
    }

    if (malRes.status === 401) {
      clearMalSessionCookie(res);
      res.status(401).json({ error: 'MyAnimeList session expired or revoked.' });
      return;
    }

    if (!malRes.ok) {
      const errBody = await malRes.text();
      res.status(502).json({
        error: `MyAnimeList update failed (${malRes.status}): ${errBody.slice(0, 140)}`,
      });
      return;
    }

    const updated = await malRes.json();
    res.json({
      ok: true,
      malId,
      refreshedToken: valid.refreshedToken,
      listStatus: updated,
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to push update to MyAnimeList.',
    });
  }
});

app.delete('/api/mal/status/:malId', async (req, res) => {
  if (!verifySameOriginMutation(req)) {
    res.status(403).json({ error: 'Forbidden origin.' });
    return;
  }

  const { session } = extractMalSession(req);
  if (!session) {
    res.status(401).json({ error: 'Not authenticated with MyAnimeList.' });
    return;
  }

  let valid = await ensureValidMalToken(session, res);
  if (!valid) {
    clearMalSessionCookie(res);
    res.status(401).json({ error: 'MyAnimeList session expired.' });
    return;
  }

  const malId = Number(req.params.malId);
  if (!Number.isInteger(malId) || malId <= 0) {
    res.status(400).json({ error: 'Invalid malId.' });
    return;
  }

  try {
    let malRes = await fetch(`https://api.myanimelist.net/v2/anime/${malId}/my_list_status`, {
      method: 'DELETE',
      signal: AbortSignal.timeout(8000),
      headers: {
        Authorization: `Bearer ${valid.session.accessToken}`,
      },
    });

    if (malRes.status === 401 && valid.session.refreshToken) {
      const refreshed = await refreshMalToken(valid.session, res);
      if (refreshed) {
        valid = refreshed;
        malRes = await fetch(`https://api.myanimelist.net/v2/anime/${malId}/my_list_status`, {
          method: 'DELETE',
          signal: AbortSignal.timeout(8000),
          headers: {
            Authorization: `Bearer ${valid.session.accessToken}`,
          },
        });
      }
    }

    if (malRes.status === 401) {
      clearMalSessionCookie(res);
      res.status(401).json({ error: 'MyAnimeList session expired or revoked.' });
      return;
    }

    if (!malRes.ok && malRes.status !== 404) {
      res.status(502).json({
        error: `MyAnimeList delete failed (${malRes.status}).`,
      });
      return;
    }

    res.json({ ok: true, malId, refreshedToken: valid.refreshedToken });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to delete from MyAnimeList.',
    });
  }
});

// --- AniEmbed.se & Public MAL Routes ---

app.get('/api/aniembed/check', async (req, res) => {
  const rawId = String(req.query.id || '').trim();
  const rawEp = String(req.query.ep || '1').trim();

  if (!/^\d{1,10}$/.test(rawId) || !/^\d{1,5}$/.test(rawEp)) {
    res.status(400).json({ available: false, error: 'Invalid AniList ID or episode number.' });
    return;
  }

  const anilistId = Number(rawId);
  const episode = Math.max(1, Number(rawEp));
  const cacheKey = `${anilistId}:${episode}`;
  const cached = aniembedCheckCache.get(cacheKey);
  if (cached) {
    res.json(cached);
    return;
  }

  try {
    const response = await fetch(`https://aniembed.se/e/${anilistId}/${episode}/__data.json`, {
      signal: AbortSignal.timeout(6500),
      headers: {
        Accept: 'application/json',
        'User-Agent': 'MHC-Tracker/1.0',
      },
    });

    if (!response.ok) {
      const errPayload = {
        available: false,
        error: `AniEmbed responded with ${response.status}`,
        subProviders: [],
        dubProviders: [],
      };
      if (response.status === 404) {
        aniembedCheckCache.set(cacheKey, errPayload, 60 * 1000);
      }
      res.json(errPayload);
      return;
    }

    const payload = (await response.json()) as DevaluePayload;
    const data = parseSvelteKitNodeData(payload, 1);
    if (!data) {
      res.json({
        available: false,
        error: 'Unexpected response from AniEmbed.',
        subProviders: [],
        dubProviders: [],
      });
      return;
    }

    const errText = typeof data.error === 'string' && data.error ? data.error : null;
    const servers = data.servers as
      | {
          subProviders?: Array<{ id: string; default?: boolean; tip?: string }>;
          dubProviders?: Array<{ id: string; default?: boolean; tip?: string }>;
        }
      | null
      | undefined;

    let anmxAvailable = false;
    if (errText) {
      try {
        const anmxRes = await fetch(`https://aniembed.se/api/anmx/${anilistId}/${episode}`, {
          signal: AbortSignal.timeout(3000),
          headers: { Accept: 'application/json' },
        });
        if (anmxRes.ok) {
          const anmxJson = (await anmxRes.json()) as { episode?: { episodeId?: number } };
          anmxAvailable = Boolean(anmxJson?.episode?.episodeId);
        }
      } catch {
        // Optional probe only
      }
    }

    const resultPayload = {
      available: !errText && Boolean(data.id),
      error: errText,
      slug: typeof data.id === 'string' ? data.id : null,
      subProviders: Array.isArray(servers?.subProviders) ? servers.subProviders : [],
      dubProviders: Array.isArray(servers?.dubProviders) ? servers.dubProviders : [],
      anmxAvailable,
    };
    aniembedCheckCache.set(cacheKey, resultPayload, 2 * 60 * 1000);
    res.json(resultPayload);
  } catch {
    res.json({
      available: true,
      error: null,
      subProviders: [
        { id: 'nero', default: true, tip: 'Sub and dub' },
        { id: 'yuki', default: false, tip: 'Multi quality' },
        { id: 'sora', default: false, tip: 'Soft sub' },
      ],
      dubProviders: [
        { id: 'nero', default: true, tip: 'Sub and dub' },
        { id: 'yuki', default: false, tip: 'Multi quality' },
        { id: 'sora', default: false, tip: 'Soft sub' },
      ],
      anmxAvailable: false,
      probeFallback: true,
    });
  }
});

app.get('/api/aniembed/releases', async (req, res) => {
  const page = Math.max(1, Math.min(10, Number(req.query.page || 1) || 1));
  const cacheKey = `page:${page}`;
  const cached = aniembedReleasesCache.get(cacheKey);
  if (cached) {
    res.json(cached);
    return;
  }

  try {
    const response = await fetch(`https://aniembed.se/__data.json?page=${page}`, {
      signal: AbortSignal.timeout(6500),
      headers: {
        Accept: 'application/json',
        'User-Agent': 'MHC-Tracker/1.0',
      },
    });

    if (!response.ok) {
      res.status(502).json({ error: `AniEmbed responded with ${response.status}`, results: [] });
      return;
    }

    const payload = (await response.json()) as DevaluePayload;
    const data = parseSvelteKitNodeData(payload, 1);
    const recent = data?.recent as
      | { page?: number; hasNextPage?: boolean; results?: Array<Record<string, unknown>> }
      | undefined;

    const results = Array.isArray(recent?.results)
      ? recent.results
          .filter((item) => item && typeof item.anilistId === 'number' && !item.isAdult)
          .map((item) => ({
            id: Number(item.anilistId),
            idMal: typeof item.malId === 'number' ? item.malId : null,
            slug: String(item.id || ''),
            episode: Number(item.episode || 1),
            episodes: typeof item.episodes === 'number' ? item.episodes : null,
            titleRomaji: String(item.titleRomaji || ''),
            titleEnglish: typeof item.titleEnglish === 'string' ? item.titleEnglish : null,
            coverImage: (item.coverImage as Record<string, unknown>) || {},
            format: typeof item.format === 'string' ? item.format : 'TV',
            meanScore: typeof item.meanScore === 'number' ? item.meanScore : null,
            genres: Array.isArray(item.genres) ? item.genres : [],
            airingAt: typeof item.airingAt === 'number' ? item.airingAt : 0,
            isSub: Boolean(item.isSub),
            isDub: Boolean(item.isDub),
          }))
      : [];

    const releasePayload = {
      page: recent?.page ?? page,
      hasNextPage: Boolean(recent?.hasNextPage),
      results,
    };
    aniembedReleasesCache.set(cacheKey, releasePayload, 90 * 1000);
    res.json(releasePayload);
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to reach AniEmbed releases.',
      results: [],
    });
  }
});

app.get('/api/mal/list', async (req, res) => {
  const rawUser = String(req.query.username || '').trim();
  const matchUrl = rawUser.match(/myanimelist\.net\/(?:animelist|profile)\/([a-zA-Z0-9_-]+)/i);
  const username = matchUrl ? matchUrl[1] : rawUser;

  if (!/^[a-zA-Z0-9_-]{2,32}$/.test(username)) {
    res.status(400).json({ error: 'Enter a valid MyAnimeList username (2-32 characters).' });
    return;
  }

  try {
    const rawItems: MalLoadItem[] = [];
    for (let offset = 0; offset < 1500; offset += 300) {
      const url = `https://myanimelist.net/animelist/${encodeURIComponent(username)}/load.json?status=7&offset=${offset}`;
      const malRes = await fetch(url, {
        signal: AbortSignal.timeout(8000),
        headers: {
          Accept: 'application/json',
          'User-Agent': 'Mozilla/5.0 (compatible; Kiroku/1.0)',
        },
      });

      if (malRes.status === 400 || malRes.status === 403 || malRes.status === 404) {
        res.status(malRes.status).json({
          error:
            malRes.status === 404
              ? `MyAnimeList user "${username}" was not found.`
              : `Could not access "${username}"'s list. Make sure your MyAnimeList anime list privacy is set to Public, or use Two-Way OAuth / XML Import.`,
        });
        return;
      }

      if (!malRes.ok) {
        res.status(502).json({ error: `MyAnimeList responded with ${malRes.status}.` });
        return;
      }

      const pageData = (await malRes.json()) as MalLoadItem[];
      if (!Array.isArray(pageData) || pageData.length === 0) break;
      rawItems.push(...pageData);
      if (pageData.length < 300) break;
    }

    const malIds = rawItems
      .map((item) => Number(item.anime_id))
      .filter((id) => Number.isInteger(id) && id > 0);

    const anilistMap = await resolveMalIdsViaAniList(malIds);

    const entries = rawItems
      .map((item) => {
        const malId = Number(item.anime_id);
        const al = anilistMap.get(malId);
        if (!al) return null;

        const title =
          al.title.english ||
          al.title.romaji ||
          item.anime_title_eng ||
          item.anime_title ||
          `Anime #${al.id}`;

        return {
          anilistId: al.id,
          malId,
          title,
          titleRomaji: al.title.romaji || item.anime_title || '',
          coverImage: al.coverImage.extraLarge || al.coverImage.large || al.coverImage.medium || '',
          bannerImage: al.bannerImage || '',
          format: al.format || 'TV',
          releaseStatus: al.status || 'FINISHED',
          watchStatus: mapMalStatusCode(item.status),
          currentEpisode: Math.max(0, Math.min(5000, Number(item.num_watched_episodes || 0))),
          totalEpisodes: Math.max(0, Math.min(5000, Number(al.episodes ?? item.anime_num_episodes ?? 0))),
          rating: Math.max(0, Math.min(10, Number(item.score || 0))),
          preferredLang: 'sub',
          notes: String(item.editable_notes || item.notes || '').slice(0, 1000),
          genres: (al.genres || []).slice(0, 10),
          nextAiringEpisode: al.nextAiringEpisode?.episode ?? 0,
          nextAiringAt: al.nextAiringEpisode?.airingAt ?? 0,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    res.json({
      username,
      totalMalCount: rawItems.length,
      matchedCount: entries.length,
      entries,
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to fetch MyAnimeList profile.',
    });
  }
});

app.post('/api/mal/resolve', async (req, res) => {
  const items = req.body?.items;
  if (!Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'No MyAnimeList entries provided.' });
    return;
  }

  const trimmed = items.slice(0, 1500) as Array<{
    malId: number;
    watchStatus: string;
    currentEpisode: number;
    rating: number;
    notes?: string;
    title?: string;
  }>;

  try {
    const malIds = trimmed.map((x) => Number(x.malId)).filter((id) => Number.isInteger(id) && id > 0);
    const anilistMap = await resolveMalIdsViaAniList(malIds);

    const entries = trimmed
      .map((item) => {
        const al = anilistMap.get(Number(item.malId));
        if (!al) return null;
        return {
          anilistId: al.id,
          malId: Number(item.malId),
          title: al.title.english || al.title.romaji || item.title || `Anime #${al.id}`,
          titleRomaji: al.title.romaji || '',
          coverImage: al.coverImage.extraLarge || al.coverImage.large || al.coverImage.medium || '',
          bannerImage: al.bannerImage || '',
          format: al.format || 'TV',
          releaseStatus: al.status || 'FINISHED',
          watchStatus: item.watchStatus || 'plan_to_watch',
          currentEpisode: Math.max(0, Math.min(5000, Number(item.currentEpisode || 0))),
          totalEpisodes: Math.max(0, Math.min(5000, Number(al.episodes ?? 0))),
          rating: Math.max(0, Math.min(10, Number(item.rating || 0))),
          preferredLang: 'sub',
          notes: String(item.notes || '').slice(0, 1000),
          genres: (al.genres || []).slice(0, 10),
          nextAiringEpisode: al.nextAiringEpisode?.episode ?? 0,
          nextAiringAt: al.nextAiringEpisode?.airingAt ?? 0,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    res.json({
      totalMalCount: trimmed.length,
      matchedCount: entries.length,
      entries,
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to map MyAnimeList export.',
    });
  }
});

async function startServer() {
  const isProd =
    process.env.NODE_ENV === 'production' || process.env.RENDER === 'true';

  if (!isProd) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/auth/')) {
        res.status(404).json({ error: `Route not found: ${req.path}` });
        return;
      }
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build not found. Run npm run build first.');
      }
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Kiroku server listening on http://0.0.0.0:${PORT} (${isProd ? 'production' : 'development'})`);
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

void startServer();
