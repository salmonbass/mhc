import compression from 'compression';
import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { Readable, Transform } from 'stream';
import type { ReadableStream as NodeWebReadableStream } from 'stream/web';
import { fileURLToPath } from 'url';
import zlib from 'zlib';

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

interface MalMangaLoadItem {
  status?: number;
  score?: number;
  num_read_chapters?: number;
  manga_title?: string;
  manga_title_eng?: string;
  manga_num_chapters?: number;
  manga_id?: number;
  manga_image_path?: string;
  notes?: string;
  editable_notes?: string;
}

interface MalApiMangaListNode {
  node: {
    id: number;
    title: string;
    num_chapters?: number;
    media_type?: string;
    main_picture?: { medium?: string; large?: string };
  };
  list_status: {
    status?: string;
    score?: number;
    num_chapters_read?: number;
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
  duration?: number | null;
  season?: string | null;
  seasonYear?: number | null;
  averageScore?: number | null;
  genres: string[];
  nextAiringEpisode: { episode: number; airingAt: number } | null;
}

interface AniListResolvedManga {
  id: number;
  idMal: number | null;
  isAdult?: boolean;
  title: { romaji: string; english: string | null; native: string | null };
  coverImage: { extraLarge: string | null; large: string | null; medium: string | null };
  bannerImage: string | null;
  format: string | null;
  status: string | null;
  chapters: number | null;
  countryOfOrigin?: string | null;
  genres: string[];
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
      // Refresh LRU position on cache hit
      store.delete(key);
      store.set(key, hit);
      return hit.value;
    },
    set(key: string, value: T, ttlMs: number): void {
      if (store.has(key)) store.delete(key);
      else if (store.size >= maxSize) {
        const oldest = store.keys().next().value;
        if (oldest !== undefined) store.delete(oldest);
      }
      store.set(key, { value, expiresAt: Date.now() + ttlMs });
    },
  };
}

const serverInFlight = new Map<string, Promise<unknown>>();
async function dedupeInFlight<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = serverInFlight.get(key);
  if (existing) return existing as Promise<T>;
  const promise = fn();
  serverInFlight.set(key, promise);
  try {
    return await promise;
  } finally {
    if (serverInFlight.get(key) === promise) {
      serverInFlight.delete(key);
    }
  }
}

const malAniListCache = createTtlCache<AniListResolvedMedia>(1500);
const malMangaAniListCache = createTtlCache<AniListResolvedManga>(1500);
const malSuggestionsCache = createTtlCache<{ items: unknown[] }>(100);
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

async function resolveViaAniListBatch<T extends { idMal: number | null }>(
  malIds: number[],
  mediaType: 'ANIME' | 'MANGA',
  selectionFields: string,
  cache: ReturnType<typeof createTtlCache<T>>,
  errorLabel: string
): Promise<Map<number, T>> {
  const map = new Map<number, T>();
  const missing: number[] = [];
  for (const malId of new Set(malIds.filter((id) => Number.isInteger(id) && id > 0))) {
    const cached = cache.get(String(malId));
    if (cached) map.set(malId, cached);
    else missing.push(malId);
  }
  if (missing.length === 0) return map;

  const query = `query($ids:[Int]){Page(page:1,perPage:50){media(idMal_in:$ids,type:${mediaType}){${selectionFields}}}}`;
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
    if (!res.ok) throw new Error(`${errorLabel} (${res.status})`);
    const json = (await res.json()) as { data?: { Page?: { media?: T[] } } };
    for (const m of json?.data?.Page?.media || []) {
      if (typeof m.idMal === 'number') {
        map.set(m.idMal, m);
        cache.set(String(m.idMal), m, 30 * 60 * 1000);
      }
    }
    if (i + 50 < missing.length) await new Promise((r) => setTimeout(r, 250));
  }
  return map;
}

const MAL_CODE_TO_STATUS: Record<number, string> = { 1: 'watching', 2: 'completed', 3: 'on_hold', 4: 'dropped', 6: 'plan_to_watch' };
const MAL_MANGA_CODE_TO_STATUS: Record<number, string> = { 1: 'reading', 2: 'completed', 3: 'on_hold', 4: 'dropped', 6: 'plan_to_read' };

const mapMalStringStatus = (s: string | undefined) =>
  s === 'watching' || s === 'completed' || s === 'on_hold' || s === 'dropped' || s === 'plan_to_watch' ? s : 'plan_to_watch';

const mapMalMangaStringStatus = (s: string | undefined) =>
  s === 'reading' || s === 'completed' || s === 'on_hold' || s === 'dropped' || s === 'plan_to_read' ? s : 'plan_to_read';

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

const resolveMalIdsViaAniList = (malIds: number[]) =>
  resolveViaAniListBatch(
    malIds,
    'ANIME',
    'id idMal isAdult title{romaji english native}coverImage{extraLarge large medium}bannerImage format status episodes duration season seasonYear averageScore genres nextAiringEpisode{episode airingAt}',
    malAniListCache,
    'AniList batch mapping failed'
  );

function resolveMalMangaFormatLabel(al: AniListResolvedManga | undefined, fallbackMediaType?: string): string {
  if (al?.countryOfOrigin === 'KR') return 'MANHWA';
  if (al?.countryOfOrigin === 'CN') return 'MANHUA';
  if (al?.format === 'ONE_SHOT') return 'ONE-SHOT';
  if (al?.format === 'NOVEL') return 'LIGHT NOVEL';
  return fallbackMediaType ? fallbackMediaType.toUpperCase() : 'MANGA';
}

function mapResolvedMangaEntry(opts: {
  al?: AniListResolvedManga;
  malId: number;
  readStatus: string;
  currentChapter: number;
  totalChaptersFallback?: number;
  rating: number;
  notes?: string;
  fallbackTitle?: string;
  fallbackFormat?: string;
  fallbackCover?: string;
}) {
  const { al } = opts;
  const totalChapters = Math.max(0, Math.min(10000, Number(al?.chapters ?? opts.totalChaptersFallback ?? 0)));
  const rawChapter = Math.max(0, Math.min(10000, Number(opts.currentChapter || 0)));
  const anilistId = al?.id || 0;
  return {
    mangaKey: anilistId > 0 ? `al_${anilistId}` : `mal_${opts.malId}`,
    anilistId,
    malId: opts.malId,
    sourceId: 'weebcentral',
    sourceMangaId: '',
    sourceUrl: '',
    title: al?.title.english || al?.title.romaji || opts.fallbackTitle || `Manga #${opts.malId}`,
    titleRomaji: al?.title.romaji || opts.fallbackTitle || '',
    coverImage: al?.coverImage.extraLarge || al?.coverImage.large || al?.coverImage.medium || opts.fallbackCover || '',
    bannerImage: al?.bannerImage || '',
    format: resolveMalMangaFormatLabel(al, opts.fallbackFormat),
    releaseStatus: al?.status || 'FINISHED',
    readStatus: opts.readStatus,
    currentChapter: opts.readStatus === 'completed' && totalChapters > 0 ? totalChapters : rawChapter,
    totalChapters,
    rating: Math.max(0, Math.min(10, Math.floor(Number(opts.rating || 0)))),
    notes: String(opts.notes || '').slice(0, 1000),
    genres: (al?.genres || []).slice(0, 10),
  };
}

const resolveMalMangaIdsViaAniList = (malIds: number[]) =>
  resolveViaAniListBatch(
    malIds,
    'MANGA',
    'id idMal isAdult title{romaji english native}coverImage{extraLarge large medium}bannerImage format status chapters countryOfOrigin genres',
    malMangaAniListCache,
    'AniList manga batch mapping failed'
  );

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
  return `<!doctype html><html><body style="background:#0b0d12;color:#f4f5f7;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;"><div style="text-align:center;padding:24px;max-width:460px;"><p id="msg" style="margin:0 0 16px;font-size:14px;line-height:1.5;">${safeMsg}</p>${tokenBox}<div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;"><button type="button" onclick="window.close()" style="padding:8px 16px;background:#263547;color:#f4f5f7;border:1px solid #4982B8;cursor:pointer;font-weight:bold;font-size:12px;">Close Window</button><a href="/" style="padding:8px 16px;background:#F6A623;color:#2F1D00;border:1px solid #B5720C;text-decoration:none;font-weight:bold;font-size:12px;">Return to MHC</a></div></div><script>(function(){var p=${safeJson},m=${JSON.stringify(flowMode)};try{if(p.type==='MAL_OAUTH_SUCCESS'&&p.sessionToken)localStorage.setItem('mhc_mal_session_v1',String(p.sessionToken))}catch(e){}try{localStorage.setItem('mhc_mal_oauth_result_v1',JSON.stringify({payload:p,ts:Date.now()}))}catch(e){}try{if(typeof BroadcastChannel!=='undefined'){var c=new BroadcastChannel('mhc_mal_oauth');c.postMessage(p);c.close()}}catch(e){}var s=false;try{if(window.opener&&!window.opener.closed){window.opener.postMessage(p,window.location.origin);s=true}}catch(e){}if(m==='redirect'&&!s){setTimeout(function(){window.location.replace(${JSON.stringify(redirectTarget)})},${isOk ? '250' : '1200'})}else if(${isOk ? 'true' : 'false'}&&s){setTimeout(function(){window.close()},650)}})()</script></body></html>`;
}

const app = express();
app.set('trust proxy', 1);
app.use(
  compression({
    threshold: 1024,
    filter: (req, res) => {
      if (req.headers['x-no-compression']) return false;
      const ct = String(res.getHeader('Content-Type') || '').toLowerCase();
      if (
        ct.startsWith('video/') ||
        ct.startsWith('audio/') ||
        (ct.startsWith('image/') && !ct.includes('svg')) ||
        ct.includes('application/octet-stream')
      ) {
        return false;
      }
      if (ct.includes('mpegurl') || ct.includes('text/vtt')) return true;
      return compression.filter(req, res);
    },
  })
);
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

async function fetchMalUserListPages<T>(
  req: express.Request,
  res: express.Response,
  initialUrl: string,
  apiLabel: string
): Promise<{ rawItems: T[]; tokenState?: { session: MalTokenSession; refreshedToken?: string } } | null> {
  const rawItems: T[] = [];
  let nextUrl: string | null = initialUrl;
  let tokenState: { session: MalTokenSession; refreshedToken?: string } | undefined;

  for (let page = 0; page < 6 && nextUrl; page += 1) {
    const fetched = await malApiFetch(req, res, nextUrl, {}, tokenState);
    if (!fetched) return null;
    tokenState = fetched.state;
    if (!fetched.response.ok) {
      const errBody = await fetched.response.text().catch(() => '');
      res.status(502).json({
        error: `${apiLabel} responded with ${fetched.response.status}${errBody ? `: ${errBody.slice(0, 120)}` : '.'}`,
      });
      return null;
    }
    const json = (await fetched.response.json()) as { data?: T[]; paging?: { next?: string } };
    if (Array.isArray(json.data)) rawItems.push(...json.data);
    nextUrl = json.paging?.next || null;
  }
  return { rawItems, tokenState };
}

app.get('/api/mal/me/list', async (req, res) => {
  try {
    const paged = await fetchMalUserListPages<MalApiListNode>(
      req,
      res,
      'https://api.myanimelist.net/v2/users/@me/animelist?fields=list_status{status,score,num_episodes_watched,updated_at,comments},num_episodes,media_type,status,genres&limit=500&nsfw=true',
      'MyAnimeList API'
    );
    if (!paged) return;

    const anilistMap = await resolveMalIdsViaAniList(paged.rawItems.map((item) => item.node.id));
    const entries = paged.rawItems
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
      username: paged.tokenState?.session.username || '',
      totalMalCount: paged.rawItems.length,
      matchedCount: entries.length,
      refreshedToken: paged.tokenState?.refreshedToken,
      entries,
    });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to fetch authenticated MAL list.' });
  }
});

app.get('/api/mal/me/suggestions', async (req, res) => {
  try {
    const fresh = req.query.fresh === '1';
    const session = extractMalSession(req);
    if (!session) {
      res.status(401).json({ error: 'Not authenticated with MyAnimeList.' });
      return;
    }

    const cacheKey = session.username ? `u:${session.username.toLowerCase()}` : '';
    if (!fresh && cacheKey) {
      const cached = malSuggestionsCache.get(cacheKey);
      if (cached) {
        res.json({ username: session.username, items: cached.items });
        return;
      }
    }

    const fetched = await malApiFetch(
      req,
      res,
      'https://api.myanimelist.net/v2/anime/suggestions?limit=50&fields=id,title,mean,num_episodes,media_type,genres,status&nsfw=false'
    );
    if (!fetched) return;

    if (fetched.response.status === 404) {
      res.json({
        username: fetched.state.session.username || '',
        items: [],
        refreshedToken: fetched.state.refreshedToken,
      });
      return;
    }

    if (!fetched.response.ok) {
      const errBody = await fetched.response.text().catch(() => '');
      res.status(502).json({
        error: `MyAnimeList suggestions responded with ${fetched.response.status}${errBody ? `: ${errBody.slice(0, 120)}` : '.'}`,
      });
      return;
    }

    const json = (await fetched.response.json()) as {
      data?: Array<{
        node?: {
          id?: number;
          title?: string;
          mean?: number;
          num_episodes?: number;
          media_type?: string;
        };
      }>;
    };

    const rawNodes = (Array.isArray(json.data) ? json.data : [])
      .map((entry) => entry.node)
      .filter((node): node is NonNullable<typeof node> & { id: number } => Boolean(node && Number.isInteger(node.id) && Number(node.id) > 0));

    const anilistMap = await resolveMalIdsViaAniList(rawNodes.map((n) => n.id));
    const seenIds = new Set<number>();
    const items = rawNodes
      .map((node) => {
        const al = anilistMap.get(node.id);
        if (!al || al.isAdult || seenIds.has(al.id)) return null;
        seenIds.add(al.id);
        return {
          id: al.id,
          idMal: al.idMal ?? node.id,
          title: al.title,
          coverImage: {
            extraLarge: al.coverImage.extraLarge,
            large: al.coverImage.large,
            medium: al.coverImage.medium,
            color: null,
          },
          bannerImage: al.bannerImage,
          format: al.format || node.media_type?.toUpperCase() || 'TV',
          status: al.status || 'FINISHED',
          episodes: al.episodes ?? node.num_episodes ?? null,
          duration: al.duration ?? null,
          season: al.season ?? null,
          seasonYear: al.seasonYear ?? null,
          averageScore: al.averageScore ?? (typeof node.mean === 'number' ? Math.round(node.mean * 10) : null),
          genres: al.genres || [],
          description: null,
          nextAiringEpisode: al.nextAiringEpisode ? { ...al.nextAiringEpisode, timeUntilAiring: 0 } : null,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const activeUser = fetched.state.session.username || session.username || '';
    if (activeUser) {
      malSuggestionsCache.set(`u:${activeUser.toLowerCase()}`, { items }, 5 * 60 * 1000);
    }

    res.json({
      username: activeUser,
      items,
      refreshedToken: fetched.state.refreshedToken,
    });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to fetch MAL suggestions.' });
  }
});

async function handleMalStatusPut(req: express.Request, res: express.Response, kind: 'anime' | 'manga') {
  if (!verifySameOriginMutation(req)) return void res.status(403).json({ error: 'Forbidden origin.' });
  const malId = Number(req.body?.malId);
  if (!Number.isInteger(malId) || malId <= 0) {
    return void res.status(400).json({ error: 'Valid positive integer malId is required.' });
  }

  const form = new URLSearchParams(
    kind === 'anime'
      ? {
          status: mapMalStringStatus(String(req.body?.watchStatus || 'watching')),
          num_watched_episodes: String(Math.max(0, Math.min(5000, Math.floor(Number(req.body?.currentEpisode || 0))))),
          score: String(Math.max(0, Math.min(10, Math.floor(Number(req.body?.rating || 0))))),
        }
      : {
          status: mapMalMangaStringStatus(String(req.body?.readStatus || 'reading')),
          num_chapters_read: String(Math.max(0, Math.min(10000, Math.floor(Number(req.body?.currentChapter || 0))))),
          score: String(Math.max(0, Math.min(10, Math.floor(Number(req.body?.rating || 0))))),
        }
  );
  if (typeof req.body?.notes === 'string') form.set('comments', req.body.notes.slice(0, 1000));

  const label = kind === 'manga' ? 'MyAnimeList manga update' : 'MyAnimeList update';
  try {
    const fetched = await malApiFetch(req, res, `https://api.myanimelist.net/v2/${kind}/${malId}/my_list_status`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
    });
    if (!fetched) return;
    if (!fetched.response.ok) {
      const errBody = await fetched.response.text();
      return void res.status(502).json({ error: `${label} failed (${fetched.response.status}): ${errBody.slice(0, 140)}` });
    }
    res.json({ ok: true, malId, refreshedToken: fetched.state.refreshedToken, listStatus: await fetched.response.json() });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : `Failed to push ${kind} update to MyAnimeList.` });
  }
}

async function handleMalStatusDelete(req: express.Request, res: express.Response, kind: 'anime' | 'manga') {
  if (!verifySameOriginMutation(req)) return void res.status(403).json({ error: 'Forbidden origin.' });
  const malId = Number(req.params.malId);
  if (!Number.isInteger(malId) || malId <= 0) return void res.status(400).json({ error: 'Invalid malId.' });
  try {
    const fetched = await malApiFetch(req, res, `https://api.myanimelist.net/v2/${kind}/${malId}/my_list_status`, { method: 'DELETE' });
    if (!fetched) return;
    if (!fetched.response.ok && fetched.response.status !== 404) {
      return void res.status(502).json({ error: `MyAnimeList${kind === 'manga' ? ' manga' : ''} delete failed (${fetched.response.status}).` });
    }
    res.json({ ok: true, malId, refreshedToken: fetched.state.refreshedToken });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : `Failed to delete ${kind} from MyAnimeList.` });
  }
}

app.put('/api/mal/status', (req, res) => handleMalStatusPut(req, res, 'anime'));
app.delete('/api/mal/status/:malId', (req, res) => handleMalStatusDelete(req, res, 'anime'));

app.get('/api/mal/me/mangalist', async (req, res) => {
  try {
    const paged = await fetchMalUserListPages<MalApiMangaListNode>(
      req,
      res,
      'https://api.myanimelist.net/v2/users/@me/mangalist?fields=list_status{status,score,num_chapters_read,updated_at,comments},num_chapters,media_type,status,main_picture&limit=500&nsfw=true',
      'MyAnimeList Manga API'
    );
    if (!paged) return;

    const anilistMap = await resolveMalMangaIdsViaAniList(paged.rawItems.map((item) => item.node.id));
    const entries = paged.rawItems
      .map((item) => {
        const al = anilistMap.get(item.node.id);
        if (al?.isAdult) return null;
        return {
          ...mapResolvedMangaEntry({
            al,
            malId: item.node.id,
            readStatus: mapMalMangaStringStatus(item.list_status?.status),
            currentChapter: Number(item.list_status?.num_chapters_read ?? 0),
            totalChaptersFallback: item.node.num_chapters,
            rating: Number(item.list_status?.score || 0),
            notes: item.list_status?.comments,
            fallbackTitle: item.node.title,
            fallbackFormat: item.node.media_type?.toUpperCase(),
            fallbackCover: item.node.main_picture?.large || item.node.main_picture?.medium || '',
          }),
          malUpdatedAtMs: item.list_status?.updated_at ? Date.parse(item.list_status.updated_at) || Date.now() : Date.now(),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    res.json({
      username: paged.tokenState?.session.username || '',
      totalMalCount: paged.rawItems.length,
      matchedCount: entries.length,
      refreshedToken: paged.tokenState?.refreshedToken,
      entries,
    });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to fetch authenticated MAL manga list.' });
  }
});

app.put('/api/mal/manga/status', (req, res) => handleMalStatusPut(req, res, 'manga'));
app.delete('/api/mal/manga/status/:malId', (req, res) => handleMalStatusDelete(req, res, 'manga'));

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

function verifySealedAsset(
  rawToken: unknown,
  res: express.Response,
  msgs: { invalid: string; expired: string; blocked: string; combinedExpired?: boolean }
): { safeUrl: string; headers: Record<string, string> } | null {
  const token = String(rawToken || '').trim();
  const payload = token ? unsealObject<SealedStreamAsset>(token) : null;
  if (!payload || typeof payload.u !== 'string' || typeof payload.exp !== 'number') {
    res.status(403).json({ error: msgs.invalid });
    return null;
  }
  if (Date.now() > payload.exp) {
    res.status(msgs.combinedExpired ? 403 : 410).json({ error: msgs.expired });
    return null;
  }
  const safeUrl = assertSafeExternalStreamUrl(payload.u);
  if (!safeUrl) {
    res.status(403).json({ error: msgs.blocked });
    return null;
  }
  return { safeUrl, headers: sanitizeUpstreamHeaders(payload.h) };
}

async function fetchSizedBuffer(
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
  maxBytes: number,
  limitMsg: string
): Promise<{ status: number; error?: string; buf?: Buffer; contentType?: string }> {
  const upstream = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers });
  if (!upstream.ok) return { status: 502, error: `Upstream returned ${upstream.status}` };
  const contentLen = Number(upstream.headers.get('content-length') || 0);
  if (contentLen > maxBytes) return { status: 413, error: limitMsg };
  const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
  const buf = Buffer.from(await upstream.arrayBuffer());
  if (buf.length > maxBytes) return { status: 413, error: limitMsg };
  return { status: 200, buf, contentType };
}

app.get('/api/stream/playlist.m3u8', async (req, res) => {
  const asset = verifySealedAsset(req.query.token, res, {
    invalid: 'Invalid playlist token.',
    expired: 'Stream session expired. Please reload playback.',
    blocked: 'Blocked playlist host.',
  });
  if (!asset) return;

  try {
    const upstream = await fetch(asset.safeUrl, { signal: AbortSignal.timeout(12000), headers: asset.headers });
    if (!upstream.ok) return void res.status(502).json({ error: `Upstream playlist returned ${upstream.status}` });
    const rawText = (await upstream.text()).slice(0, 2 * 1024 * 1024);
    const exp = Date.now() + 2 * 60 * 60 * 1000;
    const sealSeg = (u: string) =>
      `/api/stream/segment?token=${encodeURIComponent(sealObject<SealedStreamAsset>({ u, h: asset.headers, exp }))}`;

    const rewritten = rawText
      .split(/\r?\n/)
      .map((rawLine) => {
        const line = rawLine.trim();
        if (!line) return line;
        if (line.startsWith('#')) {
          if ((line.startsWith('#EXT-X-MAP:') || line.startsWith('#EXT-X-KEY:')) && /URI="([^"]+)"/i.test(line)) {
            return line.replace(/URI="([^"]+)"/i, (m, uriVal: string) => {
              const safeTagUri = assertSafeExternalStreamUrl(uriVal, asset.safeUrl);
              return safeTagUri ? `URI="${sealSeg(safeTagUri)}"` : m;
            });
          }
          return line;
        }
        const safeSegUrl = assertSafeExternalStreamUrl(line, asset.safeUrl);
        return safeSegUrl ? sealSeg(safeSegUrl) : line;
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
  const asset = verifySealedAsset(req.query.token, res, {
    invalid: 'Invalid stream segment token.',
    expired: 'Download session expired. Please start download again.',
    blocked: 'Blocked segment host.',
  });
  if (!asset) return;
  try {
    const result = await fetchSizedBuffer(asset.safeUrl, asset.headers, 22000, 25 * 1024 * 1024, 'Segment exceeded safety limit.');
    if (result.status !== 200 || !result.buf) return void res.status(result.status).json({ error: result.error || 'Upstream segment failed.' });
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(result.buf);
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Segment fetch timed out.' });
  }
});

app.get('/api/stream/subtitle', async (req, res) => {
  const asset = verifySealedAsset(req.query.token, res, {
    invalid: 'Invalid or expired subtitle token.',
    expired: 'Invalid or expired subtitle token.',
    blocked: 'Blocked subtitle host.',
    combinedExpired: true,
  });
  if (!asset) return;
  try {
    const upstream = await fetch(asset.safeUrl, { signal: AbortSignal.timeout(10000), headers: asset.headers });
    if (!upstream.ok) return void res.status(502).json({ error: `Subtitle fetch failed (${upstream.status})` });
    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
    res.send(convertSrtToVtt((await upstream.text()).slice(0, 2 * 1024 * 1024)));
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Subtitle fetch failed.' });
  }
});

const episodeGuideCache = createTtlCache<Record<string, unknown>>(200);

app.get('/api/episodes/meta', async (req, res) => {
  const rawId = String(req.query.id || '').trim();
  if (!/^\d{1,10}$/.test(rawId)) {
    res.status(400).json({ error: 'Invalid AniList ID.' });
    return;
  }
  const anilistId = Number(rawId);
  const cacheKey = String(anilistId);
  const cached = episodeGuideCache.get(cacheKey);
  if (cached) {
    res.setHeader('Cache-Control', 'public, max-age=1800');
    res.json(cached);
    return;
  }

  const episodes: Record<number, { episode: number; title: string; airDate?: string }> = {};

  try {
    const r = await fetch(`https://api.ani.zip/mappings?anilist_id=${anilistId}`, {
      signal: AbortSignal.timeout(5000),
      headers: { Accept: 'application/json' },
    });
    if (r.ok) {
      const data = (await r.json()) as {
        episodes?: Record<
          string,
          { episode?: string; episodeNumber?: number; absoluteEpisodeNumber?: number; title?: { en?: string; 'x-jat'?: string }; airDate?: string; airdate?: string }
        >;
      };
      if (data?.episodes) {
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
      }
    }
  } catch {
    // Optional episode metadata
  }

  const payload = {
    anilistId,
    episodes,
  };
  episodeGuideCache.set(cacheKey, payload, 30 * 60 * 1000);
  res.setHeader('Cache-Control', 'public, max-age=1800');
  res.json(payload);
});

app.get('/api/aniembed/releases', async (req, res) => {
  const page = Math.max(1, Math.min(10, Number(req.query.page || 1) || 1));
  const cacheKey = `page:${page}`;
  const cached = aniembedReleasesCache.get(cacheKey);
  if (cached) {
    res.setHeader('Cache-Control', 'public, max-age=60');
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
    const data = parseSvelteKitNodeData(
      await safeUpstreamJson<DevaluePayload>(response, 'AniEmbed releases'),
      1
    );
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
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.json(releasePayload);
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Unable to reach AniEmbed releases.', results: [] });
  }
});

async function fetchPublicMalLoad<T>(
  req: express.Request,
  res: express.Response,
  kind: 'animelist' | 'mangalist'
): Promise<{ username: string; rawItems: T[] } | null> {
  const rawUser = String(req.query.username || '').trim();
  const matchUrl = rawUser.match(/myanimelist\.net\/(?:animelist|mangalist|profile)\/([a-zA-Z0-9_-]+)/i);
  const username = matchUrl ? matchUrl[1] : rawUser;
  if (!/^[a-zA-Z0-9_-]{2,32}$/.test(username)) {
    res.status(400).json({ error: 'Enter a valid MyAnimeList username (2-32 characters).' });
    return null;
  }

  const rawItems: T[] = [];
  const label = kind === 'mangalist' ? 'manga list' : 'anime list';
  for (let offset = 0; offset < 1500; offset += 300) {
    const malRes = await fetch(`https://myanimelist.net/${kind}/${encodeURIComponent(username)}/load.json?status=7&offset=${offset}`, {
      signal: AbortSignal.timeout(8000),
      headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; Kiroku/1.0)' },
    });
    if (malRes.status === 400 || malRes.status === 403 || malRes.status === 404) {
      res.status(malRes.status).json({
        error:
          malRes.status === 404
            ? `MyAnimeList user "${username}" was not found.`
            : `Could not access "${username}"'s ${label}. Make sure your MyAnimeList ${label} privacy is set to Public, or use Two-Way OAuth / XML Import.`,
      });
      return null;
    }
    if (!malRes.ok) {
      res.status(502).json({ error: `MyAnimeList responded with ${malRes.status}.` });
      return null;
    }
    const pageData = (await malRes.json()) as T[];
    if (!Array.isArray(pageData) || pageData.length === 0) break;
    rawItems.push(...pageData);
    if (pageData.length < 300) break;
  }
  return { username, rawItems };
}

app.get('/api/mal/list', async (req, res) => {
  try {
    const loaded = await fetchPublicMalLoad<MalLoadItem>(req, res, 'animelist');
    if (!loaded) return;
    const anilistMap = await resolveMalIdsViaAniList(loaded.rawItems.map((item) => Number(item.anime_id)));
    const entries = loaded.rawItems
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

    res.json({ username: loaded.username, totalMalCount: loaded.rawItems.length, matchedCount: entries.length, entries });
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

app.get('/api/mal/mangalist', async (req, res) => {
  try {
    const loaded = await fetchPublicMalLoad<MalMangaLoadItem>(req, res, 'mangalist');
    if (!loaded) return;
    const anilistMap = await resolveMalMangaIdsViaAniList(loaded.rawItems.map((item) => Number(item.manga_id)));
    const entries = loaded.rawItems
      .map((item) => {
        const malId = Number(item.manga_id);
        if (!Number.isInteger(malId) || malId <= 0) return null;
        const al = anilistMap.get(malId);
        if (al?.isAdult) return null;
        const fallbackCover = item.manga_image_path?.startsWith('http')
          ? item.manga_image_path
          : item.manga_image_path
            ? `https://cdn.myanimelist.net${item.manga_image_path}`
            : '';
        return mapResolvedMangaEntry({
          al,
          malId,
          readStatus: MAL_MANGA_CODE_TO_STATUS[item.status ?? 6] || 'plan_to_read',
          currentChapter: Number(item.num_read_chapters || 0),
          totalChaptersFallback: item.manga_num_chapters,
          rating: Number(item.score || 0),
          notes: item.editable_notes || item.notes,
          fallbackTitle: item.manga_title_eng || item.manga_title,
          fallbackCover,
        });
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    res.json({ username: loaded.username, totalMalCount: loaded.rawItems.length, matchedCount: entries.length, entries });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to fetch MyAnimeList manga profile.' });
  }
});

app.post('/api/mal/resolve-manga', async (req, res) => {
  const items = req.body?.items;
  if (!Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'No MyAnimeList manga entries provided.' });
    return;
  }
  const trimmed = items.slice(0, 1500) as Array<{ malId: number; readStatus: string; currentChapter: number; rating: number; notes?: string; title?: string }>;
  try {
    const anilistMap = await resolveMalMangaIdsViaAniList(trimmed.map((x) => Number(x.malId)));
    const entries = trimmed
      .map((item) => {
        const malId = Number(item.malId);
        if (!Number.isInteger(malId) || malId <= 0) return null;
        const al = anilistMap.get(malId);
        if (al?.isAdult) return null;
        return mapResolvedMangaEntry({
          al,
          malId,
          readStatus: mapMalMangaStringStatus(item.readStatus),
          currentChapter: Number(item.currentChapter || 0),
          rating: Number(item.rating || 0),
          notes: item.notes,
          fallbackTitle: item.title,
        });
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    res.json({ totalMalCount: trimmed.length, matchedCount: entries.length, entries });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to map MyAnimeList manga export.' });
  }
});

// --- Tachimanga / Keiyoushi Manga Repositories & Live Reader Engine ---

interface ParsedRepoSource {
  id: string;
  name: string;
  lang: string;
  baseUrl: string;
}

interface ParsedRepoExtension {
  name: string;
  pkg: string;
  apk?: string;
  lang: string;
  code: number;
  version: string;
  nsfw: number;
  icon?: string;
  sources: ParsedRepoSource[];
}

const mangaRepoCache = createTtlCache<Record<string, unknown>>(40);
const mangaSearchCache = createTtlCache<Record<string, unknown>>(200);
const mangaSeriesCache = createTtlCache<Record<string, unknown>>(200);
const mangaPagesCache = createTtlCache<Record<string, unknown>>(300);
const mangaChapterCountCache = createTtlCache<Record<string, unknown>>(300);
const mangaCoverCache = createTtlCache<{ ct: string; buf: Buffer }>(120);

function decodeHtmlEntities(raw: string): string {
  return String(raw || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n) || 32))
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTagsClean(raw: string): string {
  return decodeHtmlEntities(String(raw || '').replace(/<[^>]+>/g, ' '));
}

function readProtoVarint(buf: Buffer, pos: number): [bigint, number] {
  let res = 0n;
  let shift = 0n;
  while (pos < buf.length) {
    const b = BigInt(buf[pos++]);
    res |= (b & 0x7fn) << shift;
    if ((b & 0x80n) === 0n) return [res, pos];
    shift += 7n;
    if (shift > 70n) break;
  }
  return [res, pos];
}

interface ProtoField {
  field: number;
  wire: number;
  val?: bigint;
  buf?: Buffer;
}

function decodeProtoFields(buf: Buffer): ProtoField[] | null {
  let pos = 0;
  const out: ProtoField[] = [];
  while (pos < buf.length) {
    const [tagBig, p1] = readProtoVarint(buf, pos);
    pos = p1;
    const tag = Number(tagBig);
    const field = tag >>> 3;
    const wire = tag & 7;
    if (field <= 0) return null;
    if (wire === 0) {
      const [val, p2] = readProtoVarint(buf, pos);
      pos = p2;
      out.push({ field, wire, val });
    } else if (wire === 2) {
      const [lenBig, p2] = readProtoVarint(buf, pos);
      const len = Number(lenBig);
      pos = p2;
      if (!Number.isFinite(len) || len < 0 || pos + len > buf.length) return null;
      out.push({ field, wire, buf: buf.subarray(pos, pos + len) });
      pos += len;
    } else if (wire === 1) {
      if (pos + 8 > buf.length) return null;
      pos += 8;
    } else if (wire === 5) {
      if (pos + 4 > buf.length) return null;
      pos += 4;
    } else {
      return null;
    }
  }
  return out;
}

function decodeKeiyoushiPbRepo(rawBuf: Buffer): {
  repoName?: string;
  repoIcon?: string;
  extensions: ParsedRepoExtension[];
} {
  const buf = rawBuf.length >= 2 && rawBuf[0] === 0x1f && rawBuf[1] === 0x8b ? zlib.gunzipSync(rawBuf) : rawBuf;
  const top = decodeProtoFields(buf);
  if (!top) throw new Error('Invalid protobuf repository index.');

  const repoName = top.find((f) => f.field === 1 && f.buf)?.buf?.toString('utf8').trim();
  const repoIcon = top.find((f) => f.field === 5 && f.buf)?.buf?.toString('utf8').trim();

  // Field 101 wraps the extension list in Mihon/Keiyoushi index.pb; fallback to field 1 if flat repeated Extension
  const wrapper = top.find((f) => f.field === 101 && f.buf)?.buf;
  const extEntries = wrapper ? decodeProtoFields(wrapper) || [] : top.filter((f) => f.field === 1 && f.buf);

  const extensions: ParsedRepoExtension[] = [];
  for (const entry of extEntries) {
    if (!entry.buf) continue;
    const fields = decodeProtoFields(entry.buf);
    if (!fields) continue;
    const name = fields.find((f) => f.field === 1 && f.buf)?.buf?.toString('utf8').trim() || '';
    const pkg = fields.find((f) => f.field === 2 && f.buf)?.buf?.toString('utf8').trim() || '';
    if (!name || !pkg) continue;

    let apk = '';
    let icon = '';
    const artifactBuf = fields.find((f) => f.field === 3 && f.buf)?.buf;
    if (artifactBuf) {
      const artFields = decodeProtoFields(artifactBuf) || [];
      apk = artFields.find((f) => f.field === 1 && f.buf)?.buf?.toString('utf8').trim() || '';
      icon = artFields.find((f) => f.field === 2 && f.buf)?.buf?.toString('utf8').trim() || '';
    }

    const code = Number(fields.find((f) => f.field === 5 && f.val !== undefined)?.val ?? 0);
    const version = fields.find((f) => f.field === 6 && f.buf)?.buf?.toString('utf8').trim() || '1.0.0';
    // Mihon index.pb field 7 is ContentRating enum: 1 = SAFE, 2 = MODERATE (standard manga sites), 3 = NSFW (18+)
    const contentRating = Number(fields.find((f) => f.field === 7 && f.val !== undefined)?.val ?? 0);
    const nsfw = contentRating >= 3 ? 1 : 0;

    const sources: ParsedRepoSource[] = [];
    for (const sf of fields.filter((f) => f.field === 8 && f.buf)) {
      if (!sf.buf) continue;
      const srcFields = decodeProtoFields(sf.buf);
      if (!srcFields) continue;
      const sid = srcFields.find((f) => f.field === 1 && f.val !== undefined)?.val?.toString() || '';
      const sname = srcFields.find((f) => f.field === 2 && f.buf)?.buf?.toString('utf8').trim() || name;
      const slang = srcFields.find((f) => f.field === 3 && f.buf)?.buf?.toString('utf8').trim() || 'en';
      const baseUrl = srcFields.find((f) => f.field === 4 && f.buf)?.buf?.toString('utf8').trim() || '';
      if (baseUrl || sname) {
        sources.push({ id: sid || `${pkg}:${sources.length}`, name: sname, lang: slang, baseUrl });
      }
    }

    sources.sort((a, b) => {
      const rank = (lang: string) => (lang === 'en' ? 0 : lang === 'all' ? 1 : 2);
      return rank(a.lang.toLowerCase()) - rank(b.lang.toLowerCase());
    });

    const pkgLangMatch = pkg.match(/extension\.([a-zA-Z-]+)\./);
    const inferredLang =
      sources.length > 1 && new Set(sources.map((s) => s.lang)).size > 1
        ? 'all'
        : sources[0]?.lang || pkgLangMatch?.[1] || 'en';

    extensions.push({
      name,
      pkg,
      ...(apk ? { apk } : {}),
      lang: inferredLang,
      code,
      version,
      nsfw,
      ...(icon ? { icon } : {}),
      sources: sources.length > 0 ? sources : [{ id: pkg, name, lang: inferredLang, baseUrl: '' }],
    });
  }

  return { repoName, repoIcon, extensions };
}

function normalizeJsonRepoExtensions(rawList: unknown[], baseRepoUrl: string): ParsedRepoExtension[] {
  let iconBase = '';
  try {
    const u = new URL(baseRepoUrl);
    const dir = u.pathname.slice(0, u.pathname.lastIndexOf('/') + 1);
    iconBase = `${u.origin}${dir}icon/`;
  } catch {
    iconBase = '';
  }

  const out: ParsedRepoExtension[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const name = String(obj.name || '').replace(/^Tachiyomi:\s*/i, '').trim();
    const pkg = String(obj.pkg || '').trim();
    if (!name || !pkg) continue;
    const lang = String(obj.lang || 'all').trim();
    const version = String(obj.version || '1.0').trim();
    const code = Number(obj.code || 1) || 1;
    const nsfw = Number(obj.nsfw || 0) || 0;
    const apk = typeof obj.apk === 'string' ? obj.apk : undefined;
    const icon =
      typeof obj.icon === 'string' && obj.icon
        ? obj.icon
        : iconBase && pkg
          ? `${iconBase}${pkg}.png`
          : undefined;
    const rawSources = Array.isArray(obj.sources) ? obj.sources : [];
    const sources: ParsedRepoSource[] = rawSources
      .map((s, idx) => {
        if (!s || typeof s !== 'object') return null;
        const so = s as Record<string, unknown>;
        return {
          id: String(so.id || `${pkg}:${idx}`),
          name: String(so.name || name).trim(),
          lang: String(so.lang || lang).trim(),
          baseUrl: String(so.baseUrl || '').trim(),
        };
      })
      .filter((s): s is ParsedRepoSource => Boolean(s));

    out.push({
      name,
      pkg,
      ...(apk ? { apk } : {}),
      lang,
      code,
      version,
      nsfw,
      ...(icon ? { icon } : {}),
      sources: sources.length > 0 ? sources : [{ id: pkg, name, lang, baseUrl: '' }],
    });
  }
  return out;
}

function buildMangaImageProxyUrl(rawUrl: string, refererUrl?: string): string {
  const safe = assertSafeExternalStreamUrl(rawUrl, refererUrl);
  if (!safe) return '';
  const headers: Record<string, string> = {};
  if (refererUrl) {
    try {
      const refOrigin = new URL(refererUrl).origin;
      headers.Referer = `${refOrigin}/`;
      headers.Origin = refOrigin;
    } catch {
      // Ignore malformed referer
    }
  }
  const token = sealObject<SealedStreamAsset>({
    u: safe,
    h: headers,
    exp: Date.now() + 3 * 60 * 60 * 1000,
  });
  return `/api/manga/image?token=${encodeURIComponent(token)}`;
}

function buildMangaCoverUrl(rawUrl: string, sourceReferer?: string): string {
  const safe = assertSafeExternalStreamUrl(rawUrl, sourceReferer);
  if (!safe) return '';
  try {
    const host = new URL(safe).hostname.toLowerCase();
    // Hotlink-protected manga CDNs route through /api/manga/cover so saved covers stay durable
    if (
      host.includes('readdetectiveconan.com') ||
      host.includes('mangap') ||
      host.includes('planeptune') ||
      host.includes('asura') ||
      host.includes('mangadex.org')
    ) {
      const params = new URLSearchParams({ u: safe });
      if (sourceReferer) params.set('r', sourceReferer);
      return `/api/manga/cover?${params.toString()}`;
    }
  } catch {
    // Use direct URL fallback
  }
  return safe;
}

function inferMangaAdapterId(sourceId: string, baseUrl = ''): string {
  const combined = `${sourceId} ${baseUrl}`.toLowerCase();
  if (combined.includes('weebcentral')) return 'weebcentral';
  if (combined.includes('mangapill')) return 'mangapill';
  if (combined.includes('mangadex')) return 'mangadex';
  if (combined.includes('tcbonepiece') || combined.includes('tcbscans') || combined.includes('tcb')) return 'tcbscans';
  return 'generic';
}

function parseChapterNumber(label: string, url = ''): number {
  const text = `${label} ${url}`;
  const m =
    text.match(/(?:chapter|ch\.?|ep\.?|episode)\s*[-_:#]?\s*(\d+(?:\.\d+)?)/i) ||
    text.match(/\/chapter[-_/](\d+(?:\.\d+)?)/i) ||
    text.match(/\b(\d+(?:\.\d+)?)\b/);
  if (!m?.[1]) return 0;
  const num = Number(m[1]);
  return Number.isFinite(num) && num >= 0 && num <= 10000 ? num : 0;
}

function computeTotalChaptersFromList(chapters: Array<{ chapterNumber?: number }>): number {
  if (!Array.isArray(chapters) || chapters.length === 0) return 0;
  let maxNum = 0;
  for (const ch of chapters) {
    const n = Number(ch?.chapterNumber || 0);
    if (Number.isFinite(n) && n > maxNum && n <= 10000) maxNum = n;
  }
  return Math.min(10000, maxNum > 0 ? Math.floor(maxNum) : chapters.length);
}

function normalizeMangaTitleKey(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function scoreMangaTitleMatch(queries: string[], candidate: string): number {
  const cand = normalizeMangaTitleKey(candidate);
  if (!cand) return 0;
  const candWords = cand.split(' ').filter(Boolean);
  let best = 0;
  for (const rawQ of queries) {
    const q = normalizeMangaTitleKey(rawQ);
    if (!q) continue;
    if (cand === q) return 100;
    const qWords = q.split(' ').filter(Boolean);
    if (qWords.length === 0 || candWords.length === 0) continue;
    const qSet = new Set(qWords);
    const shared = candWords.filter((w) => qSet.has(w)).length;
    const ratio = shared / Math.max(qWords.length, candWords.length);
    if (ratio >= 0.7) {
      best = Math.max(best, Math.round(ratio * 90));
    }
  }
  return best;
}

app.get('/api/manga/repo', async (req, res) => {
  const rawUrl = String(req.query.url || '').trim();
  const safeUrl = assertSafeExternalStreamUrl(rawUrl);
  if (!safeUrl) {
    res.status(400).json({ error: 'Enter a valid http/https repository URL (index.min.json or index.pb).' });
    return;
  }

  const refresh = req.query.refresh === '1';
  const cached = !refresh ? mangaRepoCache.get(safeUrl) : undefined;
  if (cached) {
    res.json(cached);
    return;
  }

  try {
    const upstream = await fetch(safeUrl, {
      signal: AbortSignal.timeout(15000),
      headers: { Accept: 'application/json, application/octet-stream, */*', 'User-Agent': 'MHC-Manga/1.0' },
    });
    if (!upstream.ok) {
      res.status(502).json({ error: `Repository returned HTTP ${upstream.status}.` });
      return;
    }

    const contentLen = Number(upstream.headers.get('content-length') || 0);
    if (contentLen > 15 * 1024 * 1024) {
      res.status(413).json({ error: 'Repository index exceeded 15 MB safety limit.' });
      return;
    }

    const buf = Buffer.from(await upstream.arrayBuffer());
    if (buf.length > 15 * 1024 * 1024) {
      res.status(413).json({ error: 'Repository index exceeded 15 MB safety limit.' });
      return;
    }

    const isGzipPb = buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b;
    const looksPb = safeUrl.toLowerCase().includes('.pb') || isGzipPb;

    if (looksPb) {
      const decoded = decodeKeiyoushiPbRepo(buf);
      const payload = {
        repoUrl: safeUrl,
        resolvedUrl: safeUrl,
        upgradedFromJson: false,
        repoName: decoded.repoName || new URL(safeUrl).hostname,
        repoIcon: decoded.repoIcon,
        extensions: decoded.extensions,
      };
      mangaRepoCache.set(safeUrl, payload, 15 * 60 * 1000);
      res.json(payload);
      return;
    }

    const text = buf.toString('utf8').trim();
    const parsedJson = JSON.parse(text) as unknown;
    if (!Array.isArray(parsedJson)) {
      res.status(422).json({ error: 'Repository JSON must be an array of extensions.' });
      return;
    }

    const jsonExts = normalizeJsonRepoExtensions(parsedJson, safeUrl);
    const isOutdatedStub =
      jsonExts.length <= 4 &&
      jsonExts.some(
        (e) =>
          e.pkg.includes('keiyoushi') ||
          e.pkg.includes('mihon') ||
          /outdated|update to mihon/i.test(e.name)
      );

    if (isOutdatedStub) {
      const siblingPbUrl = safeUrl.replace(/index(?:\.min)?\.json(\?.*)?$/i, 'index.pb$1');
      if (siblingPbUrl !== safeUrl) {
        try {
          const pbRes = await fetch(siblingPbUrl, {
            signal: AbortSignal.timeout(15000),
            headers: { Accept: 'application/octet-stream, */*', 'User-Agent': 'MHC-Manga/1.0' },
          });
          if (pbRes.ok) {
            const pbBuf = Buffer.from(await pbRes.arrayBuffer());
            if (pbBuf.length > 0 && pbBuf.length <= 15 * 1024 * 1024) {
              const decoded = decodeKeiyoushiPbRepo(pbBuf);
              if (decoded.extensions.length > 0) {
                const payload = {
                  repoUrl: safeUrl,
                  resolvedUrl: siblingPbUrl,
                  upgradedFromJson: true,
                  repoName: decoded.repoName || 'Keiyoushi',
                  repoIcon: decoded.repoIcon,
                  note: `Auto-resolved ${decoded.extensions.length} extensions from sibling index.pb (this index.min.json only contains the Mihon upgrade notice).`,
                  extensions: decoded.extensions,
                };
                mangaRepoCache.set(safeUrl, payload, 15 * 60 * 1000);
                res.json(payload);
                return;
              }
            }
          }
        } catch {
          // Fall back to returning JSON entries if index.pb isn't present
        }
      }
    }

    const payload = {
      repoUrl: safeUrl,
      resolvedUrl: safeUrl,
      upgradedFromJson: false,
      repoName: new URL(safeUrl).hostname,
      extensions: jsonExts,
    };
    mangaRepoCache.set(safeUrl, payload, 15 * 60 * 1000);
    res.json(payload);
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to parse manga repository.' });
  }
});

const MANGA_BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

function extractOrderedImgUrls(html: string, baseUrl: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const imgTagRegex = /<img\b[^>]*>/gi;
  let tagMatch: RegExpExecArray | null;
  while ((tagMatch = imgTagRegex.exec(html)) !== null) {
    const tag = tagMatch[0];
    const attrVal = (name: string) => {
      const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]+)"|'([^']+)')`, 'i'));
      return decodeHtmlEntities((m?.[1] || m?.[2] || '').trim());
    };
    const candidate =
      attrVal('data-src') ||
      attrVal('data-lazy-src') ||
      attrVal('data-original') ||
      attrVal('src');
    if (!candidate || /^data:/i.test(candidate)) continue;
    const safeUrl = assertSafeExternalStreamUrl(candidate, baseUrl);
    if (!safeUrl || seen.has(safeUrl)) continue;
    seen.add(safeUrl);
    out.push(safeUrl);
  }
  return out;
}

const isLikelyNonPageImage = (url: string) =>
  /\/(?:static|assets|avatars?|logos?|icons?|emoji|badges?|ads?)\/|favicon|discord|banner-ad|spinner|loading\.gif|placeholder/i.test(
    url
  );

app.get('/api/manga/image', async (req, res) => {
  const asset = verifySealedAsset(req.query.token, res, {
    invalid: 'Invalid manga image token.',
    expired: 'Manga page session expired. Reload the chapter.',
    blocked: 'Blocked manga image host.',
  });
  if (!asset) return;

  const etag = `"mi-${crypto.createHash('sha1').update(asset.safeUrl).digest('base64url').slice(0, 16)}"`;
  if (req.headers['if-none-match'] === etag) {
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    res.status(304).end();
    return;
  }

  const maxBytes = 20 * 1024 * 1024;
  try {
    const upstream = await fetch(asset.safeUrl, {
      signal: AbortSignal.timeout(18000),
      headers: {
        'User-Agent': MANGA_BROWSER_UA,
        ...asset.headers,
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      },
    });
    if (!upstream.ok) {
      return void res.status(502).json({ error: `Upstream image returned ${upstream.status}` });
    }
    const contentLen = Number(upstream.headers.get('content-length') || 0);
    if (contentLen > maxBytes) {
      return void res.status(413).json({ error: 'Manga page exceeded size limit.' });
    }
    const ct = (upstream.headers.get('content-type') || '').toLowerCase();
    if (ct && !ct.startsWith('image/') && !ct.includes('octet-stream')) {
      return void res.status(415).json({ error: 'Upstream asset is not an image.' });
    }

    res.setHeader('Content-Type', ct.startsWith('image/') ? ct : 'image/jpeg');
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    if (contentLen > 0) {
      res.setHeader('Content-Length', String(contentLen));
    }

    if (!upstream.body) {
      res.status(502).json({ error: 'Empty image stream.' });
      return;
    }

    let streamedBytes = 0;
    const sizeGuard = new Transform({
      transform(chunk, _encoding, cb) {
        streamedBytes += (chunk as Buffer).length;
        if (streamedBytes > maxBytes) {
          cb(new Error('Manga page exceeded size limit.'));
          return;
        }
        cb(null, chunk);
      },
    });

    const nodeStream = Readable.fromWeb(upstream.body as unknown as NodeWebReadableStream<Uint8Array>);
    res.on('close', () => {
      nodeStream.destroy();
      sizeGuard.destroy();
    });
    nodeStream.on('error', () => {
      if (!res.headersSent) res.status(502).json({ error: 'Image stream interrupted.' });
      else res.destroy();
    });
    sizeGuard.on('error', () => {
      nodeStream.destroy();
      res.destroy();
    });
    nodeStream.pipe(sizeGuard).pipe(res);
  } catch (err) {
    if (!res.headersSent) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Image fetch failed.' });
    }
  }
});

app.get('/api/manga/cover', async (req, res) => {
  const rawUrl = String(req.query.u || '').trim();
  const safeUrl = assertSafeExternalStreamUrl(rawUrl);
  if (!safeUrl) {
    res.status(400).send('Invalid cover URL.');
    return;
  }
  const rawRef = String(req.query.r || '').trim();
  let safeRef = assertSafeExternalStreamUrl(rawRef) || '';
  if (!safeRef && safeUrl.includes('readdetectiveconan.com')) {
    safeRef = 'https://mangapill.com/';
  }

  const coverKey = `${safeUrl}|${safeRef}`;
  const etag = `"mc-${crypto.createHash('sha1').update(coverKey).digest('base64url').slice(0, 16)}"`;
  if (req.headers['if-none-match'] === etag) {
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    res.status(304).end();
    return;
  }

  const cached = mangaCoverCache.get(coverKey);
  if (cached) {
    res.setHeader('Content-Type', cached.ct);
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    res.send(cached.buf);
    return;
  }

  try {
    const fetched = await dedupeInFlight(`cover:${coverKey}`, async () => {
      const upstream = await fetch(safeUrl, {
        signal: AbortSignal.timeout(10000),
        headers: {
          'User-Agent': MANGA_BROWSER_UA,
          Accept: 'image/avif,image/webp,image/*,*/*;q=0.8',
          ...(safeRef ? { Referer: safeRef } : {}),
        },
      });
      if (!upstream.ok) return { status: 502 as const, msg: 'Upstream cover unavailable.' };
      const ct = (upstream.headers.get('content-type') || '').toLowerCase();
      if (!ct.startsWith('image/')) return { status: 415 as const, msg: 'Non-image cover rejected.' };
      const buf = Buffer.from(await upstream.arrayBuffer());
      if (buf.length > 8 * 1024 * 1024) return { status: 413 as const, msg: 'Cover too large.' };
      if (buf.length <= 250 * 1024) {
        mangaCoverCache.set(coverKey, { ct, buf }, 2 * 60 * 60 * 1000);
      }
      return { status: 200 as const, ct, buf };
    });

    if (fetched.status !== 200) {
      res.status(fetched.status).send(fetched.msg);
      return;
    }
    res.setHeader('Content-Type', fetched.ct);
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    res.send(fetched.buf);
  } catch {
    res.status(502).send('Cover fetch timed out.');
  }
});

async function fetchMangaText(url: string, label: string, headers: Record<string, string> = {}, timeoutMs = 10000): Promise<string> {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: { 'User-Agent': MANGA_BROWSER_UA, ...headers },
  });
  if (!res.ok) throw new Error(`${label} returned ${res.status}`);
  return res.text();
}

const isCfChallengeHtml = (html: string) => /just a moment|cf-browser-verification|attention required/i.test(html);

async function searchWeebCentral(queryText: string) {
  const sort = queryText ? 'Best+Match' : 'Latest+Updates';
  const html = await fetchMangaText(
    `https://weebcentral.com/search/data?text=${encodeURIComponent(queryText)}&sort=${sort}&order=Descending&display_mode=Full+Display`,
    'WeebCentral',
    { 'HX-Request': 'true' }
  );

  const blocks = html.split(/<article class="bg-base-300/i).slice(1);
  const results = [];
  const seen = new Set<string>();
  for (const block of blocks) {
    const linkMatch = block.match(/href="(https:\/\/weebcentral\.com\/series\/([^/"]+)\/[^"]+)"/i);
    if (!linkMatch) continue;
    const sourceUrl = linkMatch[1];
    const seriesId = linkMatch[2];
    if (seen.has(seriesId)) continue;
    seen.add(seriesId);

    const altMatch = block.match(/alt="([^"]+?)\s+cover"/i);
    const titleMatch = block.match(/class="[^"]*link-hover[^"]*"[^>]*>([\s\S]*?)<\/a>/i);
    const title = decodeHtmlEntities(altMatch?.[1] || stripTagsClean(titleMatch?.[1] || '')) || `Series ${seriesId}`;
    const imgMatch =
      block.match(/<img[^>]+src="([^"]+)"/i) ||
      block.match(/<source[^>]+srcset="([^"]+)"/i);
    const rawCover = imgMatch?.[1] || `https://temp.compsci88.com/cover/fallback/${seriesId}.jpg`;

    results.push({
      sourceId: 'weebcentral',
      sourceName: 'WeebCentral',
      sourceMangaId: seriesId,
      sourceUrl,
      title,
      coverImage: buildMangaCoverUrl(rawCover, 'https://weebcentral.com/'),
    });
    if (results.length >= 30) break;
  }
  return results;
}

async function fetchWeebCentralSeries(seriesId: string, sourceUrlHint?: string) {
  const safeSeriesId = seriesId.replace(/[^a-zA-Z0-9_-]/g, '');
  let detailUrl = `https://weebcentral.com/series/${safeSeriesId}`;
  const safeHint = assertSafeExternalStreamUrl(sourceUrlHint || '');
  if (safeHint) {
    try {
      const hintHost = new URL(safeHint).hostname.toLowerCase();
      if (hintHost === 'weebcentral.com' || hintHost.endsWith('.weebcentral.com')) {
        detailUrl = safeHint;
      }
    } catch {
      // Keep canonical WeebCentral series URL
    }
  }

  const [detailHtml, chaptersHtml] = await Promise.all([
    fetchMangaText(detailUrl, 'WeebCentral'),
    fetchMangaText(`https://weebcentral.com/series/${safeSeriesId}/full-chapter-list`, 'WeebCentral', { 'HX-Request': 'true' }).catch(() => ''),
  ]);

  const titleMatch =
    detailHtml.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) ||
    detailHtml.match(/<title>([\s\S]*?)\s*\|\s*Weeb Central<\/title>/i);
  const title = stripTagsClean(titleMatch?.[1] || '') || `Series ${safeSeriesId}`;
  const ogImg = detailHtml.match(/property="og:image"\s+content="([^"]+)"/i)?.[1] ||
    `https://temp.compsci88.com/cover/fallback/${safeSeriesId}.jpg`;
  const descMatch =
    detailHtml.match(/name="description"\s+content="([^"]+)"/i)?.[1] ||
    detailHtml.match(/<p class="whitespace-pre-line[^"]*">([\s\S]*?)<\/p>/i)?.[1] ||
    '';

  const chapters: Array<{ id: string; title: string; chapterNumber: number; url: string; uploadedAt?: string }> = [];
  const seenCh = new Set<string>();
  const chBlockRegex = /checkNewChapter\('([^']+)'\)[\s\S]*?<a href="([^"]*\/chapters\/([a-zA-Z0-9_-]+))"[\s\S]*?<span class="">([\s\S]*?)<\/span>/gi;
  let m: RegExpExecArray | null;
  while ((m = chBlockRegex.exec(chaptersHtml)) !== null) {
    const chId = m[3];
    if (seenCh.has(chId)) continue;
    seenCh.add(chId);
    const chTitle = stripTagsClean(m[4]) || 'Chapter';
    chapters.push({
      id: chId,
      title: chTitle,
      chapterNumber: parseChapterNumber(chTitle),
      url: `https://weebcentral.com/chapters/${chId}`,
      uploadedAt: m[1].slice(0, 10),
    });
  }

  if (chapters.length === 0) {
    const fallbackRegex = /href="([^"]*\/chapters\/([a-zA-Z0-9_-]+))"[^>]*>([\s\S]*?)<\/a>/gi;
    while ((m = fallbackRegex.exec(chaptersHtml)) !== null) {
      const chId = m[2];
      if (seenCh.has(chId)) continue;
      seenCh.add(chId);
      const chTitle = stripTagsClean(m[3]).replace(/Last Read/i, '').trim() || 'Chapter';
      chapters.push({
        id: chId,
        title: chTitle,
        chapterNumber: parseChapterNumber(chTitle),
        url: `https://weebcentral.com/chapters/${chId}`,
      });
    }
  }

  return {
    sourceId: 'weebcentral',
    sourceName: 'WeebCentral',
    sourceMangaId: safeSeriesId,
    sourceUrl: detailUrl,
    title,
    description: decodeHtmlEntities(stripTagsClean(descMatch)).slice(0, 1200),
    coverImage: buildMangaCoverUrl(ogImg, 'https://weebcentral.com/'),
    genres: [],
    chapters,
    totalChapters: computeTotalChaptersFromList(chapters),
  };
}

async function fetchWeebCentralPages(chapterId: string) {
  const safeId = chapterId.replace(/[^a-zA-Z0-9_-]/g, '');
  const html = await fetchMangaText(
    `https://weebcentral.com/chapters/${safeId}/images?is_prev=False&reading_style=long_strip`,
    'WeebCentral chapter',
    { 'HX-Request': 'true' },
    12000
  );

  const urls = extractOrderedImgUrls(html, 'https://weebcentral.com/').filter(
    (u) => !isLikelyNonPageImage(u) && !/\/cover\//i.test(u)
  );
  return {
    sourceId: 'weebcentral',
    chapterId: safeId,
    pages: urls.map((u, index) => ({
      index,
      url: buildMangaImageProxyUrl(u, 'https://weebcentral.com/'),
    })),
  };
}

async function searchMangaPill(queryText: string) {
  const html = await fetchMangaText(
    queryText ? `https://mangapill.com/search?q=${encodeURIComponent(queryText)}` : 'https://mangapill.com/chapters',
    'MangaPill'
  );

  const results: Array<Record<string, unknown>> = [];
  const seen = new Set<string>();
  const cardRegex = /href="(\/manga\/\d+\/[^"]+)"[\s\S]{0,600}?data-src="([^"]+)"[\s\S]{0,900}?font-black[^>]*>([\s\S]*?)<\/div>/gi;
  let m: RegExpExecArray | null;
  while ((m = cardRegex.exec(html)) !== null) {
    const relPath = m[1];
    if (seen.has(relPath)) continue;
    seen.add(relPath);
    const title = stripTagsClean(m[3]);
    results.push({
      sourceId: 'mangapill',
      sourceName: 'MangaPill',
      sourceMangaId: relPath,
      sourceUrl: `https://mangapill.com${relPath}`,
      title: title || relPath.split('/').pop() || 'Manga',
      coverImage: buildMangaCoverUrl(m[2], 'https://mangapill.com/'),
    });
    if (results.length >= 30) break;
  }

  if (results.length === 0 && !queryText) {
    const recentRegex = /href="(\/manga\/\d+\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    while ((m = recentRegex.exec(html)) !== null) {
      const relPath = m[1];
      if (seen.has(relPath)) continue;
      const title = stripTagsClean(m[2]);
      if (!title) continue;
      seen.add(relPath);
      const idMatch = relPath.match(/^\/manga\/(\d+)\//);
      const rawCover = idMatch ? `https://cdn.readdetectiveconan.com/file/mangapill/i/${idMatch[1]}.jpeg` : '';
      results.push({
        sourceId: 'mangapill',
        sourceName: 'MangaPill',
        sourceMangaId: relPath,
        sourceUrl: `https://mangapill.com${relPath}`,
        title,
        coverImage: rawCover ? buildMangaCoverUrl(rawCover, 'https://mangapill.com/') : '',
      });
      if (results.length >= 30) break;
    }
  }
  return results;
}

async function fetchMangaPillSeries(seriesPath: string) {
  const cleanPath = seriesPath.startsWith('/manga/')
    ? seriesPath
    : seriesPath.startsWith('https://mangapill.com/manga/')
      ? new URL(seriesPath).pathname
      : `/manga/${seriesPath.replace(/^\/+/, '')}`;
  const detailUrl = `https://mangapill.com${cleanPath}`;
  const html = await fetchMangaText(detailUrl, 'MangaPill');

  const title = stripTagsClean(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || '') || 'Manga';
  const rawCover =
    html.match(/<img[^>]+data-src="([^"]+mangapill\/i\/[^"]+)"/i)?.[1] ||
    html.match(/<img[^>]+src="([^"]+mangapill\/i\/[^"]+)"/i)?.[1] ||
    '';
  const desc = stripTagsClean(html.match(/<p class="text-sm text--secondary">([\s\S]*?)<\/p>/i)?.[1] || '');
  const genres = [...html.matchAll(/href="\/search\?genre=[^"]+"[^>]*>([\s\S]*?)<\/a>/gi)]
    .map((m) => stripTagsClean(m[1]))
    .filter(Boolean)
    .slice(0, 10);

  const chapters: Array<{ id: string; title: string; chapterNumber: number; url: string }> = [];
  const seenCh = new Set<string>();
  const chRegex = /href="(\/chapters\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = chRegex.exec(html)) !== null) {
    const chPath = m[1];
    if (seenCh.has(chPath)) continue;
    seenCh.add(chPath);
    const chTitle = stripTagsClean(m[2]) || 'Chapter';
    chapters.push({
      id: chPath,
      title: chTitle,
      chapterNumber: parseChapterNumber(chTitle, chPath),
      url: `https://mangapill.com${chPath}`,
    });
  }

  return {
    sourceId: 'mangapill',
    sourceName: 'MangaPill',
    sourceMangaId: cleanPath,
    sourceUrl: detailUrl,
    title,
    description: desc.slice(0, 1200),
    coverImage: rawCover ? buildMangaCoverUrl(rawCover, 'https://mangapill.com/') : '',
    genres,
    chapters,
    totalChapters: computeTotalChaptersFromList(chapters),
  };
}

async function fetchMangaPillPages(chapterPath: string) {
  let cleanPath = chapterPath;
  if (chapterPath.startsWith('http')) {
    const safeChap = assertSafeExternalStreamUrl(chapterPath);
    if (!safeChap) throw new Error('Invalid MangaPill chapter URL.');
    const parsed = new URL(safeChap);
    if (!parsed.hostname.toLowerCase().endsWith('mangapill.com')) {
      throw new Error('Unexpected MangaPill chapter host.');
    }
    cleanPath = parsed.pathname;
  }
  const html = await fetchMangaText(
    `https://mangapill.com${cleanPath.startsWith('/') ? '' : '/'}${cleanPath}`,
    'MangaPill chapter',
    {},
    12000
  );

  const urls = extractOrderedImgUrls(html, 'https://mangapill.com/').filter(
    (u) => !isLikelyNonPageImage(u) && (u.includes('mangap') || u.includes('cdn.') || u.includes('readdetectiveconan'))
  );

  return {
    sourceId: 'mangapill',
    chapterId: cleanPath,
    pages: urls.map((u, index) => ({
      index,
      url: buildMangaImageProxyUrl(u, 'https://mangapill.com/'),
    })),
  };
}

async function searchGenericSource(sourceId: string, baseUrl: string, queryText: string) {
  const safeBase = assertSafeExternalStreamUrl(baseUrl);
  if (!safeBase) throw new Error('Invalid repository source baseUrl.');
  const origin = new URL(safeBase).origin;
  const candidates = queryText
    ? [
        `${origin}/?s=${encodeURIComponent(queryText)}&post_type=wp-manga`,
        `${origin}/search?q=${encodeURIComponent(queryText)}`,
        `${origin}/manga/?title=${encodeURIComponent(queryText)}`,
        `${origin}/?s=${encodeURIComponent(queryText)}`,
      ]
    : [`${origin}/manga/`, `${origin}/`];

  for (const target of candidates) {
    try {
      const html = await fetchMangaText(target, 'Source', {}, 7000).catch(() => '');
      if (!html || isCfChallengeHtml(html)) continue;

      const results: Array<Record<string, unknown>> = [];
      const seen = new Set<string>();
      const itemRegex = /<a[^>]+href="([^"]*\/(?:manga|series|comic|comics|title)\/[^"#?]+)"[^>]*>([\s\S]{0,600}?)<\/a>/gi;
      let m: RegExpExecArray | null;
      while ((m = itemRegex.exec(html)) !== null) {
        const absUrl = assertSafeExternalStreamUrl(m[1], origin);
        if (!absUrl || !absUrl.startsWith(origin) || seen.has(absUrl)) continue;
        const inner = m[2];
        const img = inner.match(/<img[^>]+(?:data-src|data-lazy-src|src)="([^"]+)"/i)?.[1] || '';
        const title =
          decodeHtmlEntities(inner.match(/alt="([^"]+)"/i)?.[1] || '') ||
          stripTagsClean(inner);
        if (!title || title.length < 2) continue;
        seen.add(absUrl);
        results.push({
          sourceId,
          sourceName: new URL(origin).hostname,
          sourceMangaId: absUrl,
          sourceUrl: absUrl,
          baseUrl: origin,
          title: title.slice(0, 140),
          coverImage: img ? buildMangaCoverUrl(img, origin) : '',
        });
        if (results.length >= 24) break;
      }
      if (results.length > 0) return results;
    } catch {
      // Try next generic search endpoint
    }
  }
  return [];
}

async function fetchGenericSeries(sourceId: string, seriesUrl: string) {
  const safeUrl = assertSafeExternalStreamUrl(seriesUrl);
  if (!safeUrl) throw new Error('Invalid series URL.');
  const origin = new URL(safeUrl).origin;
  const html = await fetchMangaText(safeUrl, 'Source', {}, 9000);

  if (isCfChallengeHtml(html)) {
    return {
      sourceId,
      sourceName: new URL(origin).hostname,
      sourceMangaId: safeUrl,
      sourceUrl: safeUrl,
      title: safeUrl.split('/').filter(Boolean).pop() || 'Manga',
      coverImage: '',
      genres: [],
      chapters: [],
      sourceBlocked: true,
      warning: `${new URL(origin).hostname} is protected by an upstream anti-bot check. Switch source above (WeebCentral / MangaPill) to read chapters immediately.`,
    };
  }

  const title =
    stripTagsClean(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || '') ||
    decodeHtmlEntities(html.match(/property="og:title"\s+content="([^"]+)"/i)?.[1] || '') ||
    'Manga';
  const coverRaw = html.match(/property="og:image"\s+content="([^"]+)"/i)?.[1] || '';
  const desc = decodeHtmlEntities(html.match(/property="og:description"\s+content="([^"]+)"/i)?.[1] || '');

  const chapters: Array<{ id: string; title: string; chapterNumber: number; url: string }> = [];
  const seen = new Set<string>();
  const chRegex = /<a[^>]+href="([^"]*(?:chapter|ch-|\/read\/)[^"#?]*)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = chRegex.exec(html)) !== null) {
    const absCh = assertSafeExternalStreamUrl(m[1], safeUrl);
    if (!absCh || seen.has(absCh)) continue;
    const chTitle = stripTagsClean(m[2]);
    if (!chTitle) continue;
    seen.add(absCh);
    chapters.push({
      id: absCh,
      title: chTitle.slice(0, 120),
      chapterNumber: parseChapterNumber(chTitle, absCh),
      url: absCh,
    });
  }

  return {
    sourceId,
    sourceName: new URL(origin).hostname,
    sourceMangaId: safeUrl,
    sourceUrl: safeUrl,
    title,
    description: desc.slice(0, 1200),
    coverImage: coverRaw ? buildMangaCoverUrl(coverRaw, origin) : '',
    genres: [],
    chapters,
    totalChapters: computeTotalChaptersFromList(chapters),
  };
}

async function fetchGenericPages(sourceId: string, chapterUrl: string) {
  const safeUrl = assertSafeExternalStreamUrl(chapterUrl);
  if (!safeUrl) throw new Error('Invalid chapter URL.');
  const origin = new URL(safeUrl).origin;
  const html = await fetchMangaText(safeUrl, 'Source chapter');

  if (isCfChallengeHtml(html)) {
    return {
      sourceId,
      chapterId: safeUrl,
      pages: [],
      sourceBlocked: true,
      warning: `${new URL(origin).hostname} blocked automated page extraction. Try WeebCentral or MangaPill for this series.`,
    };
  }

  const urls = extractOrderedImgUrls(html, safeUrl)
    .filter((u) => !isLikelyNonPageImage(u))
    .slice(0, 250);

  return {
    sourceId,
    chapterId: safeUrl,
    pages: urls.map((u, index) => ({
      index,
      url: buildMangaImageProxyUrl(u, origin),
    })),
  };
}

function extractMangaDexUuid(raw: string): string {
  const match = String(raw || '').match(/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/i);
  return match ? match[0].toLowerCase() : '';
}

function pickMangaDexText(map?: Record<string, string> | null, altList?: Array<Record<string, string>>): string {
  if (map) {
    if (map.en) return map.en;
    if (map['ja-ro']) return map['ja-ro'];
    const first = Object.values(map).find((v) => typeof v === 'string' && v.trim());
    if (first) return first;
  }
  if (Array.isArray(altList)) {
    for (const alt of altList) {
      if (alt?.en) return alt.en;
    }
  }
  return '';
}

async function searchMangaDex(queryText: string) {
  const params = new URLSearchParams({
    limit: '20',
    'includes[]': 'cover_art',
  });
  params.append('contentRating[]', 'safe');
  params.append('contentRating[]', 'suggestive');
  params.append('contentRating[]', 'erotica');
  const trimmedQuery = queryText.trim();
  if (trimmedQuery) {
    params.set('title', trimmedQuery);
    params.append('order[relevance]', 'desc');
  } else {
    params.append('order[followedCount]', 'desc');
  }

  const res = await fetch(`https://api.mangadex.org/manga?${params.toString()}`, {
    signal: AbortSignal.timeout(9000),
    headers: { Accept: 'application/json', 'User-Agent': 'MHC-Manga/1.0' },
  });
  if (!res.ok) throw new Error(`MangaDex returned ${res.status}`);
  const json = await safeUpstreamJson<{
    data?: Array<{
      id: string;
      attributes?: {
        title?: Record<string, string>;
        altTitles?: Array<Record<string, string>>;
        status?: string;
        year?: number | null;
      };
      relationships?: Array<{ type?: string; attributes?: { fileName?: string } }>;
    }>;
  }>(res, 'MangaDex search');

  return (json.data || []).map((item) => {
    const title =
      pickMangaDexText(item.attributes?.title, item.attributes?.altTitles) || `MangaDex ${item.id.slice(0, 8)}`;
    const coverRel = item.relationships?.find((r) => r.type === 'cover_art' && r.attributes?.fileName);
    const rawCover = coverRel?.attributes?.fileName
      ? `https://uploads.mangadex.org/covers/${item.id}/${coverRel.attributes.fileName}.256.jpg`
      : '';
    return {
      sourceId: 'mangadex',
      sourceName: 'MangaDex',
      sourceMangaId: item.id,
      sourceUrl: `https://mangadex.org/title/${item.id}`,
      title,
      coverImage: rawCover ? buildMangaCoverUrl(rawCover, 'https://mangadex.org/') : '',
      status: item.attributes?.status ? String(item.attributes.status).toUpperCase() : undefined,
      year: item.attributes?.year ? String(item.attributes.year) : undefined,
    };
  });
}

async function fetchMangaDexSeries(seriesId: string, sourceUrlHint = '') {
  const uuid = extractMangaDexUuid(seriesId) || extractMangaDexUuid(sourceUrlHint);
  if (!uuid) throw new Error('Invalid MangaDex series ID.');

  const metaRes = await fetch(`https://api.mangadex.org/manga/${uuid}?includes[]=cover_art`, {
    signal: AbortSignal.timeout(9000),
    headers: { Accept: 'application/json', 'User-Agent': 'MHC-Manga/1.0' },
  });
  if (!metaRes.ok) throw new Error(`MangaDex returned ${metaRes.status}`);
  const metaJson = await safeUpstreamJson<{
    data?: {
      id: string;
      attributes?: {
        title?: Record<string, string>;
        altTitles?: Array<Record<string, string>>;
        description?: Record<string, string>;
        status?: string;
        tags?: Array<{ attributes?: { name?: Record<string, string> } }>;
      };
      relationships?: Array<{ type?: string; attributes?: { fileName?: string } }>;
    };
  }>(metaRes, 'MangaDex series');

  const info = metaJson.data;
  const title = pickMangaDexText(info?.attributes?.title, info?.attributes?.altTitles) || `MangaDex ${uuid.slice(0, 8)}`;
  const description = decodeHtmlEntities(
    stripTagsClean(info?.attributes?.description?.en || Object.values(info?.attributes?.description || {})[0] || '')
  ).slice(0, 1200);
  const coverRel = info?.relationships?.find((r) => r.type === 'cover_art' && r.attributes?.fileName);
  const rawCover = coverRel?.attributes?.fileName
    ? `https://uploads.mangadex.org/covers/${uuid}/${coverRel.attributes.fileName}.512.jpg`
    : '';
  const genres = (info?.attributes?.tags || [])
    .map((t) => t.attributes?.name?.en || '')
    .filter(Boolean)
    .slice(0, 10);

  type FeedItem = {
    id: string;
    attributes?: {
      chapter?: string | null;
      title?: string | null;
      pages?: number;
      externalUrl?: string | null;
      publishAt?: string;
    };
  };

  const allFeed: FeedItem[] = [];
  for (let offset = 0; offset <= 1500; offset += 500) {
    const feedParams = new URLSearchParams({
      limit: '500',
      offset: String(offset),
      'order[chapter]': 'asc',
    });
    feedParams.append('translatedLanguage[]', 'en');
    feedParams.append('contentRating[]', 'safe');
    feedParams.append('contentRating[]', 'suggestive');
    feedParams.append('contentRating[]', 'erotica');
    const feedRes = await fetch(`https://api.mangadex.org/manga/${uuid}/feed?${feedParams.toString()}`, {
      signal: AbortSignal.timeout(9000),
      headers: { Accept: 'application/json', 'User-Agent': 'MHC-Manga/1.0' },
    }).catch(() => null);
    if (!feedRes?.ok) break;
    const feedJson = await safeUpstreamJson<{ data?: FeedItem[]; total?: number }>(feedRes, 'MangaDex feed').catch(() => ({ data: [] as FeedItem[], total: 0 }));
    const batch = feedJson.data || [];
    allFeed.push(...batch);
    if (batch.length < 500 || allFeed.length >= Number(feedJson.total || 0)) break;
  }

  // Filter to hosted readable chapters and deduplicate by chapter number (preferring highest page count)
  const byChNum = new Map<string, { id: string; title: string; chapterNumber: number; url: string; uploadedAt?: string; pages: number }>();
  for (const item of allFeed) {
    const pagesCount = Number(item.attributes?.pages || 0);
    if (pagesCount <= 0 || item.attributes?.externalUrl) continue;
    const chStr = item.attributes?.chapter?.trim() || '';
    const parsedNum = chStr ? Number(chStr) : 0;
    const chapterNumber = Number.isFinite(parsedNum) && parsedNum >= 0 && parsedNum <= 10000 ? parsedNum : 0;
    const key = chStr || item.id;
    const labelBase = chStr ? `Ch. ${chStr}` : 'Oneshot';
    const chTitle = item.attributes?.title?.trim() ? `${labelBase} - ${item.attributes.title.trim()}` : labelBase;
    const existing = byChNum.get(key);
    if (!existing || pagesCount > existing.pages) {
      byChNum.set(key, {
        id: item.id,
        title: chTitle.slice(0, 120),
        chapterNumber,
        url: `https://mangadex.org/chapter/${item.id}`,
        uploadedAt: item.attributes?.publishAt ? item.attributes.publishAt.slice(0, 10) : undefined,
        pages: pagesCount,
      });
    }
  }

  const chapters = Array.from(byChNum.values())
    .sort((a, b) => a.chapterNumber - b.chapterNumber)
    .map(({ pages: _p, ...rest }) => rest);

  return {
    sourceId: 'mangadex',
    sourceName: 'MangaDex',
    sourceMangaId: uuid,
    sourceUrl: `https://mangadex.org/title/${uuid}`,
    title,
    description,
    coverImage: rawCover ? buildMangaCoverUrl(rawCover, 'https://mangadex.org/') : '',
    status: info?.attributes?.status ? String(info.attributes.status).toUpperCase() : undefined,
    genres,
    chapters,
    totalChapters: computeTotalChaptersFromList(chapters),
  };
}

async function fetchMangaDexPages(chapterId: string) {
  const uuid = extractMangaDexUuid(chapterId);
  if (!uuid) throw new Error('Invalid MangaDex chapter ID.');

  const res = await fetch(`https://api.mangadex.org/at-home/server/${uuid}`, {
    signal: AbortSignal.timeout(10000),
    headers: { Accept: 'application/json', 'User-Agent': 'MHC-Manga/1.0' },
  });
  if (!res.ok) throw new Error(`MangaDex chapter returned ${res.status}`);
  const json = (await res.json()) as {
    baseUrl?: string;
    chapter?: { hash?: string; data?: string[]; dataSaver?: string[] };
  };
  const baseUrl = json.baseUrl || '';
  const hash = json.chapter?.hash || '';
  const files = json.chapter?.data?.length ? json.chapter.data : json.chapter?.dataSaver || [];
  const folder = json.chapter?.data?.length ? 'data' : 'data-saver';
  if (!baseUrl || !hash || files.length === 0) {
    return {
      sourceId: 'mangadex',
      chapterId: uuid,
      pages: [],
      warning: 'MangaDex returned no readable pages for this chapter. Try switching source to WeebCentral or MangaPill.',
    };
  }

  return {
    sourceId: 'mangadex',
    chapterId: uuid,
    pages: files.map((file, index) => ({
      index,
      url: buildMangaImageProxyUrl(`${baseUrl}/${folder}/${hash}/${file}`, 'https://mangadex.org/'),
    })),
  };
}

async function runCachedMangaEndpoint<T extends Record<string, unknown>>(
  cache: ReturnType<typeof createTtlCache<Record<string, unknown>>>,
  dedupePrefix: string,
  cacheKey: string,
  ttlMs: number,
  fn: () => Promise<T>
): Promise<Record<string, unknown>> {
  const hit = cache.get(cacheKey);
  if (hit) return hit;
  return dedupeInFlight(`${dedupePrefix}:${cacheKey}`, async () => {
    const payload = await fn();
    cache.set(cacheKey, payload, ttlMs);
    return payload;
  });
}

app.get('/api/manga/search', async (req, res) => {
  const sourceId = String(req.query.source || 'weebcentral').trim().slice(0, 120);
  const queryText = String(req.query.q || '').trim().slice(0, 120);
  const baseUrl = String(req.query.baseUrl || '').trim();
  const adapter = inferMangaAdapterId(sourceId, baseUrl);
  const cacheKey = `${adapter}:${sourceId}:${baseUrl}:${queryText.toLowerCase()}`;
  const handlers: Record<string, () => Promise<Array<Record<string, unknown>>>> = {
    weebcentral: () => searchWeebCentral(queryText),
    mangapill: () => searchMangaPill(queryText),
    mangadex: () => searchMangaDex(queryText),
  };

  try {
    const payload = await runCachedMangaEndpoint(mangaSearchCache, 'msearch', cacheKey, 2 * 60 * 1000, async () => ({
      sourceId,
      adapter,
      query: queryText,
      results: await (handlers[adapter] || (() => searchGenericSource(sourceId, baseUrl, queryText)))(),
    }));
    res.json(payload);
  } catch (err) {
    res.status(502).json({
      sourceId,
      adapter,
      results: [],
      error: err instanceof Error ? err.message : 'Manga search failed on this source.',
    });
  }
});

app.get('/api/manga/series', async (req, res) => {
  const sourceId = String(req.query.source || 'weebcentral').trim().slice(0, 120);
  const id = String(req.query.id || '').trim().slice(0, 400);
  const sourceUrl = String(req.query.url || '').trim().slice(0, 500);
  const baseUrl = String(req.query.baseUrl || '').trim().slice(0, 500);
  if (!id && !sourceUrl) return void res.status(400).json({ error: 'Missing series id or url.' });

  const adapter = inferMangaAdapterId(sourceId, baseUrl || sourceUrl);
  const handlers: Record<string, () => Promise<Record<string, unknown>>> = {
    weebcentral: () => fetchWeebCentralSeries(id, sourceUrl),
    mangapill: () => fetchMangaPillSeries(id || sourceUrl),
    mangadex: () => fetchMangaDexSeries(id || sourceUrl, sourceUrl),
  };

  try {
    res.json(
      await runCachedMangaEndpoint(
        mangaSeriesCache,
        'mseries',
        `${adapter}:${id}:${sourceUrl}`,
        3 * 60 * 1000,
        handlers[adapter] || (() => fetchGenericSeries(sourceId, sourceUrl || id))
      )
    );
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Could not load series chapters.' });
  }
});

app.get('/api/manga/pages', async (req, res) => {
  const sourceId = String(req.query.source || 'weebcentral').trim().slice(0, 120);
  const chapterId = String(req.query.chapterId || '').trim().slice(0, 400);
  const chapterUrl = String(req.query.url || '').trim().slice(0, 500);
  const baseUrl = String(req.query.baseUrl || '').trim().slice(0, 500);
  if (!chapterId && !chapterUrl) return void res.status(400).json({ error: 'Missing chapterId or url.' });

  const adapter = inferMangaAdapterId(sourceId, baseUrl || chapterUrl);
  const handlers: Record<string, () => Promise<Record<string, unknown>>> = {
    weebcentral: () => fetchWeebCentralPages(chapterId || chapterUrl),
    mangapill: () => fetchMangaPillPages(chapterId || chapterUrl),
    mangadex: () => fetchMangaDexPages(chapterId || chapterUrl),
  };

  try {
    res.json(
      await runCachedMangaEndpoint(
        mangaPagesCache,
        'mpages',
        `${adapter}:${chapterId}:${chapterUrl}`,
        10 * 60 * 1000,
        handlers[adapter] || (() => fetchGenericPages(sourceId, chapterUrl || chapterId))
      )
    );
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Could not load chapter pages.' });
  }
});

async function lookupMangaDexChapterCount(titles: string[]): Promise<number> {
  const primary = titles[0];
  if (!primary) return 0;
  try {
    const searchRes = await fetch(
      `https://api.mangadex.org/manga?title=${encodeURIComponent(primary)}&limit=6&contentRating[]=safe&contentRating[]=suggestive&contentRating[]=erotica`,
      { signal: AbortSignal.timeout(5500), headers: { Accept: 'application/json', 'User-Agent': 'MHC-Manga/1.0' } }
    );
    if (!searchRes.ok) return 0;
    const searchJson = (await searchRes.json()) as {
      data?: Array<{
        id: string;
        attributes?: {
          title?: Record<string, string>;
          altTitles?: Array<Record<string, string>>;
          lastChapter?: string | null;
        };
      }>;
    };
    const candidates = searchJson.data || [];
    let bestItem: (typeof candidates)[number] | null = null;
    let bestScore = 0;
    for (const item of candidates) {
      const names = [
        ...Object.values(item.attributes?.title || {}),
        ...(item.attributes?.altTitles || []).flatMap((alt) => Object.values(alt)),
      ];
      for (const name of names) {
        const s = scoreMangaTitleMatch(titles, name);
        if (s > bestScore) {
          bestScore = s;
          bestItem = item;
        }
      }
    }
    if (!bestItem || bestScore < 65) return 0;

    const lastNum = Number(bestItem.attributes?.lastChapter || 0);
    let maxCh = Number.isFinite(lastNum) && lastNum > 0 && lastNum <= 10000 ? Math.floor(lastNum) : 0;

    const aggRes = await fetch(`https://api.mangadex.org/manga/${encodeURIComponent(bestItem.id)}/aggregate`, {
      signal: AbortSignal.timeout(5500),
      headers: { Accept: 'application/json', 'User-Agent': 'MHC-Manga/1.0' },
    }).catch(() => null);
    if (aggRes?.ok) {
      const aggJson = (await aggRes.json()) as {
        volumes?: Record<string, { chapters?: Record<string, { chapter?: string }> }>;
      };
      for (const vol of Object.values(aggJson.volumes || {})) {
        for (const [k, chObj] of Object.entries(vol.chapters || {})) {
          const raw = Number(chObj?.chapter || k);
          if (Number.isFinite(raw) && raw > maxCh && raw <= 10000) {
            maxCh = Math.floor(raw);
          }
        }
      }
    }
    return maxCh;
  } catch {
    return 0;
  }
}

async function lookupJikanMangaChapterCount(malId: number): Promise<number> {
  if (!Number.isInteger(malId) || malId <= 0) return 0;
  try {
    const res = await fetch(`https://api.jikan.moe/v4/manga/${malId}`, {
      signal: AbortSignal.timeout(4500),
      headers: { Accept: 'application/json', 'User-Agent': 'MHC-Manga/1.0' },
    });
    if (!res.ok) return 0;
    const json = (await res.json()) as { data?: { chapters?: number | null } };
    const ch = Number(json.data?.chapters || 0);
    return Number.isInteger(ch) && ch > 0 && ch <= 10000 ? ch : 0;
  } catch {
    return 0;
  }
}

async function lookupSourceChapterCountByTitle(
  adapter: 'weebcentral' | 'mangapill',
  titles: string[]
): Promise<{ totalChapters: number; sourceId: string; sourceMangaId: string; sourceUrl: string } | null> {
  const primary = titles[0];
  if (!primary) return null;
  try {
    const results = (adapter === 'weebcentral' ? await searchWeebCentral(primary) : await searchMangaPill(primary)) as Array<{
      sourceMangaId: string;
      sourceUrl: string;
      title: string;
    }>;
    let best: { sourceMangaId: string; sourceUrl: string; title: string } | null = null;
    let bestScore = 0;
    for (const r of results) {
      const s = scoreMangaTitleMatch(titles, String(r.title || ''));
      if (s > bestScore) {
        bestScore = s;
        best = r;
      }
    }
    if (!best || bestScore < 65) return null;
    const detail =
      adapter === 'weebcentral'
        ? await fetchWeebCentralSeries(String(best.sourceMangaId || ''), String(best.sourceUrl || ''))
        : await fetchMangaPillSeries(String(best.sourceMangaId || ''));
    const totalChapters = computeTotalChaptersFromList(detail.chapters || []);
    if (totalChapters <= 0) return null;
    return {
      totalChapters,
      sourceId: adapter,
      sourceMangaId: detail.sourceMangaId,
      sourceUrl: detail.sourceUrl,
    };
  } catch {
    return null;
  }
}

app.get('/api/manga/chapter-count', async (req, res) => {
  const title = String(req.query.title || '').trim().slice(0, 160);
  const titleRomaji = String(req.query.titleRomaji || '').trim().slice(0, 160);
  const malId = Number(req.query.malId || 0);
  const sourceId = String(req.query.sourceId || '').trim().slice(0, 120);
  const sourceMangaId = String(req.query.sourceMangaId || '').trim().slice(0, 400);
  const sourceUrl = String(req.query.sourceUrl || '').trim().slice(0, 500);
  const baseUrl = String(req.query.baseUrl || '').trim().slice(0, 500);

  const titles = Array.from(new Set([title, titleRomaji].filter(Boolean)));
  if (titles.length === 0 && !sourceMangaId && !sourceUrl && !(Number.isInteger(malId) && malId > 0)) {
    res.status(400).json({ error: 'Title, MAL ID, or source identifier is required.' });
    return;
  }

  const cacheKey = `${malId}:${normalizeMangaTitleKey(titles[0] || '')}:${sourceId}:${sourceMangaId}`;
  const cached = mangaChapterCountCache.get(cacheKey);
  if (cached) {
    res.json(cached);
    return;
  }

  const boundAdapter = inferMangaAdapterId(sourceId, baseUrl || sourceUrl);
  let bestCount = 0;
  let sourceUsed = '';
  let resolvedSourceInfo: { sourceId?: string; sourceMangaId?: string; sourceUrl?: string } = {};

  const consider = (
    count: number,
    srcLabel: string,
    srcInfo?: { sourceId?: string; sourceMangaId?: string; sourceUrl?: string }
  ) => {
    if (count > bestCount) {
      bestCount = count;
      sourceUsed = srcLabel;
      if (srcInfo) resolvedSourceInfo = srcInfo;
    }
  };

  if (sourceMangaId || sourceUrl) {
    try {
      const boundDetail =
        boundAdapter === 'weebcentral'
          ? await fetchWeebCentralSeries(sourceMangaId, sourceUrl)
          : boundAdapter === 'mangapill'
            ? await fetchMangaPillSeries(sourceMangaId || sourceUrl)
            : boundAdapter === 'mangadex'
              ? await fetchMangaDexSeries(sourceMangaId || sourceUrl, sourceUrl)
              : await fetchGenericSeries(sourceId || 'generic', sourceUrl || sourceMangaId);
      consider(computeTotalChaptersFromList(boundDetail.chapters || []), boundDetail.sourceName || sourceId, {
        sourceId: boundDetail.sourceId,
        sourceMangaId: boundDetail.sourceMangaId,
        sourceUrl: boundDetail.sourceUrl,
      });
    } catch {
      // Bound source lookup failed; fall through to cross-source checks
    }
  }

  const tasks: Array<Promise<void>> = [];
  if (titles.length > 0) {
    if (!(sourceMangaId && boundAdapter === 'weebcentral')) {
      tasks.push(
        lookupSourceChapterCountByTitle('weebcentral', titles).then((hit) => {
          if (hit) consider(hit.totalChapters, 'WeebCentral', hit);
        })
      );
    }
    if (!(sourceMangaId && boundAdapter === 'mangapill')) {
      tasks.push(
        lookupSourceChapterCountByTitle('mangapill', titles).then((hit) => {
          if (hit) consider(hit.totalChapters, 'MangaPill', hit);
        })
      );
    }
    tasks.push(
      lookupMangaDexChapterCount(titles).then((count) => {
        if (count > 0) consider(count, 'MangaDex');
      })
    );
  }
  if (Number.isInteger(malId) && malId > 0) {
    tasks.push(
      lookupJikanMangaChapterCount(malId).then((count) => {
        if (count > 0) consider(count, 'MyAnimeList');
      })
    );
  }

  await Promise.allSettled(tasks);

  const payload = {
    totalChapters: bestCount,
    sourceUsed,
    ...resolvedSourceInfo,
  };
  mangaChapterCountCache.set(cacheKey, payload, bestCount > 0 ? 20 * 60 * 1000 : 2 * 60 * 1000);
  res.json(payload);
});

async function safeUpstreamJson<T>(res: Response, label: string): Promise<T> {
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  const text = await res.text();
  const trimmed = text.trimStart();
  if (ct.includes('text/html') || /^<!doctype\b|^<html\b/i.test(trimmed)) {
    throw new Error(`${label} returned an HTML page instead of JSON (HTTP ${res.status}).`);
  }
  if (!trimmed) {
    throw new Error(`${label} returned an empty response (HTTP ${res.status}).`);
  }
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new Error(`${label} returned invalid JSON (HTTP ${res.status}).`);
  }
}

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production' || process.env.RENDER === 'true';
  const httpServer = http.createServer(app);

  // Never let unmatched /api/* or /auth/* fall through to SPA HTML or Express's default HTML error page.
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/auth/')) {
      res.status(404).json({ error: `Route not found: ${req.path}` });
      return;
    }
    next();
  });

  app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (!req.path.startsWith('/api/') && !req.path.startsWith('/auth/')) {
      next(err);
      return;
    }
    if (res.headersSent) {
      next(err);
      return;
    }
    const status =
      typeof (err as { status?: number; statusCode?: number })?.status === 'number'
        ? (err as { status: number }).status
        : typeof (err as { statusCode?: number })?.statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : 500;
    const message =
      err instanceof SyntaxError && 'body' in (err as unknown as Record<string, unknown>)
        ? 'Invalid JSON request body.'
        : status === 413
          ? 'Request body is too large.'
          : err instanceof Error
            ? err.message
            : 'Internal server error.';
    res.status(status >= 400 && status < 600 ? status : 500).json({ error: message });
  });

  if (!isProd) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true, ws: { server: httpServer } },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const hashedAssetsDir = path.join(distDir, 'assets');
    app.use(
      '/assets',
      express.static(hashedAssetsDir, {
        maxAge: '1y',
        immutable: true,
      })
    );
    app.use(
      express.static(distDir, {
        setHeaders: (res) => {
          res.setHeader('Cache-Control', 'no-cache');
        },
      })
    );
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/auth/')) {
        res.status(404).json({ error: `Route not found: ${req.path}` });
        return;
      }
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build not found. Run npm run build first.');
      }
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
