import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);

const MAL_COOKIE_NAME = 'kiroku_mal_session';
const MAL_PKCE_COOKIE_NAME = 'kiroku_mal_pkce';
const OAUTH_STATE_FILE = path.join(os.tmpdir(), '.mhc_mal_oauth_state.json');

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

interface MalApiListNode {
  node: { id: number; title: string; num_episodes?: number; media_type?: string };
  list_status: {
    status?: string;
    score?: number;
    num_episodes_watched?: number;
    num_watched_episodes?: number;
    updated_at?: string;
    comments?: string;
  };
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
  omitRedirectUri?: boolean;
  mode: 'popup' | 'redirect';
  createdAt: number;
}

interface SealedPkceCookie extends PendingPkceState {
  state: string;
}

interface CompletedOAuthResult {
  type: 'MAL_OAUTH_SUCCESS' | 'MAL_OAUTH_ERROR';
  username?: string;
  sessionToken?: string;
  error?: string;
  createdAt: number;
}

function loadOrCreateSealKey(): Buffer {
  const envSecret = (process.env.SESSION_SECRET || '').trim();
  if (envSecret) return crypto.createHash('sha256').update(envSecret).digest();
  const keyPath = path.join(os.tmpdir(), '.mhc_mal_seal_key');
  try {
    const existing = fs.readFileSync(keyPath, 'utf8').trim();
    if (/^[a-f0-9]{64}$/i.test(existing)) return Buffer.from(existing, 'hex');
  } catch {
    // First run
  }
  const generated = crypto.randomBytes(32);
  try {
    fs.writeFileSync(keyPath, generated.toString('hex'), { mode: 0o600 });
  } catch {
    // Read-only filesystem
  }
  return generated;
}

const SEAL_KEY = loadOrCreateSealKey();

function sealObject<T>(payload: T): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', SEAL_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(payload), 'utf8')), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url');
}

function unsealObject<T>(token: string): T | null {
  try {
    const raw = Buffer.from(token, 'base64url');
    if (raw.length < 29) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', SEAL_KEY, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    const decrypted = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
    return JSON.parse(decrypted) as T;
  } catch {
    return null;
  }
}

function unsealSession(token: string): MalTokenSession | null {
  const parsed = unsealObject<MalTokenSession>(token);
  return parsed && typeof parsed.accessToken === 'string' ? parsed : null;
}

const pendingPkceMap = new Map<string, PendingPkceState>();
const completedOAuthMap = new Map<string, CompletedOAuthResult>();

function saveOAuthStoreToDisk() {
  try {
    fs.writeFileSync(
      OAUTH_STATE_FILE,
      sealObject({
        pending: Array.from(pendingPkceMap.entries()),
        completed: Array.from(completedOAuthMap.entries()),
      }),
      { mode: 0o600 }
    );
  } catch {
    // Ignore write failures
  }
}

function loadOAuthStoreFromDisk() {
  try {
    if (!fs.existsSync(OAUTH_STATE_FILE)) return;
    const parsed = unsealObject<{
      pending?: Array<[string, PendingPkceState]>;
      completed?: Array<[string, CompletedOAuthResult]>;
    }>(fs.readFileSync(OAUTH_STATE_FILE, 'utf8').trim());
    if (!parsed) return;
    const pkceCutoff = Date.now() - 15 * 60 * 1000;
    const doneCutoff = Date.now() - 5 * 60 * 1000;
    for (const [k, v] of parsed.pending || []) {
      if (k && v && typeof v.codeVerifier === 'string' && v.createdAt >= pkceCutoff) pendingPkceMap.set(k, v);
    }
    for (const [k, v] of parsed.completed || []) {
      if (k && v && v.createdAt >= doneCutoff) completedOAuthMap.set(k, v);
    }
  } catch {
    // Ignore corrupt cache
  }
}

loadOAuthStoreFromDisk();

function pruneMapByAge<T extends { createdAt: number }>(map: Map<string, T>, maxAgeMs: number) {
  const cutoff = Date.now() - maxAgeMs;
  let changed = false;
  for (const [k, v] of map.entries()) {
    if (v.createdAt < cutoff) {
      map.delete(k);
      changed = true;
    }
  }
  if (changed) saveOAuthStoreToDisk();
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
const malRedirectCheckCache = createTtlCache<boolean | null>(20);

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    if (key) out[key] = decodeURIComponent(part.slice(eq + 1).trim());
  }
  return out;
}

function setCookie(
  res: express.Response,
  name: string,
  value: string,
  maxAgeSec: number,
  req?: express.Request
) {
  const rawHost = (req?.get('x-forwarded-host') || req?.get('host') || '').split(',')[0].trim();
  const rawProto = (req?.get('x-forwarded-proto') || req?.protocol || '').split(',')[0].trim().toLowerCase();
  const localHttp = rawProto === 'http' && /^(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$/i.test(rawHost);
  const line = [
    `${name}=${value ? encodeURIComponent(value) : ''}`,
    'Path=/',
    'HttpOnly',
    ...(localHttp ? ['SameSite=Lax'] : ['Secure', 'SameSite=None']),
    `Max-Age=${maxAgeSec}`,
  ].join('; ');
  const prev = res.getHeader('Set-Cookie');
  res.setHeader('Set-Cookie', !prev ? line : Array.isArray(prev) ? [...prev, line] : [String(prev), line]);
}

function extractMalSession(req: express.Request): MalTokenSession | null {
  const authHeader = req.get('authorization');
  if (authHeader?.toLowerCase().startsWith('bearer ')) {
    const s = unsealSession(authHeader.slice(7).trim());
    if (s) return s;
  }
  const cookieToken = parseCookies(req.get('cookie'))[MAL_COOKIE_NAME];
  return cookieToken ? unsealSession(cookieToken) : null;
}

function getPkceFromRequest(state: string, req: express.Request): PendingPkceState | undefined {
  if (!state) return undefined;
  const hit = pendingPkceMap.get(state);
  if (hit) return hit;
  const rawCookie = parseCookies(req.get('cookie'))[MAL_PKCE_COOKIE_NAME];
  if (!rawCookie) return undefined;
  const fromCookie = unsealObject<SealedPkceCookie>(rawCookie);
  if (
    fromCookie &&
    fromCookie.state === state &&
    typeof fromCookie.codeVerifier === 'string' &&
    Date.now() - Number(fromCookie.createdAt || 0) < 15 * 60 * 1000
  ) {
    return fromCookie;
  }
  return undefined;
}

function verifySameOriginMutation(req: express.Request): boolean {
  const origin = req.get('origin');
  const rawHost = req.get('x-forwarded-host') || req.get('host');
  if (origin && rawHost) {
    try {
      const norm = (h: string) => h.split(',')[0].trim().toLowerCase().replace(/:(80|443)$/, '');
      return norm(new URL(origin).host) === norm(rawHost);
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
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function getMalRedirectUri(req: express.Request): string {
  const rawHost = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
  const rawProto = (req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim().toLowerCase();
  const isLocal = /^(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$/i.test(rawHost);
  const reqProto = isLocal ? (rawProto === 'https' ? 'https' : 'http') : 'https';
  const reqBase = rawHost ? `${reqProto}://${rawHost.replace(/:(80|443)$/, '')}` : '';
  const chosenBase =
    reqBase && !isLocal
      ? reqBase
      : normalizeBaseUrl(process.env.APP_URL || '') || reqBase || normalizeBaseUrl(process.env.RENDER_EXTERNAL_URL || '');
  return `${chosenBase.replace(/\/+$/, '')}/auth/mal/callback`;
}

function buildMalAuthorizeUrl(opts: { clientId: string; codeChallenge: string; state: string; redirectUri?: string }) {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: opts.clientId,
    code_challenge: opts.codeChallenge,
    code_challenge_method: 'plain',
    state: opts.state,
  });
  if (opts.redirectUri) params.set('redirect_uri', opts.redirectUri);
  return `https://myanimelist.net/v1/oauth2/authorize?${params.toString()}`;
}

async function probeMalAuthorizeUrl(url: string): Promise<{ ok: boolean; status: number }> {
  try {
    const res = await fetch(url, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(4500) });
    return { ok: res.status >= 200 && res.status < 400, status: res.status };
  } catch {
    return { ok: true, status: 0 };
  }
}

async function fetchMalProfileName(accessToken: string): Promise<string> {
  const res = await fetch('https://api.myanimelist.net/v2/users/@me?fields=id,name', {
    signal: AbortSignal.timeout(6000),
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) return '';
  const profile = (await res.json()) as { name?: string };
  return profile.name || '';
}

async function refreshMalToken(
  session: MalTokenSession,
  res: express.Response,
  req?: express.Request
): Promise<{ session: MalTokenSession; refreshedToken: string } | null> {
  const clientId = (process.env.MAL_CLIENT_ID || '').trim();
  const clientSecret = (process.env.MAL_CLIENT_SECRET || '').trim();
  if (!clientId || !session.refreshToken) return null;

  const body = new URLSearchParams({
    client_id: clientId,
    grant_type: 'refresh_token',
    refresh_token: session.refreshToken,
  });
  if (clientSecret) body.set('client_secret', clientSecret);

  try {
    const tokenRes = await fetch('https://myanimelist.net/v1/oauth2/token', {
      method: 'POST',
      signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    if (!tokenRes.ok) return null;
    const tokenData = (await tokenRes.json()) as { access_token?: string; refresh_token?: string; expires_in?: number };
    if (!tokenData.access_token) return null;

    const updated: MalTokenSession = {
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token || session.refreshToken,
      expiresAt: Date.now() + Number(tokenData.expires_in || 3600) * 1000,
      username: session.username,
    };
    const sealed = sealObject(updated);
    setCookie(res, MAL_COOKIE_NAME, sealed, 30 * 24 * 60 * 60, req);
    return { session: updated, refreshedToken: sealed };
  } catch {
    return null;
  }
}

async function exchangeCodeForMalSession(opts: {
  code: string;
  state: string;
  pkce: PendingPkceState;
  req: express.Request;
}): Promise<{ session: MalTokenSession; sealed: string } | { error: string; status: number }> {
  const clientId = (process.env.MAL_CLIENT_ID || '').trim();
  const clientSecret = (process.env.MAL_CLIENT_SECRET || '').trim();
  if (!clientId) return { error: 'MAL_CLIENT_ID is not configured on the server.', status: 400 };

  const body = new URLSearchParams({
    client_id: clientId,
    grant_type: 'authorization_code',
    code: opts.code,
    code_verifier: opts.pkce.codeVerifier,
  });
  if (!opts.pkce.omitRedirectUri) body.set('redirect_uri', opts.pkce.redirectUri || getMalRedirectUri(opts.req));
  if (clientSecret) body.set('client_secret', clientSecret);

  const tokenRes = await fetch('https://myanimelist.net/v1/oauth2/token', {
    method: 'POST',
    signal: AbortSignal.timeout(8000),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!tokenRes.ok) {
    const errText = await tokenRes.text();
    console.error('[MAL OAuth] Token exchange failed:', tokenRes.status, errText.slice(0, 200));
    return { error: `Token exchange failed (${tokenRes.status}): ${errText.slice(0, 160)}`, status: 502 };
  }

  const tokenData = (await tokenRes.json()) as { access_token?: string; refresh_token?: string; expires_in?: number };
  if (!tokenData.access_token) return { error: 'Missing access token from MyAnimeList.', status: 502 };

  pendingPkceMap.delete(opts.state);
  const session: MalTokenSession = {
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token || '',
    expiresAt: Date.now() + Number(tokenData.expires_in || 3600) * 1000,
    username: await fetchMalProfileName(tokenData.access_token),
  };
  const sealed = sealObject(session);
  completedOAuthMap.set(opts.state, {
    type: 'MAL_OAUTH_SUCCESS',
    username: session.username,
    sessionToken: sealed,
    createdAt: Date.now(),
  });
  saveOAuthStoreToDisk();
  return { session, sealed };
}

async function malApiFetch(
  req: express.Request,
  res: express.Response,
  url: string,
  init: RequestInit = {},
  stateRef?: { session: MalTokenSession; refreshedToken?: string }
): Promise<{ response: Response; state: { session: MalTokenSession; refreshedToken?: string } } | null> {
  let state = stateRef;
  if (!state) {
    const rawSession = extractMalSession(req);
    if (!rawSession) {
      res.status(401).json({ error: 'Not authenticated with MyAnimeList.' });
      return null;
    }
    if (rawSession.expiresAt > Date.now() + 60_000) {
      state = { session: rawSession };
    } else {
      const refreshed = await refreshMalToken(rawSession, res, req);
      if (!refreshed) {
        setCookie(res, MAL_COOKIE_NAME, '', 0, req);
        res.status(401).json({ error: 'MyAnimeList session expired. Please reconnect.' });
        return null;
      }
      state = refreshed;
    }
  }

  const doFetch = (token: string) =>
    fetch(url, {
      ...init,
      signal: AbortSignal.timeout(8000),
      headers: { ...((init.headers as Record<string, string>) || {}), Authorization: `Bearer ${token}` },
    });

  let apiRes = await doFetch(state.session.accessToken);
  if (apiRes.status === 401 && state.session.refreshToken) {
    const refreshed = await refreshMalToken(state.session, res, req);
    if (refreshed) {
      state = refreshed;
      apiRes = await doFetch(state.session.accessToken);
    }
  }
  if (apiRes.status === 401) {
    setCookie(res, MAL_COOKIE_NAME, '', 0, req);
    res.status(401).json({ error: 'MyAnimeList session expired or revoked.' });
    return null;
  }
  return { response: apiRes, state };
}

function resolveDevalueValue(table: unknown[], idx: unknown, seen = new Set<number>()): unknown {
  if (typeof idx !== 'number') return idx;
  if (idx < 0 || idx >= table.length || seen.has(idx)) return null;
  const raw = table[idx];
  if (raw === null || typeof raw !== 'object') return raw;
  seen.add(idx);
  const out = Array.isArray(raw)
    ? raw.map((item) => resolveDevalueValue(table, item, seen))
    : Object.fromEntries(Object.entries(raw as Record<string, unknown>).map(([k, v]) => [k, resolveDevalueValue(table, v, seen)]));
  seen.delete(idx);
  return out;
}

function parseSvelteKitNodeData(json: DevaluePayload, nodeIndex: number): Record<string, unknown> | null {
  const node = json?.nodes?.[nodeIndex];
  if (!node || !Array.isArray(node.data) || node.data.length === 0) return null;
  const resolved = resolveDevalueValue(node.data, 0);
  return resolved && typeof resolved === 'object' && !Array.isArray(resolved) ? (resolved as Record<string, unknown>) : null;
}

const MAL_CODE_TO_STATUS: Record<number, string> = {
  1: 'watching',
  2: 'completed',
  3: 'on_hold',
  4: 'dropped',
  6: 'plan_to_watch',
};

function mapMalStringStatus(status: string | undefined): string {
  return status === 'watching' || status === 'completed' || status === 'on_hold' || status === 'dropped' || status === 'plan_to_watch'
    ? status
    : 'plan_to_watch';
}

function mapResolvedEntry(opts: {
  al: AniListResolvedMedia;
  malId: number;
  watchStatus: string;
  currentEpisode: number;
  totalEpisodesFallback?: number;
  rating: number;
  notes?: string;
  fallbackTitle?: string;
  fallbackFormat?: string;
}) {
  const { al } = opts;
  const totalEpisodes = Math.max(0, Math.min(5000, Number(al.episodes ?? opts.totalEpisodesFallback ?? 0)));
  const currentEpisode =
    opts.watchStatus === 'completed' && totalEpisodes > 0
      ? totalEpisodes
      : Math.max(0, Math.min(5000, Number(opts.currentEpisode || 0)));
  return {
    anilistId: al.id,
    malId: opts.malId,
    title: al.title.english || al.title.romaji || opts.fallbackTitle || `Anime #${al.id}`,
    titleRomaji: al.title.romaji || opts.fallbackTitle || '',
    coverImage: al.coverImage.extraLarge || al.coverImage.large || al.coverImage.medium || '',
    bannerImage: al.bannerImage || '',
    format: al.format || opts.fallbackFormat || 'TV',
    releaseStatus: al.status || 'FINISHED',
    watchStatus: opts.watchStatus,
    currentEpisode,
    totalEpisodes,
    rating: Math.max(0, Math.min(10, Number(opts.rating || 0))),
    preferredLang: 'sub' as const,
    notes: String(opts.notes || '').slice(0, 1000),
    genres: (al.genres || []).slice(0, 10),
    nextAiringEpisode: al.nextAiringEpisode?.episode ?? 0,
    nextAiringAt: al.nextAiringEpisode?.airingAt ?? 0,
  };
}

async function resolveMalIdsViaAniList(malIds: number[]): Promise<Map<number, AniListResolvedMedia>> {
  const map = new Map<number, AniListResolvedMedia>();
  const missing: number[] = [];
  for (const malId of new Set(malIds.filter((id) => Number.isInteger(id) && id > 0))) {
    const cached = malAniListCache.get(String(malId));
    if (cached) map.set(malId, cached);
    else missing.push(malId);
  }
  if (missing.length === 0) return map;

  const query = `query($ids:[Int]){Page(page:1,perPage:50){media(idMal_in:$ids,type:ANIME){id idMal isAdult title{romaji english native}coverImage{extraLarge large medium}bannerImage format status episodes genres nextAiringEpisode{episode airingAt}}}}`;
  const postBatch = (chunk: number[]) =>
    fetch('https://graphql.anilist.co', {
      method: 'POST',
      signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query, variables: { ids: chunk } }),
    });

  for (let i = 0; i < missing.length; i += 50) {
    const chunk = missing.slice(i, i + 50);
    let res = await postBatch(chunk);
    if (res.status === 429) {
      await new Promise((r) => setTimeout(r, Math.min(5, Math.max(1, Number(res.headers.get('retry-after') || 2))) * 1000));
      res = await postBatch(chunk);
    }
    if (!res.ok) throw new Error(`AniList batch mapping failed (${res.status})`);
    const json = (await res.json()) as { data?: { Page?: { media?: AniListResolvedMedia[] } } };
    for (const m of json?.data?.Page?.media || []) {
      if (typeof m.idMal === 'number') {
        map.set(m.idMal, m);
        malAniListCache.set(String(m.idMal), m, 30 * 60 * 1000);
      }
    }
    if (i + 50 < missing.length) await new Promise((r) => setTimeout(r, 250));
  }
  return map;
}

function renderOAuthCallbackHtml(
  payload: { type: 'MAL_OAUTH_SUCCESS' | 'MAL_OAUTH_ERROR'; username?: string; sessionToken?: string; error?: string },
  flowMode: 'popup' | 'redirect'
) {
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const isOk = payload.type === 'MAL_OAUTH_SUCCESS';
  const safeMsg = (isOk ? 'MyAnimeList connected. Returning to MHC...' : String(payload.error || 'Authorization failed. You may close this window.'))
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const safeToken = String(payload.sessionToken || '').replace(/[^A-Za-z0-9_-]/g, '');
  const tokenBox = isOk && safeToken
    ? `<div style="margin:14px 0;padding:10px;background:#131E2C;border:1px solid #35506E;text-align:left;"><p style="margin:0 0 6px;font-size:11px;color:#93ADC7;">If the original window didn't update automatically, copy this Connection Code:</p><div style="display:flex;gap:6px;align-items:center;"><input id="conn-code" readonly value="${safeToken}" style="flex:1;padding:6px;background:#090E14;color:#7CC4FA;border:1px solid #2E4866;font-family:monospace;font-size:11px;" /><button type="button" onclick="navigator.clipboard&&navigator.clipboard.writeText(document.getElementById('conn-code').value)" style="padding:6px 10px;background:#263547;color:#fff;border:1px solid #4982B8;cursor:pointer;font-size:11px;font-weight:bold;">Copy</button></div></div>`
    : '';
  const errParam = !isOk && payload.error ? `&mal_error=${encodeURIComponent(payload.error)}` : '';
  const redirectTarget = isOk ? '/?mal_oauth=connected' : `/?mal_oauth=error${errParam}`;
  return `<!doctype html><html><body style="background:#0b0d12;color:#f4f5f7;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;"><div style="text-align:center;padding:24px;max-width:460px;"><p id="msg" style="margin:0 0 16px;font-size:14px;line-height:1.5;">${safeMsg}</p>${tokenBox}<div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;"><button type="button" onclick="window.close()" style="padding:8px 16px;background:#263547;color:#f4f5f7;border:1px solid #4982B8;cursor:pointer;font-weight:bold;font-size:12px;">Close Window</button><a href="/" style="padding:8px 16px;background:#F6A623;color:#2F1D00;border:1px solid #B5720C;text-decoration:none;font-weight:bold;font-size:12px;">Return to MHC</a></div></div><script>(function(){var p=${safeJson},m=${JSON.stringify(flowMode)};try{if(p.type==='MAL_OAUTH_SUCCESS'&&p.sessionToken)localStorage.setItem('mhc_mal_session_v1',String(p.sessionToken))}catch(e){}try{localStorage.setItem('mhc_mal_oauth_result_v1',JSON.stringify({payload:p,ts:Date.now()}))}catch(e){}try{if(typeof BroadcastChannel!=='undefined'){var c=new BroadcastChannel('mhc_mal_oauth');c.postMessage(p);c.close()}}catch(e){}var s=false;try{if(window.opener&&!window.opener.closed){window.opener.postMessage(p,'*');s=true}}catch(e){}if(m==='redirect'&&!s){setTimeout(function(){window.location.replace(${JSON.stringify(redirectTarget)})},${isOk ? '250' : '1200'})}else if(${isOk ? 'true' : 'false'}&&s){setTimeout(function(){window.close()},650)}})()</script></body></html>`;
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));

// --- MyAnimeList OAuth 2.0 (PKCE) & Two-Way Sync Routes ---

app.get('/api/mal/oauth/status', async (req, res) => {
  const clientId = (process.env.MAL_CLIENT_ID || '').trim();
  const configured = Boolean(clientId);
  const hasSecret = Boolean((process.env.MAL_CLIENT_SECRET || '').trim());
  const session = extractMalSession(req);
  const redirectUri = getMalRedirectUri(req);

  let redirectUriRegistered: boolean | null = null;
  if (configured && redirectUri) {
    const cacheKey = `${clientId}:${redirectUri}`;
    const cached = req.query.fresh === '1' ? undefined : malRedirectCheckCache.get(cacheKey);
    if (cached !== undefined) {
      redirectUriRegistered = cached;
    } else {
      const probe = await probeMalAuthorizeUrl(
        buildMalAuthorizeUrl({ clientId, codeChallenge: 'check_redirect_uri_registration_0123456789_abcdef', state: 'check', redirectUri })
      );
      redirectUriRegistered = probe.status === 401 ? false : probe.ok ? true : null;
      malRedirectCheckCache.set(cacheKey, redirectUriRegistered, 45 * 1000);
    }
  }

  res.json({ configured, hasSecret, connected: Boolean(session), username: session?.username || '', redirectUri, redirectUriRegistered });
});

app.get('/api/mal/oauth/url', async (req, res) => {
  const clientId = (process.env.MAL_CLIENT_ID || '').trim();
  const redirectUri = getMalRedirectUri(req);
  if (!clientId) {
    res.status(400).json({ error: 'MAL_CLIENT_ID is not configured on the server.', configured: false, redirectUri });
    return;
  }

  pruneMapByAge(pendingPkceMap, 15 * 60 * 1000);
  const state = crypto.randomBytes(16).toString('hex');
  const codeVerifier = crypto.randomBytes(48).toString('base64url');
  const mode: 'popup' | 'redirect' = req.query.mode === 'redirect' ? 'redirect' : 'popup';
  const omitRedirectUri = req.query.omitRedirectUri === '1' || req.query.omitRedirectUri === 'true';

  const primaryUrl = buildMalAuthorizeUrl({
    clientId,
    codeChallenge: codeVerifier,
    state,
    redirectUri: omitRedirectUri ? undefined : redirectUri,
  });

  if (!omitRedirectUri) {
    const probe = await probeMalAuthorizeUrl(primaryUrl);
    if (!probe.ok && probe.status === 401) {
      const noRedirProbe = await probeMalAuthorizeUrl(buildMalAuthorizeUrl({ clientId, codeChallenge: codeVerifier, state }));
      const isBadClient = !noRedirProbe.ok && noRedirProbe.status === 401;
      res.status(400).json({
        configured: true,
        code: isBadClient ? 'INVALID_CLIENT_ID' : 'REDIRECT_URI_MISMATCH',
        redirectUri,
        error: isBadClient
          ? 'MyAnimeList rejected MAL_CLIENT_ID (invalid_client). Double-check that MAL_CLIENT_ID in your server environment matches your app at myanimelist.net/apiconfig.'
          : `MyAnimeList rejected Callback URL "${redirectUri}" (invalid_client). Add this exact Callback URL in myanimelist.net/apiconfig under App Redirect URL, or use Manual Connect -> "Open with saved URL".`,
      });
      return;
    }
  }

  const pkceEntry: PendingPkceState = { codeVerifier, redirectUri, omitRedirectUri, mode, createdAt: Date.now() };
  pendingPkceMap.set(state, pkceEntry);
  saveOAuthStoreToDisk();
  setCookie(res, MAL_PKCE_COOKIE_NAME, sealObject<SealedPkceCookie>({ ...pkceEntry, state }), 900, req);
  res.json({ configured: true, state, redirectUri, omitRedirectUri, url: primaryUrl });
});

app.get('/api/mal/oauth/poll', (req, res) => {
  pruneMapByAge(completedOAuthMap, 5 * 60 * 1000);
  const state = String(req.query.state || '').trim();
  if (!state) {
    res.status(400).json({ ready: false, error: 'Missing state.' });
    return;
  }
  const hit = completedOAuthMap.get(state);
  if (!hit) {
    res.json({ ready: false });
    return;
  }
  if (hit.type === 'MAL_OAUTH_SUCCESS' && hit.sessionToken) {
    setCookie(res, MAL_COOKIE_NAME, hit.sessionToken, 30 * 24 * 60 * 60, req);
  }
  res.json({ ready: true, type: hit.type, username: hit.username || '', sessionToken: hit.sessionToken, error: hit.error });
});

app.post('/api/mal/oauth/complete', async (req, res) => {
  if (!verifySameOriginMutation(req)) {
    res.status(403).json({ error: 'Forbidden origin.' });
    return;
  }
  const rawValue = String(req.body?.value || '').trim();
  if (!rawValue) {
    res.status(400).json({ error: 'Paste a Connection Code or Callback URL.' });
    return;
  }

  const directSession = unsealSession(rawValue);
  if (directSession) {
    const sealed = sealObject(directSession);
    setCookie(res, MAL_COOKIE_NAME, sealed, 30 * 24 * 60 * 60, req);
    res.json({ ok: true, username: directSession.username, sessionToken: sealed });
    return;
  }

  let code = '';
  let state = '';
  try {
    const parsedUrl = new URL(rawValue.startsWith('http') ? rawValue : `https://placeholder.local/${rawValue.replace(/^\/+/, '')}`);
    code = parsedUrl.searchParams.get('code') || '';
    state = parsedUrl.searchParams.get('state') || '';
  } catch {
    res.status(400).json({ error: 'Unrecognized Connection Code or Callback URL.' });
    return;
  }
  if (!code || !state) {
    res.status(400).json({ error: 'Invalid Connection Code or Callback URL (missing code or state).' });
    return;
  }

  const prior = completedOAuthMap.get(state);
  if (prior?.type === 'MAL_OAUTH_SUCCESS' && prior.sessionToken) {
    setCookie(res, MAL_COOKIE_NAME, prior.sessionToken, 30 * 24 * 60 * 60, req);
    res.json({ ok: true, username: prior.username || '', sessionToken: prior.sessionToken });
    return;
  }

  const pkce = getPkceFromRequest(state, req);
  if (!pkce) {
    res.status(400).json({ error: 'OAuth code/state expired. Generate a fresh authorization link and try again.' });
    return;
  }

  try {
    const result = await exchangeCodeForMalSession({ code, state, pkce, req });
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    setCookie(res, MAL_COOKIE_NAME, result.sealed, 30 * 24 * 60 * 60, req);
    res.json({ ok: true, username: result.session.username, sessionToken: result.sealed });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Manual MAL connection failed.' });
  }
});

app.post('/api/mal/oauth/token', async (req, res) => {
  if (!verifySameOriginMutation(req)) {
    res.status(403).json({ error: 'Forbidden origin.' });
    return;
  }
  const accessToken = String(req.body?.accessToken || '').trim();
  const refreshToken = String(req.body?.refreshToken || '').trim();
  if (accessToken.length < 20) {
    res.status(400).json({ error: 'Enter a valid MyAnimeList OAuth Access Token.' });
    return;
  }
  try {
    const profileRes = await fetch('https://api.myanimelist.net/v2/users/@me?fields=id,name', {
      signal: AbortSignal.timeout(7000),
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (profileRes.status === 401) {
      res.status(401).json({ error: 'MyAnimeList rejected that access token (401 Unauthorized).' });
      return;
    }
    if (!profileRes.ok) {
      res.status(502).json({ error: `MyAnimeList returned ${profileRes.status} while verifying token.` });
      return;
    }
    const profile = (await profileRes.json()) as { name?: string };
    const session: MalTokenSession = {
      accessToken,
      refreshToken,
      expiresAt: Date.now() + 28 * 24 * 60 * 60 * 1000,
      username: profile.name || '',
    };
    const sealed = sealObject(session);
    setCookie(res, MAL_COOKIE_NAME, sealed, 30 * 24 * 60 * 60, req);
    res.json({ ok: true, username: session.username, sessionToken: sealed });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to verify MAL token.' });
  }
});

async function handleMalOAuthCallback(req: express.Request, res: express.Response) {
  const code = String(req.query.code || '');
  const state = String(req.query.state || '');
  const oauthError = String(req.query.error || '');
  const oauthErrorDesc = String(req.query.error_description || req.query.message || '');
  const pkce = getPkceFromRequest(state, req);
  const flowMode: 'popup' | 'redirect' = pkce?.mode === 'redirect' ? 'redirect' : 'popup';

  const sendResult = (payload: { type: 'MAL_OAUTH_SUCCESS' | 'MAL_OAUTH_ERROR'; username?: string; sessionToken?: string; error?: string }) => {
    if (state) {
      pruneMapByAge(completedOAuthMap, 5 * 60 * 1000);
      completedOAuthMap.set(state, { ...payload, createdAt: Date.now() });
      saveOAuthStoreToDisk();
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(renderOAuthCallbackHtml(payload, flowMode));
  };

  if (state) {
    const prior = completedOAuthMap.get(state);
    if (prior?.type === 'MAL_OAUTH_SUCCESS' && prior.sessionToken) {
      setCookie(res, MAL_COOKIE_NAME, prior.sessionToken, 30 * 24 * 60 * 60, req);
      sendResult({ type: 'MAL_OAUTH_SUCCESS', username: prior.username, sessionToken: prior.sessionToken });
      return;
    }
  }

  if (oauthError || !code || !state) {
    const msg = oauthErrorDesc ? `${oauthError}: ${oauthErrorDesc}` : oauthError || 'Missing authorization code.';
    console.error('[MAL OAuth] Callback error:', msg);
    sendResult({ type: 'MAL_OAUTH_ERROR', error: msg });
    return;
  }
  if (!pkce) {
    console.error('[MAL OAuth] Missing/expired PKCE state on callback:', state.slice(0, 8));
    sendResult({ type: 'MAL_OAUTH_ERROR', error: 'Expired or invalid OAuth state. Please try connecting again.' });
    return;
  }

  setCookie(res, MAL_PKCE_COOKIE_NAME, '', 0, req);
  try {
    const result = await exchangeCodeForMalSession({ code, state, pkce, req });
    if ('error' in result) {
      sendResult({ type: 'MAL_OAUTH_ERROR', error: result.error });
      return;
    }
    setCookie(res, MAL_COOKIE_NAME, result.sealed, 30 * 24 * 60 * 60, req);
    sendResult({ type: 'MAL_OAUTH_SUCCESS', username: result.session.username, sessionToken: result.sealed });
  } catch (err) {
    console.error('[MAL OAuth] Callback exception:', err);
    sendResult({ type: 'MAL_OAUTH_ERROR', error: err instanceof Error ? err.message : 'MyAnimeList OAuth exchange error.' });
  }
}

app.get(['/auth/mal/callback', '/auth/mal/callback/'], handleMalOAuthCallback);

app.post('/api/mal/oauth/disconnect', (req, res) => {
  if (!verifySameOriginMutation(req)) {
    res.status(403).json({ error: 'Forbidden origin.' });
    return;
  }
  setCookie(res, MAL_COOKIE_NAME, '', 0, req);
  res.json({ disconnected: true });
});

app.get('/api/mal/me/list', async (req, res) => {
  try {
    const rawItems: MalApiListNode[] = [];
    let nextUrl: string | null =
      'https://api.myanimelist.net/v2/users/@me/animelist?fields=list_status{status,score,num_episodes_watched,updated_at,comments},num_episodes,media_type,status,genres&limit=500&nsfw=true';
    let tokenState: { session: MalTokenSession; refreshedToken?: string } | undefined;

    for (let page = 0; page < 6 && nextUrl; page += 1) {
      const fetched = await malApiFetch(req, res, nextUrl, {}, tokenState);
      if (!fetched) return;
      tokenState = fetched.state;
      if (!fetched.response.ok) {
        const errBody = await fetched.response.text().catch(() => '');
        res.status(502).json({
          error: `MyAnimeList API responded with ${fetched.response.status}${errBody ? `: ${errBody.slice(0, 120)}` : '.'}`,
        });
        return;
      }
      const json = (await fetched.response.json()) as { data?: MalApiListNode[]; paging?: { next?: string } };
      if (Array.isArray(json.data)) rawItems.push(...json.data);
      nextUrl = json.paging?.next || null;
    }

    const anilistMap = await resolveMalIdsViaAniList(rawItems.map((item) => item.node.id));
    const entries = rawItems
      .map((item) => {
        const al = anilistMap.get(item.node.id);
        if (!al || al.isAdult) return null;
        return {
          ...mapResolvedEntry({
            al,
            malId: item.node.id,
            watchStatus: mapMalStringStatus(item.list_status?.status),
            currentEpisode: Number(item.list_status?.num_episodes_watched ?? item.list_status?.num_watched_episodes ?? 0),
            totalEpisodesFallback: item.node.num_episodes,
            rating: Number(item.list_status?.score || 0),
            notes: item.list_status?.comments,
            fallbackTitle: item.node.title,
            fallbackFormat: item.node.media_type?.toUpperCase(),
          }),
          malUpdatedAtMs: item.list_status?.updated_at ? Date.parse(item.list_status.updated_at) || Date.now() : Date.now(),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    res.json({
      username: tokenState?.session.username || '',
      totalMalCount: rawItems.length,
      matchedCount: entries.length,
      refreshedToken: tokenState?.refreshedToken,
      entries,
    });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to fetch authenticated MAL list.' });
  }
});

app.put('/api/mal/status', async (req, res) => {
  if (!verifySameOriginMutation(req)) {
    res.status(403).json({ error: 'Forbidden origin.' });
    return;
  }
  const malId = Number(req.body?.malId);
  if (!Number.isInteger(malId) || malId <= 0) {
    res.status(400).json({ error: 'Valid positive integer malId is required.' });
    return;
  }

  const form = new URLSearchParams({
    status: mapMalStringStatus(String(req.body?.watchStatus || 'watching')),
    num_watched_episodes: String(Math.max(0, Math.min(5000, Math.floor(Number(req.body?.currentEpisode || 0))))),
    score: String(Math.max(0, Math.min(10, Math.floor(Number(req.body?.rating || 0))))),
  });
  if (typeof req.body?.notes === 'string') form.set('comments', req.body.notes.slice(0, 1000));

  try {
    const fetched = await malApiFetch(req, res, `https://api.myanimelist.net/v2/anime/${malId}/my_list_status`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
    });
    if (!fetched) return;
    if (!fetched.response.ok) {
      const errBody = await fetched.response.text();
      res.status(502).json({ error: `MyAnimeList update failed (${fetched.response.status}): ${errBody.slice(0, 140)}` });
      return;
    }
    res.json({ ok: true, malId, refreshedToken: fetched.state.refreshedToken, listStatus: await fetched.response.json() });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to push update to MyAnimeList.' });
  }
});

app.delete('/api/mal/status/:malId', async (req, res) => {
  if (!verifySameOriginMutation(req)) {
    res.status(403).json({ error: 'Forbidden origin.' });
    return;
  }
  const malId = Number(req.params.malId);
  if (!Number.isInteger(malId) || malId <= 0) {
    res.status(400).json({ error: 'Invalid malId.' });
    return;
  }
  try {
    const fetched = await malApiFetch(req, res, `https://api.myanimelist.net/v2/anime/${malId}/my_list_status`, { method: 'DELETE' });
    if (!fetched) return;
    if (!fetched.response.ok && fetched.response.status !== 404) {
      res.status(502).json({ error: `MyAnimeList delete failed (${fetched.response.status}).` });
      return;
    }
    res.json({ ok: true, malId, refreshedToken: fetched.state.refreshedToken });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to delete from MyAnimeList.' });
  }
});

// --- AniEmbed.se, Offline Stream Proxy & Public MAL Routes ---

interface SealedStreamAsset {
  u: string;
  h: Record<string, string>;
  exp: number;
}

function assertSafeExternalStreamUrl(rawUrl: string, baseUrl?: string): string | null {
  try {
    let cleaned = String(rawUrl || '').trim();
    if (!cleaned) return null;
    if (cleaned.startsWith('https:///')) cleaned = `https://${cleaned.slice(9)}`;
    else if (cleaned.startsWith('http:///')) cleaned = `http://${cleaned.slice(8)}`;
    else if (cleaned.startsWith('//')) cleaned = `https:${cleaned}`;
    const parsed = baseUrl ? new URL(cleaned, baseUrl) : new URL(cleaned);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.toLowerCase();
    if (
      !host ||
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === '::1' ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe80') ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^0\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function sanitizeUpstreamHeaders(rawHeaders: Record<string, unknown> | undefined): Record<string, string> {
  const safe: Record<string, string> = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  };
  if (rawHeaders && typeof rawHeaders === 'object') {
    for (const [k, v] of Object.entries(rawHeaders)) {
      if (typeof v !== 'string' || !v.trim()) continue;
      const lower = k.toLowerCase();
      if (lower === 'referer' || lower === 'origin' || lower === 'user-agent') {
        safe[k] = v.trim().slice(0, 300);
      }
    }
  }
  return safe;
}

function convertSrtToVtt(srtText: string): string {
  const normalized = srtText.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '').trim();
  if (normalized.startsWith('WEBVTT')) return normalized;
  const converted = normalized.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
  return `WEBVTT\n\n${converted}\n`;
}

async function fetchAniEmbedInfo(anilistId: number, episode: number): Promise<Record<string, unknown>> {
  const cacheKey = `${anilistId}:${episode}`;
  const cached = aniembedCheckCache.get(cacheKey);
  if (cached) return cached;

  const response = await fetch(`https://aniembed.se/e/${anilistId}/${episode}/__data.json`, {
    signal: AbortSignal.timeout(6500),
    headers: { Accept: 'application/json', 'User-Agent': 'MHC-Tracker/1.0' },
  });
  if (!response.ok) {
    const errPayload = { available: false, error: `AniEmbed responded with ${response.status}`, subProviders: [], dubProviders: [] };
    if (response.status === 404) aniembedCheckCache.set(cacheKey, errPayload, 60 * 1000);
    return errPayload;
  }
  const data = parseSvelteKitNodeData((await response.json()) as DevaluePayload, 1);
  if (!data) {
    return { available: false, error: 'Unexpected response from AniEmbed.', subProviders: [], dubProviders: [] };
  }

  const errText = typeof data.error === 'string' && data.error ? data.error : null;
  const servers = data.servers as
    | { subProviders?: Array<{ id: string; default?: boolean; tip?: string }>; dubProviders?: Array<{ id: string; default?: boolean; tip?: string }> }
    | undefined;
  let anmxAvailable = false;
  if (errText) {
    try {
      const anmxRes = await fetch(`https://aniembed.se/api/anmx/${anilistId}/${episode}`, {
        signal: AbortSignal.timeout(3000),
        headers: { Accept: 'application/json' },
      });
      if (anmxRes.ok) anmxAvailable = Boolean(((await anmxRes.json()) as { episode?: { episodeId?: number } })?.episode?.episodeId);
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
  return resultPayload;
}

app.get('/api/aniembed/check', async (req, res) => {
  const rawId = String(req.query.id || '').trim();
  const rawEp = String(req.query.ep || '1').trim();
  if (!/^\d{1,10}$/.test(rawId) || !/^\d{1,5}$/.test(rawEp)) {
    res.status(400).json({ available: false, error: 'Invalid AniList ID or episode number.' });
    return;
  }
  try {
    const info = await fetchAniEmbedInfo(Number(rawId), Math.max(1, Number(rawEp)));
    res.json(info);
  } catch {
    const fallbackProviders = [
      { id: 'nero', default: true, tip: 'Sub and dub' },
      { id: 'yuki', default: false, tip: 'Multi quality' },
      { id: 'sora', default: false, tip: 'Soft sub' },
    ];
    res.json({ available: true, error: null, subProviders: fallbackProviders, dubProviders: fallbackProviders, anmxAvailable: false, probeFallback: true });
  }
});

function parsePlaylistHeight(resolution: string): number {
  const match = resolution.match(/^\d+x(\d+)$/i);
  return match ? Number(match[1]) : 0;
}

function qualityLabelFromHeight(height: number, fallback: string): string {
  if (height >= 1000 && height <= 1120) return '1080p';
  if (height >= 680 && height <= 760) return '720p';
  if (height >= 440 && height <= 520) return '480p';
  if (height >= 320 && height <= 400) return '360p';
  if (height > 0) return `${height}p`;
  return fallback || 'auto';
}

function normalizeChapters(srcJson: {
  chapters?: Array<{ title?: unknown; start?: unknown; end?: unknown }>;
  intro?: { start?: unknown; end?: unknown } | null;
  outro?: { start?: unknown; end?: unknown } | null;
}): Array<{ title: string; start: number; end: number }> {
  const rawList: Array<{ title: string; start: number; end: number }> = [];
  if (Array.isArray(srcJson.chapters)) {
    for (const ch of srcJson.chapters) {
      const start = Number(ch?.start);
      const end = Number(ch?.end);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || start < 0) continue;
      rawList.push({
        title: String(ch?.title || 'Skip').trim().slice(0, 40) || 'Skip',
        start: Math.floor(start),
        end: Math.floor(end),
      });
    }
  }
  if (rawList.length === 0) {
    for (const [label, range] of [
      ['Intro', srcJson.intro],
      ['Outro', srcJson.outro],
    ] as const) {
      if (!range) continue;
      const start = Number(range.start);
      const end = Number(range.end);
      if (Number.isFinite(start) && Number.isFinite(end) && end > start && start >= 0) {
        rawList.push({ title: label, start: Math.floor(start), end: Math.floor(end) });
      }
    }
  }
  return rawList.slice(0, 12);
}

app.get('/api/stream/sources', async (req, res) => {
  const rawId = String(req.query.id || '').trim();
  const rawEp = String(req.query.ep || '1').trim();
  const lang = String(req.query.lang || 'sub').toLowerCase() === 'dub' ? 'dub' : 'sub';
  const requestedServer = String(req.query.server || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  const rawQuality = String(req.query.quality || 'auto').trim().toLowerCase();
  const requestedQuality = rawQuality === '1080p' || rawQuality === '720p' || rawQuality === '480p' ? rawQuality : 'auto';
  const liveOnly = String(req.query.mode || '').toLowerCase() === 'live';

  if (!/^\d{1,10}$/.test(rawId) || !/^\d{1,5}$/.test(rawEp)) {
    res.status(400).json({ error: 'Invalid AniList ID or episode number.' });
    return;
  }

  const anilistId = Number(rawId);
  const episode = Math.max(1, Number(rawEp));

  try {
    const info = await fetchAniEmbedInfo(anilistId, episode);
    const slug = typeof info.slug === 'string' && info.slug ? info.slug : null;
    if (!slug) {
      res.status(404).json({ error: typeof info.error === 'string' && info.error ? info.error : `Episode ${episode} was not found on AniEmbed.` });
      return;
    }

    const rawProviders = (lang === 'dub' ? info.dubProviders : info.subProviders) as Array<{ id: string }> | undefined;
    const providerIds = Array.isArray(rawProviders) ? rawProviders.map((p) => String(p.id).toLowerCase()) : [];
    const preferMultiQuality = !requestedServer && (requestedQuality === '720p' || requestedQuality === '480p');
    const candidateOrder = Array.from(
      new Set([
        ...(requestedServer && requestedServer !== 'auto' ? [requestedServer] : []),
        ...(preferMultiQuality ? ['yuki', 'nero'] : ['nero', 'yuki']),
        ...providerIds,
      ])
    ).filter((id) => id && id !== 'loli' && id !== 'sora');

    let lastReason = 'No playable HLS stream was returned by upstream servers.';
    for (const providerId of candidateOrder) {
      try {
        const srcRes = await fetch(
          `https://pp.animex.one/rest/api/sources?id=${encodeURIComponent(slug)}&epNum=${episode}&type=${lang}&providerId=${encodeURIComponent(providerId)}`,
          {
            signal: AbortSignal.timeout(9000),
            headers: {
              Accept: 'application/json',
              Referer: 'https://aniembed.se/',
              Origin: 'https://aniembed.se',
              'User-Agent': 'Mozilla/5.0',
            },
          }
        );
        if (!srcRes.ok) {
          lastReason = `Server ${providerId} returned ${srcRes.status}.`;
          continue;
        }
        const srcJson = (await srcRes.json()) as {
          sources?: Array<{ url?: string; quality?: string; type?: string }>;
          tracks?: Array<{ url?: string; lang?: string; label?: string; kind?: string; default?: boolean }> | null;
          chapters?: Array<{ title?: unknown; start?: unknown; end?: unknown }>;
          intro?: { start?: unknown; end?: unknown } | null;
          outro?: { start?: unknown; end?: unknown } | null;
          headers?: Record<string, unknown>;
          error?: string;
        };
        if (srcJson.error || !Array.isArray(srcJson.sources) || !srcJson.sources[0]?.url) {
          lastReason = srcJson.error || `Server ${providerId} has no stream for ${lang.toUpperCase()}.`;
          continue;
        }

        const safeMasterUrl = assertSafeExternalStreamUrl(srcJson.sources[0].url);
        if (!safeMasterUrl) continue;
        const upstreamHeaders = sanitizeUpstreamHeaders(srcJson.headers);

        const playlistRes = await fetch(safeMasterUrl, {
          signal: AbortSignal.timeout(9000),
          headers: upstreamHeaders,
        });
        if (!playlistRes.ok) {
          lastReason = `Playlist fetch failed on ${providerId} (${playlistRes.status}).`;
          continue;
        }
        let mediaPlaylistUrl = safeMasterUrl;
        let mediaPlaylistText = await playlistRes.text();
        let chosenQuality = srcJson.sources[0].quality || 'auto';
        let availableQualities: string[] = [chosenQuality === 'default' || !chosenQuality ? '1080p' : chosenQuality];

        // If master playlist, pick matching non-split-audio variant (supporting quality selector)
        if (mediaPlaylistText.includes('#EXT-X-STREAM-INF')) {
          if (mediaPlaylistText.includes('#EXT-X-MEDIA:TYPE=AUDIO')) {
            lastReason = `Server ${providerId} uses split audio/video playlists.`;
            continue;
          }
          const lines = mediaPlaylistText.split(/\r?\n/).map((l) => l.trim());
          const variants: Array<{ url: string; bandwidth: number; resolution: string; height: number; label: string }> = [];
          for (let i = 0; i < lines.length; i += 1) {
            if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
            const bwMatch = lines[i].match(/BANDWIDTH=(\d+)/i);
            const resMatch = lines[i].match(/RESOLUTION=(\d+x\d+)/i);
            let uriLine = '';
            for (let j = i + 1; j < lines.length; j += 1) {
              if (lines[j] && !lines[j].startsWith('#')) {
                uriLine = lines[j];
                break;
              }
            }
            if (!uriLine) continue;
            const resolvedVarUrl = assertSafeExternalStreamUrl(uriLine, safeMasterUrl);
            if (resolvedVarUrl) {
              const resolution = resMatch ? resMatch[1] : 'auto';
              const height = parsePlaylistHeight(resolution);
              variants.push({
                url: resolvedVarUrl,
                bandwidth: bwMatch ? Number(bwMatch[1]) : 0,
                resolution,
                height,
                label: qualityLabelFromHeight(height, resolution),
              });
            }
          }
          if (variants.length === 0) continue;
          variants.sort((a, b) => (b.height - a.height) || (b.bandwidth - a.bandwidth));

          const standardVariants = variants.filter((v) => v.height === 0 || v.height <= 1120);
          const pool = standardVariants.length > 0 ? standardVariants : variants;
          availableQualities = Array.from(new Set(pool.map((v) => v.label)));

          let picked = pool[0];
          if (requestedQuality === '720p') {
            picked = pool.find((v) => v.height > 0 && v.height <= 760) || pool[pool.length - 1];
          } else if (requestedQuality === '480p') {
            picked = pool.find((v) => v.height > 0 && v.height <= 520) || pool[pool.length - 1];
          } else if (requestedQuality === '1080p') {
            picked = pool.find((v) => v.height >= 1000 && v.height <= 1120) || pool[0];
          }

          chosenQuality = picked.label || chosenQuality;
          mediaPlaylistUrl = picked.url;
          const varRes = await fetch(mediaPlaylistUrl, {
            signal: AbortSignal.timeout(9000),
            headers: upstreamHeaders,
          });
          if (!varRes.ok) continue;
          mediaPlaylistText = await varRes.text();
        }

        if (mediaPlaylistText.includes('#EXT-X-KEY') && !mediaPlaylistText.includes('METHOD=NONE')) {
          lastReason = `Server ${providerId} segments are encrypted.`;
          continue;
        }
        if (!liveOnly && mediaPlaylistText.includes('#EXT-X-MAP')) {
          lastReason = `Server ${providerId} uses fMP4 init segments.`;
          continue;
        }

        const segLines = mediaPlaylistText.split(/\r?\n/).map((l) => l.trim());
        const exp = Date.now() + 2 * 60 * 60 * 1000;
        const segments: Array<{ token: string; duration: number }> = [];
        let pendingDuration = 0;
        let totalDuration = 0;
        let segmentCount = 0;

        for (const line of segLines) {
          if (!line) continue;
          if (line.startsWith('#EXTINF:')) {
            pendingDuration = Math.max(0, parseFloat(line.slice(8).split(',')[0]) || 0);
            continue;
          }
          if (line.startsWith('#')) continue;
          const segUrl = assertSafeExternalStreamUrl(line, mediaPlaylistUrl);
          if (!segUrl) continue;
          segmentCount += 1;
          totalDuration += pendingDuration;
          if (!liveOnly) {
            const token = sealObject<SealedStreamAsset>({ u: segUrl, h: upstreamHeaders, exp });
            segments.push({ token, duration: pendingDuration });
          }
          pendingDuration = 0;
        }

        if (segmentCount === 0) {
          lastReason = `No playable segments found on ${providerId}.`;
          continue;
        }

        let subtitle: { token: string; url: string; label: string; lang: string; format: 'vtt' | 'srt' } | null = null;
        if (Array.isArray(srcJson.tracks) && srcJson.tracks.length > 0) {
          const engTrack =
            srcJson.tracks.find((t) => t.default && t.url) ||
            srcJson.tracks.find((t) => /eng/i.test(`${t.lang || ''} ${t.label || ''}`) && t.url) ||
            srcJson.tracks.find((t) => Boolean(t.url));
          if (engTrack?.url) {
            const safeSubUrl = assertSafeExternalStreamUrl(engTrack.url);
            if (safeSubUrl) {
              const subToken = sealObject<SealedStreamAsset>({ u: safeSubUrl, h: upstreamHeaders, exp });
              subtitle = {
                token: subToken,
                url: `/api/stream/subtitle?token=${encodeURIComponent(subToken)}`,
                label: String(engTrack.label || 'English').slice(0, 40),
                lang: String(engTrack.lang || 'en').slice(0, 20),
                format: safeSubUrl.toLowerCase().includes('.srt') ? 'srt' : 'vtt',
              };
            }
          }
        }

        const hlsToken = sealObject<SealedStreamAsset>({ u: mediaPlaylistUrl, h: upstreamHeaders, exp });
        const chapters = normalizeChapters(srcJson);

        res.json({
          available: true,
          provider: providerId,
          lang,
          quality: chosenQuality,
          availableQualities,
          durationSeconds: Math.round(totalDuration),
          segmentCount,
          hlsUrl: `/api/stream/playlist.m3u8?token=${encodeURIComponent(hlsToken)}`,
          chapters,
          segments,
          subtitle,
        });
        return;
      } catch {
        // Try next provider
      }
    }

    res.status(404).json({ error: lastReason });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Could not resolve playable stream.' });
  }
});

app.get('/api/stream/playlist.m3u8', async (req, res) => {
  const token = String(req.query.token || '').trim();
  const payload = token ? unsealObject<SealedStreamAsset>(token) : null;
  if (!payload || typeof payload.u !== 'string' || typeof payload.exp !== 'number') {
    res.status(403).json({ error: 'Invalid playlist token.' });
    return;
  }
  if (Date.now() > payload.exp) {
    res.status(410).json({ error: 'Stream session expired. Please reload playback.' });
    return;
  }
  const safeUrl = assertSafeExternalStreamUrl(payload.u);
  if (!safeUrl) {
    res.status(403).json({ error: 'Blocked playlist host.' });
    return;
  }

  try {
    const upstreamHeaders = sanitizeUpstreamHeaders(payload.h);
    const upstream = await fetch(safeUrl, {
      signal: AbortSignal.timeout(12000),
      headers: upstreamHeaders,
    });
    if (!upstream.ok) {
      res.status(502).json({ error: `Upstream playlist returned ${upstream.status}` });
      return;
    }
    const rawText = (await upstream.text()).slice(0, 2 * 1024 * 1024);
    const exp = Date.now() + 2 * 60 * 60 * 1000;

    const rewritten = rawText
      .split(/\r?\n/)
      .map((rawLine) => {
        const line = rawLine.trim();
        if (!line) return line;
        if (line.startsWith('#')) {
          if ((line.startsWith('#EXT-X-MAP:') || line.startsWith('#EXT-X-KEY:')) && /URI="([^"]+)"/i.test(line)) {
            return line.replace(/URI="([^"]+)"/i, (fullMatch, uriVal: string) => {
              const safeTagUri = assertSafeExternalStreamUrl(uriVal, safeUrl);
              if (!safeTagUri) return fullMatch;
              const segTok = sealObject<SealedStreamAsset>({ u: safeTagUri, h: upstreamHeaders, exp });
              return `URI="/api/stream/segment?token=${encodeURIComponent(segTok)}"`;
            });
          }
          return line;
        }
        const safeSegUrl = assertSafeExternalStreamUrl(line, safeUrl);
        if (!safeSegUrl) return line;
        const segTok = sealObject<SealedStreamAsset>({ u: safeSegUrl, h: upstreamHeaders, exp });
        return `/api/stream/segment?token=${encodeURIComponent(segTok)}`;
      })
      .join('\n');

    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
    res.setHeader('Cache-Control', 'private, max-age=120');
    res.send(rewritten);
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Playlist fetch timed out.' });
  }
});

app.get('/api/stream/segment', async (req, res) => {
  const token = String(req.query.token || '').trim();
  const payload = token ? unsealObject<SealedStreamAsset>(token) : null;
  if (!payload || typeof payload.u !== 'string' || typeof payload.exp !== 'number') {
    res.status(403).json({ error: 'Invalid stream segment token.' });
    return;
  }
  if (Date.now() > payload.exp) {
    res.status(410).json({ error: 'Download session expired. Please start download again.' });
    return;
  }
  const safeUrl = assertSafeExternalStreamUrl(payload.u);
  if (!safeUrl) {
    res.status(403).json({ error: 'Blocked segment host.' });
    return;
  }

  try {
    const upstream = await fetch(safeUrl, {
      signal: AbortSignal.timeout(22000),
      headers: sanitizeUpstreamHeaders(payload.h),
    });
    if (!upstream.ok) {
      res.status(502).json({ error: `Upstream segment returned ${upstream.status}` });
      return;
    }
    const contentLen = Number(upstream.headers.get('content-length') || 0);
    if (contentLen > 25 * 1024 * 1024) {
      res.status(413).json({ error: 'Segment exceeded safety limit.' });
      return;
    }
    const buf = Buffer.from(await upstream.arrayBuffer());
    if (buf.length > 25 * 1024 * 1024) {
      res.status(413).json({ error: 'Segment exceeded safety limit.' });
      return;
    }
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(buf);
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Segment fetch timed out.' });
  }
});

app.get('/api/stream/subtitle', async (req, res) => {
  const token = String(req.query.token || '').trim();
  const payload = token ? unsealObject<SealedStreamAsset>(token) : null;
  if (!payload || typeof payload.u !== 'string' || typeof payload.exp !== 'number' || Date.now() > payload.exp) {
    res.status(403).json({ error: 'Invalid or expired subtitle token.' });
    return;
  }
  const safeUrl = assertSafeExternalStreamUrl(payload.u);
  if (!safeUrl) {
    res.status(403).json({ error: 'Blocked subtitle host.' });
    return;
  }

  try {
    const upstream = await fetch(safeUrl, {
      signal: AbortSignal.timeout(10000),
      headers: sanitizeUpstreamHeaders(payload.h),
    });
    if (!upstream.ok) {
      res.status(502).json({ error: `Subtitle fetch failed (${upstream.status})` });
      return;
    }
    const text = (await upstream.text()).slice(0, 2 * 1024 * 1024);
    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
    res.send(convertSrtToVtt(text));
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Subtitle fetch failed.' });
  }
});

const episodeGuideCache = createTtlCache<Record<string, unknown>>(200);
const aflDirectoryCache = createTtlCache<Array<{ slug: string; title: string; norm: string }>>(4);

function decodeBasicHtmlEntities(raw: string): string {
  return raw
    .replace(/&#039;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_m, n) => {
      const code = Number(n);
      return Number.isFinite(code) && code > 0 ? String.fromCharCode(code) : '';
    })
    .trim();
}

function normalizeTitleForMatch(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

async function getAflDirectory(): Promise<Array<{ slug: string; title: string; norm: string }>> {
  const cached = aflDirectoryCache.get('all');
  if (cached) return cached;
  const res = await fetch('https://www.animefillerlist.com/shows', {
    signal: AbortSignal.timeout(5000),
    headers: { 'User-Agent': 'Mozilla/5.0' },
  });
  if (!res.ok) return [];
  const html = await res.text();
  const list: Array<{ slug: string; title: string; norm: string }> = [];
  for (const m of html.matchAll(/<a href="\/shows\/([^"/?#]+)"[^>]*>([^<]+)<\/a>/gi)) {
    const slug = (m[1] || '').trim();
    const title = decodeBasicHtmlEntities(m[2] || '');
    if (!slug || !title || !/^[a-z0-9%._-]+$/i.test(slug)) continue;
    list.push({ slug, title, norm: normalizeTitleForMatch(title) });
  }
  if (list.length > 0) aflDirectoryCache.set('all', list, 6 * 60 * 60 * 1000);
  return list;
}

function findMatchingAflSlug(
  dir: Array<{ slug: string; title: string; norm: string }>,
  candidates: string[]
): string | null {
  const cleanCandidates = candidates
    .map((c) => c.trim())
    .filter(Boolean);
  if (cleanCandidates.length === 0) return null;

  for (const cand of cleanCandidates) {
    const slugGuess = cand.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    const exactNorm = normalizeTitleForMatch(cand);
    const exactHit = dir.find(
      (item) =>
        item.slug.toLowerCase() === slugGuess ||
        item.norm === exactNorm ||
        item.title.toLowerCase().split(/[()]/).some((part) => normalizeTitleForMatch(part) === exactNorm)
    );
    if (exactHit) return exactHit.slug;
  }
  return null;
}

app.get('/api/episodes/meta', async (req, res) => {
  const rawId = String(req.query.id || '').trim();
  if (!/^\d{1,10}$/.test(rawId)) {
    res.status(400).json({ error: 'Invalid AniList ID.' });
    return;
  }
  const anilistId = Number(rawId);
  const titleHint = String(req.query.title || '').trim().slice(0, 140);
  const romajiHint = String(req.query.romaji || '').trim().slice(0, 140);
  const cacheKey = `${anilistId}:${titleHint.toLowerCase()}`;
  const cached = episodeGuideCache.get(cacheKey);
  if (cached) {
    res.json(cached);
    return;
  }

  const episodes: Record<
    number,
    { episode: number; title: string; airDate?: string; fillerType?: 'canon' | 'mixed' | 'filler' | 'anime_canon' }
  > = {};
  let fillerCount = 0;
  let mixedCount = 0;
  let hasFillerData = false;

  const aniZipPromise = fetch(`https://api.ani.zip/mappings?anilist_id=${anilistId}`, {
    signal: AbortSignal.timeout(5000),
    headers: { Accept: 'application/json' },
  })
    .then(async (r) => {
      if (!r.ok) return;
      const data = (await r.json()) as {
        episodes?: Record<
          string,
          { episode?: string; episodeNumber?: number; absoluteEpisodeNumber?: number; title?: { en?: string; 'x-jat'?: string }; airDate?: string; airdate?: string }
        >;
      };
      if (!data?.episodes) return;
      for (const [k, epObj] of Object.entries(data.episodes)) {
        if (!/^\d+$/.test(k)) continue;
        const epNum = Number(k);
        if (!Number.isInteger(epNum) || epNum <= 0) continue;
        const epTitle = String(epObj?.title?.en || epObj?.title?.['x-jat'] || '').trim();
        const airDate = String(epObj?.airDate || epObj?.airdate || '').trim();
        episodes[epNum] = {
          episode: epNum,
          title: epTitle,
          ...(airDate ? { airDate } : {}),
        };
      }
    })
    .catch(() => {});

  const aflPromise = (async () => {
    try {
      if (!titleHint && !romajiHint) return;
      const dir = await getAflDirectory();
      const slug = findMatchingAflSlug(dir, [titleHint, romajiHint]);
      if (!slug) return;
      const aflRes = await fetch(`https://www.animefillerlist.com/shows/${slug}`, {
        signal: AbortSignal.timeout(5000),
        headers: { 'User-Agent': 'Mozilla/5.0' },
      });
      if (!aflRes.ok) return;
      const html = await aflRes.text();
      const rowRegex =
        /<tr[^>]*>\s*<td class="Number">(\d+)<\/td>\s*<td class="Title">(?:<a[^>]*>)?([^<]+)(?:<\/a>)?<\/td>\s*<td class="Type"><span[^>]*>([^<]+)<\/span><\/td>/gi;
      for (const m of html.matchAll(rowRegex)) {
        const epNum = Number(m[1]);
        if (!Number.isInteger(epNum) || epNum <= 0) continue;
        const aflTitle = decodeBasicHtmlEntities(m[2] || '');
        const rawType = (m[3] || '').trim().toLowerCase();
        let fillerType: 'canon' | 'mixed' | 'filler' | 'anime_canon' = 'canon';
        if (rawType.includes('mixed')) {
          fillerType = 'mixed';
          mixedCount += 1;
        } else if (rawType.includes('anime canon')) {
          fillerType = 'anime_canon';
        } else if (rawType.includes('filler')) {
          fillerType = 'filler';
          fillerCount += 1;
        }
        hasFillerData = true;
        const existing = episodes[epNum];
        episodes[epNum] = {
          episode: epNum,
          title: existing?.title || aflTitle,
          ...(existing?.airDate ? { airDate: existing.airDate } : {}),
          fillerType,
        };
      }
    } catch {
      // Optional filler overlay
    }
  })();

  await Promise.all([aniZipPromise, aflPromise]);

  const payload = {
    anilistId,
    hasFillerData,
    fillerCount,
    mixedCount,
    episodes,
  };
  episodeGuideCache.set(cacheKey, payload, 30 * 60 * 1000);
  res.json(payload);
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
      headers: { Accept: 'application/json', 'User-Agent': 'MHC-Tracker/1.0' },
    });
    if (!response.ok) {
      res.status(502).json({ error: `AniEmbed responded with ${response.status}`, results: [] });
      return;
    }
    const data = parseSvelteKitNodeData((await response.json()) as DevaluePayload, 1);
    const recent = data?.recent as { page?: number; hasNextPage?: boolean; results?: Array<Record<string, unknown>> } | undefined;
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

    const releasePayload = { page: recent?.page ?? page, hasNextPage: Boolean(recent?.hasNextPage), results };
    aniembedReleasesCache.set(cacheKey, releasePayload, 90 * 1000);
    res.json(releasePayload);
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Unable to reach AniEmbed releases.', results: [] });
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
      const malRes = await fetch(`https://myanimelist.net/animelist/${encodeURIComponent(username)}/load.json?status=7&offset=${offset}`, {
        signal: AbortSignal.timeout(8000),
        headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; Kiroku/1.0)' },
      });
      if (malRes.status === 400 || malRes.status === 403 || malRes.status === 404) {
        res.status(malRes.status).json({
          error: malRes.status === 404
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

    const anilistMap = await resolveMalIdsViaAniList(rawItems.map((item) => Number(item.anime_id)));
    const entries = rawItems
      .map((item) => {
        const malId = Number(item.anime_id);
        const al = anilistMap.get(malId);
        return al
          ? mapResolvedEntry({
              al,
              malId,
              watchStatus: MAL_CODE_TO_STATUS[item.status ?? 6] || 'plan_to_watch',
              currentEpisode: Number(item.num_watched_episodes || 0),
              totalEpisodesFallback: item.anime_num_episodes,
              rating: Number(item.score || 0),
              notes: item.editable_notes || item.notes,
              fallbackTitle: item.anime_title_eng || item.anime_title,
            })
          : null;
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    res.json({ username, totalMalCount: rawItems.length, matchedCount: entries.length, entries });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to fetch MyAnimeList profile.' });
  }
});

app.post('/api/mal/resolve', async (req, res) => {
  const items = req.body?.items;
  if (!Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'No MyAnimeList entries provided.' });
    return;
  }
  const trimmed = items.slice(0, 1500) as Array<{ malId: number; watchStatus: string; currentEpisode: number; rating: number; notes?: string; title?: string }>;
  try {
    const anilistMap = await resolveMalIdsViaAniList(trimmed.map((x) => Number(x.malId)));
    const entries = trimmed
      .map((item) => {
        const malId = Number(item.malId);
        const al = anilistMap.get(malId);
        return al
          ? mapResolvedEntry({
              al,
              malId,
              watchStatus: item.watchStatus || 'plan_to_watch',
              currentEpisode: item.currentEpisode,
              rating: item.rating,
              notes: item.notes,
              fallbackTitle: item.title,
            })
          : null;
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    res.json({ totalMalCount: trimmed.length, matchedCount: entries.length, entries });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to map MyAnimeList export.' });
  }
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production' || process.env.RENDER === 'true';
  const httpServer = http.createServer(app);

  if (!isProd) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true, ws: { server: httpServer } },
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
      if (fs.existsSync(indexHtml)) res.sendFile(indexHtml);
      else res.status(404).send('Build not found. Run npm run build first.');
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Kiroku server listening on http://0.0.0.0:${PORT} (${isProd ? 'production' : 'development'})`);
  });
  const shutdown = () => {
    httpServer.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

void startServer();
