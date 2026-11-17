/** Server-side DhanHQ v2 data integration. All returned candles come from Dhan APIs. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Candle } from '../types/trading';
import { INSTRUMENT_REGISTRY } from './calculations';
import { readFnoOptionSeries, writeFnoOptionSeries } from './fnoTimeSeriesStore';

const DHAN_BASE_URL = 'https://api.dhan.co/v2';
const SCRIP_MASTER_URL = 'https://images.dhan.co/api-data/api-scrip-master.csv';
const SESSION_FILE = path.resolve(process.cwd(), 'data', 'dhan_data_session.json');
const DHAN_DATA_REQUEST_INTERVAL_MS = 300;
const SUPPORTED_INTERVALS: Record<string, string> = {
  '1m': '1', '5m': '5', '15m': '15', '1h': '60',
  '1d': 'day', '1w': 'day',
};

interface DhanSession {
  clientId: string;
  accessToken: string;
  savedAt: string;
  expiresAt?: string;
  envTokenFingerprint?: string;
}
interface DhanInstrument {
  securityId: string;
  exchange: string;
  exchangeSegment: string;
  instrument: string;
  symbol: string;
  display: string;
}

let cachedSession: DhanSession | null = null;
let cachedMaster: { expiresAt: number; records: Record<string, string>[] } | null = null;
let masterLoad: Promise<Record<string, string>[]> | null = null;
let requestQueue: Promise<void> = Promise.resolve();
let lastDhanRequestAt = 0;
let optionRequestQueue: Promise<void> = Promise.resolve();
let lastOptionRequestAt = 0;
let renewalTimer: ReturnType<typeof setTimeout> | null = null;

function tokenExpiry(accessToken: string): string | undefined {
  try {
    const encoded = accessToken.split('.')[1];
    if (!encoded) return undefined;
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    return Number.isFinite(Number(payload.exp)) ? new Date(Number(payload.exp) * 1000).toISOString() : undefined;
  } catch { return undefined; }
}

function saveSessionFile(saved: DhanSession): void {
  fs.mkdirSync(path.dirname(SESSION_FILE), { recursive: true });
  fs.writeFileSync(SESSION_FILE, JSON.stringify(saved), { encoding: 'utf8', mode: 0o600 });
  try { fs.chmodSync(SESSION_FILE, 0o600); } catch { /* host OS may manage permissions */ }
  cachedSession = saved;
}

function envFingerprint(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function readSavedSession(): DhanSession | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8')) as DhanSession;
    return parsed.clientId && parsed.accessToken
      ? { ...parsed, expiresAt: parsed.expiresAt || tokenExpiry(parsed.accessToken) }
      : null;
  } catch { return null; }
}

async function paceDhanRequest(): Promise<void> {
  let release!: () => void;
  const turn = new Promise<void>((resolve) => { release = resolve; });
  const previous = requestQueue;
  requestQueue = turn;
  await previous;
  // Dhan currently documents a 5 req/sec Data API limit. Stay below that ceiling
  // while keeping day-by-day rolling-option history practical for backtests.
  const waitMs = Math.max(0, DHAN_DATA_REQUEST_INTERVAL_MS - (Date.now() - lastDhanRequestAt));
  if (waitMs) await new Promise((resolve) => setTimeout(resolve, waitMs));
  lastDhanRequestAt = Date.now();
  release();
}

function session(): DhanSession | null {
  if (cachedSession) return cachedSession;
  const clientId = (process.env.DHAN_CLIENT_ID || '').trim();
  const accessToken = (process.env.DHAN_ACCESS_TOKEN || '').trim();
  const saved = readSavedSession();
  if (clientId && accessToken) {
    const envExpiry = tokenExpiry(accessToken);
    if (
      saved?.savedAt === 'environment-renewal' &&
      saved.envTokenFingerprint === envFingerprint(accessToken) &&
      Date.parse(saved.expiresAt || '') > Date.parse(envExpiry || '')
    ) {
      cachedSession = saved;
      return saved;
    }
    cachedSession = { clientId, accessToken, savedAt: 'environment', expiresAt: envExpiry };
    return cachedSession;
  }
  cachedSession = saved;
  return saved;
}

export function isDhanConfigured(): boolean { return Boolean(session()); }

export function getDhanSummary() {
  const current = session();
  return {
    configured: Boolean(current),
    clientId: current ? `${current.clientId.slice(0, 3)}••••${current.clientId.slice(-2)}` : '',
    accessToken: current ? `${current.accessToken.slice(0, 3)}••••${current.accessToken.slice(-3)}` : '',
    credentialSource: current?.savedAt === 'environment' ? '.env'
      : current?.savedAt === 'environment-renewal' ? 'auto-renewed .env token'
      : current ? 'admin settings' : null,
    tokenExpiresAt: current?.expiresAt || (current ? tokenExpiry(current.accessToken) : undefined) || null,
    automaticRenewal: Boolean(current && (current.expiresAt || tokenExpiry(current.accessToken))),
    apiBaseUrl: DHAN_BASE_URL,
    dataPlanRequired: true,
    message: current ? 'Dhan credentials are configured.' : 'Subscribe to Dhan Data APIs, then enter your Client ID and Access Token.',
  };
}

export function saveDhanCredentials(clientIdInput: string, tokenInput: string) {
  const clientId = clientIdInput.trim();
  const accessToken = tokenInput.trim();
  if (!/^\d{6,20}$/.test(clientId) || accessToken.length < 20 || /\s/.test(accessToken)) {
    throw new Error('Enter a valid Dhan Client ID and Access Token.');
  }
  const saved: DhanSession = { clientId, accessToken, savedAt: new Date().toISOString(), expiresAt: tokenExpiry(accessToken) };
  saveSessionFile(saved);
  scheduleDhanRenewal();
  return getDhanSummary();
}

async function renewDhanToken(): Promise<{ expiresAt: string | null }> {
  const current = session();
  if (!current) throw new Error('Dhan credentials are not configured.');
  const expiry = current.expiresAt || tokenExpiry(current.accessToken);
  if (expiry && Date.parse(expiry) <= Date.now()) {
    throw new Error('The Dhan access token has expired. Dhan only renews active tokens; enter a fresh token from Dhan Web.');
  }
  const response = await fetch(`${DHAN_BASE_URL}/RenewToken`, {
    method: 'GET',
    headers: { 'access-token': current.accessToken, dhanClientId: current.clientId, Accept: 'application/json' },
  });
  const body: any = await response.json().catch(() => null);
  if (!response.ok || body?.status === 'failure' || body?.status === 'failed') {
    throw new Error(body?.remarks || body?.message || `Dhan token renewal failed (HTTP ${response.status}).`);
  }
  const renewedToken = typeof body === 'string' ? body : body?.accessToken || body?.access_token || body?.token;
  if (typeof renewedToken !== 'string' || renewedToken.length < 20) {
    throw new Error('Dhan renewal response did not contain a new access token.');
  }
  const saved: DhanSession = {
    clientId: current.clientId,
    accessToken: renewedToken,
    savedAt: current.savedAt === 'environment' || current.savedAt === 'environment-renewal'
      ? 'environment-renewal'
      : new Date().toISOString(),
    expiresAt: body?.expiryTime || tokenExpiry(renewedToken),
    ...(current.savedAt === 'environment' || current.savedAt === 'environment-renewal'
      ? { envTokenFingerprint: current.envTokenFingerprint || envFingerprint((process.env.DHAN_ACCESS_TOKEN || '').trim()) }
      : {}),
  };
  saveSessionFile(saved);
  scheduleDhanRenewal();
  return { expiresAt: saved.expiresAt || null };
}

function scheduleDhanRenewal(): void {
  if (renewalTimer) clearTimeout(renewalTimer);
  const current = session();
  if (!current) return;
  const expiry = Date.parse(current.expiresAt || tokenExpiry(current.accessToken) || '');
  if (!Number.isFinite(expiry)) return;
  const delay = Math.max(0, expiry - Date.now() - 60 * 60 * 1000);
  renewalTimer = setTimeout(async () => {
    try {
      await renewDhanToken();
      console.info('Dhan access token renewed automatically.');
    } catch (error) {
      console.warn('Automatic Dhan token renewal failed:', error instanceof Error ? error.message : 'unknown error');
      const stillActive = session();
      const nextExpiry = Date.parse(stillActive?.expiresAt || tokenExpiry(stillActive?.accessToken || '') || '');
      if (Number.isFinite(nextExpiry) && nextExpiry > Date.now()) {
        renewalTimer = setTimeout(scheduleDhanRenewal, Math.min(15 * 60 * 1000, Math.max(1000, nextExpiry - Date.now() - 60 * 1000)));
        renewalTimer.unref?.();
      }
    }
  }, delay);
  renewalTimer.unref?.();
}

export async function renewDhanAccessToken() {
  const result = await renewDhanToken();
  return { success: true, ...result, status: getDhanSummary() };
}

export function initializeDhanService(): void {
  scheduleDhanRenewal();
}

function authHeaders(): Record<string, string> {
  const current = session();
  if (!current) throw new Error('Dhan Data APIs are not configured. Add the Dhan Client ID and Access Token in Admin → Data Manager.');
  return { 'access-token': current.accessToken, 'client-id': current.clientId, 'Content-Type': 'application/json', Accept: 'application/json' };
}

async function dhanPost(endpoint: string, payload: unknown): Promise<any> {
  await paceDhanRequest();
  const headers = authHeaders();
  const requestPayload = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? attachDhanClientId(payload as Record<string, unknown>, headers['client-id'])
    : payload;
  const response = await fetch(`${DHAN_BASE_URL}${endpoint}`, {
    method: 'POST', headers, body: JSON.stringify(requestPayload),
  });
  const body: any = await response.json().catch(() => null);
  if (!response.ok) {
    const message = body?.remarks || body?.message || body?.errorMessage || JSON.stringify(body || response.statusText);
    if (endpoint === '/charts/rollingoption' && body?.errorCode === 'DH-905') {
      throw new Error(
        `Dhan rejected rolling-option history with DH-905 (missing or invalid request input). ` +
        `Check the selected underlying, expiry, strike, option type, and session availability. No option backtest was calculated.`
      );
    }
    throw new Error(`Dhan ${endpoint} failed (HTTP ${response.status}${body?.errorCode ? `, ${body.errorCode}` : ''}): ${message}`);
  }
  if (body?.status === 'failure' || body?.status === 'failed') {
    throw new Error(`Dhan ${endpoint} failed: ${body?.remarks || body?.message || 'Request rejected.'}`);
  }
  return body;
}

export function attachDhanClientId(payload: Record<string, unknown>, clientId: string) {
  return { ...payload, dhanClientId: clientId };
}

function dhanOptionPost(endpoint: string, payload: unknown): Promise<any> {
  const scheduled = optionRequestQueue.then(async () => {
    const waitMs = Math.max(0, 3000 - (Date.now() - lastOptionRequestAt));
    if (waitMs) await new Promise((resolve) => setTimeout(resolve, waitMs));
    lastOptionRequestAt = Date.now();
    return dhanPost(endpoint, payload);
  });
  optionRequestQueue = scheduled.then(() => undefined, () => undefined);
  return scheduled;
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cell = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"' && line[i + 1] === '"' && quoted) { cell += '"'; i++; }
    else if (char === '"') quoted = !quoted;
    else if (char === ',' && !quoted) { cells.push(cell); cell = ''; }
    else cell += char;
  }
  cells.push(cell);
  return cells;
}

async function getScripMaster(): Promise<Record<string, string>[]> {
  if (cachedMaster && cachedMaster.expiresAt > Date.now()) return cachedMaster.records;
  if (!masterLoad) {
    masterLoad = (async () => {
      const controller = new AbortController();
      // Dhan's full instrument master is currently ~27 MB; allow cold starts
      // enough time to download and parse it on slower environments.
      const timeout = setTimeout(() => controller.abort(), 90000);
      try {
        const response = await fetch(SCRIP_MASTER_URL, { headers: { Accept: 'text/csv' }, signal: controller.signal });
        if (!response.ok) throw new Error(`Could not load Dhan's official instrument master (HTTP ${response.status}).`);
        const text = await response.text();
        const lines = text.split(/\r?\n/).filter(Boolean);
        if (lines.length < 2) throw new Error('Dhan returned an empty instrument master.');
        const headers = parseCsvLine(lines[0]).map((h) => h.trim().replace(/^\uFEFF/, ''));
        const records = lines.slice(1).map((line) => {
          const values = parseCsvLine(line);
          return Object.fromEntries(headers.map((header, index) => [header, values[index]?.trim() || '']));
        });
        cachedMaster = { records, expiresAt: Date.now() + 6 * 60 * 60 * 1000 };
        return records;
      } finally {
        clearTimeout(timeout);
        masterLoad = null;
      }
    })();
  }
  return masterLoad;
}

function normalizeSymbol(input: string): string {
  const symbol = input.toUpperCase().trim().replace(/\.(NS|BO)$/i, '');
  if (symbol === 'NIFTY50' || symbol === 'NIFTY 50') return 'NIFTY';
  if (symbol === 'NIFTYBANK' || symbol === 'NIFTY BANK') return 'BANKNIFTY';
  return symbol;
}

export async function resolveDhanInstrument(symbolInput: string): Promise<DhanInstrument> {
  const symbol = normalizeSymbol(symbolInput);
  const symbolAliases = symbol === 'TATAMOTORS' ? new Set([symbol, 'TMCV']) : new Set([symbol]);
  const records = await getScripMaster();
  const matches = records.filter((row) => {
    const exchange = row.SEM_EXM_EXCH_ID;
    const segment = row.SEM_SEGMENT;
    const instrumentName = row.SEM_INSTRUMENT_NAME;
    const rowSymbols = [row.SM_SYMBOL_NAME, row.SEM_TRADING_SYMBOL, row.SEM_CUSTOM_SYMBOL].map(normalizeSymbol);
    if (symbol === 'NIFTY' || symbol === 'BANKNIFTY' || symbol === 'FINNIFTY' || symbol === 'MIDCPNIFTY' || symbol === 'SENSEX') {
      return (segment === 'I' || instrumentName === 'INDEX') && rowSymbols.some((candidate) => symbolAliases.has(candidate));
    }
    return exchange === 'NSE' && segment === 'E' && instrumentName === 'EQUITY' &&
      rowSymbols.some((candidate) => symbolAliases.has(candidate));
  });
  const row = matches[0];
  if (!row) throw new Error(`Dhan instrument master has no exact ${symbol} spot instrument.`);
  const segmentCode = row.SEM_SEGMENT;
  const exchangeSegment = segmentCode === 'I' ? 'IDX_I' : row.SEM_EXM_EXCH_ID === 'BSE' ? 'BSE_EQ' : 'NSE_EQ';
  return {
    securityId: row.SEM_SMST_SECURITY_ID,
    exchange: row.SEM_EXM_EXCH_ID,
    exchangeSegment,
    instrument: segmentCode === 'I' ? 'INDEX' : 'EQUITY',
    symbol,
    display: row.SEM_CUSTOM_SYMBOL || row.SEM_TRADING_SYMBOL || symbol,
  };
}

function formatCandleTime(timestamp: number, interval: string): string {
  const date = new Date(timestamp);
  const datePart = date.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  if (interval === '1d' || interval === '1w') return datePart;
  const timePart = date.toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false });
  return `${datePart} ${timePart}`;
}

function candlesFromResponse(body: any, interval: string, contractSymbol?: string): Candle[] {
  const payload = body?.data && !Array.isArray(body.data) ? body.data : body;
  const times = payload?.timestamp || payload?.timestamps || [];
  const fields = ['open', 'high', 'low', 'close', 'volume'];
  if (!Array.isArray(times) || !fields.every((field) => Array.isArray(payload?.[field]))) {
    throw new Error('Dhan returned an invalid candle response (expected timestamp and OHLCV arrays).');
  }
  const count = Math.min(times.length, ...fields.map((field) => payload[field].length));
  const candles: Candle[] = [];
  for (let i = 0; i < count; i++) {
    const rawTs = Number(times[i]);
    const timestamp = rawTs < 100000000000 ? rawTs * 1000 : rawTs;
    const open = Number(payload.open[i]), high = Number(payload.high[i]);
    const low = Number(payload.low[i]), close = Number(payload.close[i]);
    if (![timestamp, open, high, low, close].every(Number.isFinite) || close <= 0) continue;
    candles.push({
      time: formatCandleTime(timestamp, interval), timestamp, open, high, low, close,
      volume: Number(payload.volume[i]) || 0,
      ...(contractSymbol ? { contractSymbol } : {}),
      ...(Number.isFinite(Number(payload.strike?.[i])) ? { strike: Number(payload.strike[i]) } : {}),
      ...(Number.isFinite(Number(payload.spot?.[i])) ? { underlyingSpot: Number(payload.spot[i]) } : {}),
      ...(Number.isFinite(Number(payload.iv?.[i])) ? { iv: Number(payload.iv[i]) } : {}),
      ...(Number.isFinite(Number(payload.oi?.[i])) ? { openInterest: Number(payload.oi[i]) } : {}),
    });
  }
  return candles.sort((a, b) => a.timestamp - b.timestamp);
}

export function dateChunks(from: string, to: string, daysPerChunk: number): Array<{ from: string; to: string }> {
  const chunks: Array<{ from: string; to: string }> = [];
  let cursor = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (cursor <= end) {
    const chunkEnd = new Date(Math.min(end.getTime(), cursor.getTime() + (daysPerChunk - 1) * 86400000));
    chunks.push({ from: cursor.toISOString().slice(0, 10), to: chunkEnd.toISOString().slice(0, 10) });
    cursor = new Date(chunkEnd.getTime() + 86400000);
  }
  return chunks;
}

export async function fetchDhanHistoricalCandles(
  symbol: string, interval: string, from: string, to: string
): Promise<Candle[]> {
  const instrument = await resolveDhanInstrument(symbol);
  const apiInterval = SUPPORTED_INTERVALS[interval];
  if (!apiInterval) throw new Error(`Dhan history does not support ${interval}.`);
  const intraday = interval !== '1d' && interval !== '1w';
  const chunks = dateChunks(from, to, intraday ? 30 : 365);
  const candles: Candle[] = [];
  for (const chunk of chunks) {
    const endpoint = intraday ? '/charts/intraday' : '/charts/historical';
    const payload = await dhanPost(endpoint, {
      securityId: instrument.securityId,
      exchangeSegment: instrument.exchangeSegment,
      instrument: instrument.instrument,
      ...(intraday ? { interval: apiInterval, oi: false } : { expiryCode: 0, oi: false }),
      fromDate: intraday ? `${chunk.from} 09:15:00` : chunk.from,
      toDate: intraday ? `${chunk.to} 15:30:00` : new Date(new Date(`${chunk.to}T00:00:00Z`).getTime() + 86400000).toISOString().slice(0, 10),
    });
    candles.push(...candlesFromResponse(payload, interval));
  }
  const unique = new Map(candles.map((candle) => [candle.timestamp, candle]));
  return [...unique.values()].sort((a, b) => a.timestamp - b.timestamp);
}

function dhanExpiry(leg: any): { expiryFlag: 'WEEK' | 'MONTH'; expiryCode: number } {
  const expiry = String(leg?.expiryType || leg?.expiry || 'CURRENT_WEEKLY').trim().toUpperCase();
  const monthly = expiry.includes('MONTH');
  const next = expiry.startsWith('NEXT_') || expiry === 'NEXT';
  // Rolling-option history uses 1=near/current, 2=next, 3=far; other Dhan
  // chart endpoints use a different 0-based expiry enum.
  const expiryCode = next ? 2 : 1;
  return { expiryFlag: monthly ? 'MONTH' : 'WEEK', expiryCode };
}

function dhanStrike(leg: any, maxOffset: number): string {
  const criterion = String(leg.strikeSelection || leg.strikeCriteria || 'ATM').toUpperCase();
  if (criterion === 'ATM') return 'ATM';
  if (criterion === 'STRIKE_TYPE') throw new Error('Select an explicit ATM, ITM, or OTM strike. Dhan rolling history does not infer absolute strike selection.');
  if (criterion === 'PREMIUM_CLOSEST' || criterion === 'DELTA_CLOSEST') {
    throw new Error(`Dhan rolling option history cannot select ${criterion} by historical premium/delta. Choose ATM, ITM, or OTM strike criteria; no premium proxy was used.`);
  }
  const type = String(leg.optionType || '').toUpperCase();
  const put = type === 'PE' || type === 'PUT';
  const itm = criterion.startsWith('ITM');
  const count = Math.max(1, Number(criterion.match(/\d+/)?.[0] || 1));
  if (count > maxOffset) throw new Error(`Dhan rolling option history supports a maximum ATM offset of ${maxOffset} for this instrument.`);
  const positiveOffset = (put && itm) || (!put && !itm);
  return `ATM${positiveOffset ? '+' : '-'}${count}`;
}

export function buildDhanRollingOptionRequest(params: {
  exchangeSegment: string; interval: string; securityId: number | string; instrument: string;
  expiry: { expiryFlag: 'WEEK' | 'MONTH'; expiryCode: number }; strike: string;
  optionType: 'CE' | 'PE'; fromDate: string; toDate: string;
}) {
  return {
    exchangeSegment: params.exchangeSegment,
    interval: Number(params.interval),
    securityId: String(params.securityId),
    instrument: params.instrument,
    expiryFlag: params.expiry.expiryFlag,
    // Rolling-options expiry codes are 1=near, 2=next, 3=far (unlike
    // the 0-based enum used by Dhan's other historical chart endpoints).
    expiryCode: Number(params.expiry.expiryCode),
    strike: params.strike,
    drvOptionType: params.optionType === 'CE' ? 'CALL' : 'PUT',
    requiredData: ['open', 'high', 'low', 'close', 'iv', 'volume', 'strike', 'oi', 'spot'],
    fromDate: params.fromDate,
    toDate: params.toDate,
  };
}

export async function fetchDhanExpiredOptionCandles(
  symbol: string, leg: any, from: string, to: string, interval: string, tradingDates: readonly string[]
): Promise<Candle[]> {
  const apiInterval = SUPPORTED_INTERVALS[interval];
  if (!apiInterval || apiInterval === 'day') throw new Error(`Dhan rolling option endpoint does not support ${interval} candles.`);
  const expiry = dhanExpiry(leg);
  const type = String(leg.optionType || '').toUpperCase();
  if (type !== 'CE' && type !== 'PE') throw new Error('Dhan expired option history requires a CE or PE leg.');
  const normalizedSymbol = normalizeSymbol(symbol);
  const isIndex = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX'].includes(normalizedSymbol);
  const strike = dhanStrike(leg, isIndex ? 10 : 3);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) {
    throw new Error('Select a valid F&O history date range. The start date must be on or before the end date.');
  }
  // Version the key because this cache now marks verified per-session reads;
  // older range-level records can have incomplete coverage from provider errors.
  const seriesKey = `DHAN_SESSION_V3:${normalizedSymbol}:${expiry.expiryFlag}:${expiry.expiryCode}:${strike}:${type}`;
  const cached = readFnoOptionSeries(seriesKey, interval, from, to);
  if (cached.covered) return cached.candles;
  const instrument = await resolveDhanInstrument(symbol);
  // Dhan's published endpoint allows 30 days per request, but the live API is
  // currently returning DH-905 for valid multi-day windows. Query only exchange
  // sessions from underlying candles so non-trading days are never requested.
  // Persist each day immediately; partial downloads can resume from the cache.
  const sessions = [...new Set(tradingDates)]
    .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= from && date <= to)
    .sort();
  const rangeStart = Date.parse(`${from}T00:00:00.000Z`);
  const rangeEnd = Date.parse(`${to}T23:59:59.999Z`);
  const candles: Candle[] = [];
  const sessionsPerBatch = 4;
  for (let start = 0; start < sessions.length; start += sessionsPerBatch) {
    const batch = sessions.slice(start, start + sessionsPerBatch);
    const candlesBySession = await Promise.all(batch.map(async (date) => {
      const cachedDay = readFnoOptionSeries(seriesKey, interval, date, date);
      if (cachedDay.covered) return cachedDay.candles;
      const payload = await dhanPost('/charts/rollingoption', buildDhanRollingOptionRequest({
        exchangeSegment: instrument.exchange === 'BSE' ? 'BSE_FNO' : 'NSE_FNO',
        interval: apiInterval,
        securityId: String(instrument.securityId),
        instrument: instrument.instrument === 'INDEX' ? 'OPTIDX' : 'OPTSTK',
        expiry, strike, optionType: type,
        fromDate: date,
        toDate: new Date(Date.parse(`${date}T00:00:00Z`) + 86400000).toISOString().slice(0, 10),
      }));
      const side = type === 'CE' ? 'ce' : 'pe';
      const sideData = payload?.data?.[side];
      const dayCandles = sideData
        ? candlesFromResponse(sideData, interval, seriesKey).filter((candle) =>
          candle.timestamp >= rangeStart && candle.timestamp <= rangeEnd &&
          candle.time.slice(0, 10) === date
        )
        : [];
      writeFnoOptionSeries(seriesKey, interval, date, date, dayCandles, 'dhan-api-v2');
      return dayCandles;
    }));
    candles.push(...candlesBySession.flat());
  }
  const unique = [...new Map(candles.map((candle) => [candle.timestamp, candle])).values()].sort((a, b) => a.timestamp - b.timestamp);
  writeFnoOptionSeries(seriesKey, interval, from, to, unique, 'dhan-api-v2');
  return unique;
}

export async function fetchDhanQuotes() {
  const resolved = await Promise.allSettled(Object.keys(INSTRUMENT_REGISTRY).map(async (symbol) => ({
    meta: INSTRUMENT_REGISTRY[symbol], instrument: await resolveDhanInstrument(symbol),
  })));
  const instruments = resolved.flatMap((item) => item.status === 'fulfilled' ? [item.value] : []);
  if (!instruments.length) throw new Error('Dhan instrument master could not resolve any configured quote symbols.');
  const grouped: Record<string, number[]> = {};
  for (const { instrument } of instruments) {
    (grouped[instrument.exchangeSegment] ||= []).push(Number(instrument.securityId));
  }
  const payload = await dhanPost('/marketfeed/ohlc', grouped);
  const data = payload?.data || {};
  return instruments.flatMap(({ meta, instrument }) => {
    const quote = data?.[instrument.exchangeSegment]?.[instrument.securityId];
    const ohlc = quote?.ohlc;
    const lastPrice = Number(quote?.last_price);
    const open = Number(ohlc?.open), high = Number(ohlc?.high), low = Number(ohlc?.low), prevClose = Number(ohlc?.close);
    if (![lastPrice, open, high, low, prevClose].every(Number.isFinite) || lastPrice <= 0 || open <= 0 || high <= 0 || low <= 0 || prevClose <= 0) return [];
    const change = Number((lastPrice - prevClose).toFixed(2));
    return [{
      symbol: instrument.symbol, name: meta.name, segment: meta.segment,
      lastPrice, change, changePercent: Number((change / (prevClose || 1) * 100).toFixed(2)),
      high, low, open, prevClose,
      volume: 'N/A', lotSize: meta.lotSize, strikeStep: meta.strikeStep,
      updatedAt: new Date().toISOString(), source: 'dhan-api-v2',
    }];
  });
}

export interface LiveOptionQuote {
  strike: number;
  optionType: 'CE' | 'PE';
  securityId: string;
  lastPrice: number;
  bid: number;
  ask: number;
  volume: number;
  openInterest: number;
  impliedVolatility: number;
  delta: number;
  gamma: number;
  theta: number;
  vega: number;
}

async function resolveOptionUnderlying(symbol: string) {
  const instrument = await resolveDhanInstrument(symbol);
  if (instrument.exchangeSegment !== 'IDX_I' && instrument.exchangeSegment !== 'NSE_EQ' && instrument.exchangeSegment !== 'BSE_EQ') {
    throw new Error(`Live option chain is not available for ${symbol}.`);
  }
  return instrument;
}

export async function fetchDhanOptionExpiries(symbol: string): Promise<string[]> {
  const instrument = await resolveOptionUnderlying(symbol);
  const payload = await dhanOptionPost('/optionchain/expirylist', {
    UnderlyingScrip: Number(instrument.securityId),
    UnderlyingSeg: instrument.exchangeSegment,
  });
  const dates: unknown = payload?.data;
  if (!Array.isArray(dates)) throw new Error('The market data service returned an invalid option expiry list.');
  return dates.filter((date): date is string => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date));
}

export async function fetchDhanOptionChain(symbol: string, expiry: string): Promise<{
  symbol: string; expiry: string; underlyingPrice: number; quotes: LiveOptionQuote[]; updatedAt: string;
}> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expiry) || !Number.isFinite(Date.parse(`${expiry}T00:00:00Z`))) {
    throw new Error('Select a valid option expiry date.');
  }
  const instrument = await resolveOptionUnderlying(symbol);
  const payload = await dhanOptionPost('/optionchain', {
    UnderlyingScrip: Number(instrument.securityId),
    UnderlyingSeg: instrument.exchangeSegment,
    Expiry: expiry,
  });
  const data = payload?.data;
  const underlyingPrice = Number(data?.last_price);
  if (!Number.isFinite(underlyingPrice) || underlyingPrice <= 0 || !data?.oc || typeof data.oc !== 'object') {
    throw new Error('The market data service returned an incomplete option chain.');
  }
  const quotes: LiveOptionQuote[] = [];
  for (const [strikeText, sides] of Object.entries(data.oc as Record<string, any>)) {
    const strike = Number(strikeText);
    if (!Number.isFinite(strike)) continue;
    for (const [side, type] of [['ce', 'CE'], ['pe', 'PE']] as const) {
      const option = sides?.[side];
      const lastPrice = Number(option?.last_price);
      if (!option || !Number.isFinite(lastPrice) || lastPrice <= 0) continue;
      const greeks = option.greeks || {};
      quotes.push({
        strike, optionType: type, securityId: String(option.security_id || ''), lastPrice,
        bid: Number(option.top_bid_price) || 0, ask: Number(option.top_ask_price) || 0,
        volume: Number(option.volume) || 0, openInterest: Number(option.oi) || 0,
        impliedVolatility: Number(option.implied_volatility) || 0,
        delta: Number(greeks.delta) || 0, gamma: Number(greeks.gamma) || 0,
        theta: Number(greeks.theta) || 0, vega: Number(greeks.vega) || 0,
      });
    }
  }
  return { symbol: instrument.symbol, expiry, underlyingPrice, quotes, updatedAt: new Date().toISOString() };
}

export async function testDhanHandshake() {
  const startedAt = Date.now();
  const current = session();
  if (!current) throw new Error('Dhan Client ID and Access Token are not configured.');
  const profileResponse = await fetch(`${DHAN_BASE_URL}/profile`, {
    headers: { 'access-token': current.accessToken, Accept: 'application/json' },
  });
  const profile: any = await profileResponse.json().catch(() => null);
  if (!profileResponse.ok) throw new Error(profile?.remarks || profile?.message || `Dhan profile check failed (HTTP ${profileResponse.status}).`);
  if (profile?.dataPlan && String(profile.dataPlan).toLowerCase() !== 'active') {
    throw new Error(`Dhan account data plan status is ${profile.dataPlan}. Subscribe to Data APIs to load quotes and history.`);
  }
  const instrument = await resolveDhanInstrument('NIFTY');
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const response = await dhanPost('/charts/intraday', {
    securityId: instrument.securityId, exchangeSegment: instrument.exchangeSegment,
    instrument: instrument.instrument, interval: '1', oi: false,
    fromDate: `${today} 09:15:00`, toDate: `${today} 15:30:00`,
  });
  const count = candlesFromResponse(response, '1m').length;
  return { success: true, latencyMs: Date.now() - startedAt, message: `Dhan account verified (${profile?.dataPlan || 'Data APIs'}); history endpoint responded with ${count} current-session candles.`, candles: count, status: getDhanSummary() };
}

