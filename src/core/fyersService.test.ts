import { test, describe } from 'node:test';
import assert from 'node:assert';
import {
  FYERS_SYMBOL_MAP,
  resolveFyersSymbol,
  mapFyersSymbolToCanonical,
  mapTimeframeToFyersResolution,
  buildFyersDateChunks,
  parseFyersCandlesResponse,
  isFyersConfigured,
  getFyersSummary,
  getFyersAuthHeader,
  computeFyersAppIdHash,
  buildFyersAuthUrl,
  extractFyersAuthCode,
  computeNextFyersExpiryIst,
  isFyersTokenExpired,
} from './fyersService';

describe('Fyers API v3 Service Tests', () => {
  test('FYERS_SYMBOL_MAP & resolveFyersSymbol map Indian indices and NSE equities', () => {
    assert.strictEqual(FYERS_SYMBOL_MAP.NIFTY, 'NSE:NIFTY50-INDEX');
    assert.strictEqual(FYERS_SYMBOL_MAP.BANKNIFTY, 'NSE:NIFTYBANK-INDEX');
    assert.strictEqual(FYERS_SYMBOL_MAP.FINNIFTY, 'NSE:FINNIFTY-INDEX');
    assert.strictEqual(FYERS_SYMBOL_MAP.SENSEX, 'BSE:SENSEX-INDEX');
    assert.strictEqual(FYERS_SYMBOL_MAP.RELIANCE, 'NSE:RELIANCE-EQ');

    assert.strictEqual(resolveFyersSymbol('nifty'), 'NSE:NIFTY50-INDEX');
    assert.strictEqual(resolveFyersSymbol('SBIN'), 'NSE:SBIN-EQ');
    assert.strictEqual(mapFyersSymbolToCanonical('NSE:NIFTY50-INDEX'), 'NIFTY');
    assert.strictEqual(mapFyersSymbolToCanonical('BSE:SENSEX-INDEX'), 'SENSEX');
    assert.strictEqual(mapFyersSymbolToCanonical('NSE:RELIANCE-EQ'), 'RELIANCE');
  });

  test('mapTimeframeToFyersResolution converts app timeframes to Fyers resolutions', () => {
    assert.strictEqual(mapTimeframeToFyersResolution('1m'), '1');
    assert.strictEqual(mapTimeframeToFyersResolution('5m'), '5');
    assert.strictEqual(mapTimeframeToFyersResolution('15m'), '15');
    assert.strictEqual(mapTimeframeToFyersResolution('30m'), '30');
    assert.strictEqual(mapTimeframeToFyersResolution('1h'), '60');
    assert.strictEqual(mapTimeframeToFyersResolution('4h'), '240');
    assert.strictEqual(mapTimeframeToFyersResolution('1d'), 'D');
    assert.strictEqual(mapTimeframeToFyersResolution('1w'), 'W');
  });

  test('buildFyersDateChunks respects Fyers per-request window limits', () => {
    const fixedNow = new Date('2026-11-10T10:00:00Z').getTime();

    // 5 years daily requires multiple <= 360-day chunks
    const daily5y = buildFyersDateChunks('5y', '1d', fixedNow);
    assert(daily5y.length >= 5, '5y daily should split into >= 5 chunks');
    for (const chunk of daily5y) {
      const spanDays = (chunk.rangeToSec - chunk.rangeFromSec) / 86400;
      assert(spanDays <= 366, `Daily chunk span (${spanDays}) must not exceed 366 days`);
      assert(chunk.rangeToSec > chunk.rangeFromSec);
    }

    // 1 year hourly requires multiple <= 90-day chunks
    const hourly1y = buildFyersDateChunks('1y', '1h', fixedNow);
    assert(hourly1y.length >= 4, '1y hourly should split into >= 4 chunks');
    for (const chunk of hourly1y) {
      const spanDays = (chunk.rangeToSec - chunk.rangeFromSec) / 86400;
      assert(spanDays <= 100, `Intraday chunk span (${spanDays}) must not exceed 100 days`);
    }
  });

  test('parseFyersCandlesResponse parses, deduplicates, and sorts Fyers candles', () => {
    const raw = [
      [1730000000, 24500.125, 24610.5, 24480.2, 24590.889, 120000],
      [1729913600, 24400.0, 24520.0, 24390.0, 24500.0, 95000],
      [1730000000, 24500.125, 24610.5, 24480.2, 24590.889, 120000], // duplicate
      ['invalid'],
    ];

    const parsed = parseFyersCandlesResponse(raw, '1d');
    assert.strictEqual(parsed.length, 2, 'Should deduplicate identical timestamps and skip malformed rows');
    assert(parsed[0].timestamp < parsed[1].timestamp, 'Should be sorted chronologically');
    assert.strictEqual(parsed[1].open, 24500.13);
    assert.strictEqual(parsed[1].close, 24590.89);
    assert.strictEqual(parsed[1].volume, 120000);
  });

  test('extractFyersAuthCode handles full Fyers redirect URLs and raw auth codes', () => {
    const redirectUrl =
      'https://trade.fyers.in/api-login/redirect-uri/index.html?s=ok&code=200&auth_code=eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.payload.sig&state=algotrade_in';
    assert.strictEqual(
      extractFyersAuthCode(redirectUrl),
      'eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.payload.sig'
    );
    assert.strictEqual(
      extractFyersAuthCode('?s=ok&code=200&auth_code=MY_RAW_CODE_123&state=xyz'),
      'MY_RAW_CODE_123'
    );
    assert.strictEqual(extractFyersAuthCode('  eyJrawAuthCodeOnly  '), 'eyJrawAuthCodeOnly');
    assert.strictEqual(extractFyersAuthCode(''), '');
  });

  test('computeNextFyersExpiryIst calculates daily 06:30 AM IST reset boundary accurately', () => {
    // 2026-11-14 08:45 AM IST = 2026-11-14T03:15:00Z -> expires 2026-11-15 06:30 AM IST (01:00:00Z)
    const afterResetMs = new Date('2026-11-14T03:15:00Z').getTime();
    const expAfter = computeNextFyersExpiryIst(afterResetMs);
    assert.strictEqual(expAfter.toISOString(), '2026-11-15T01:00:00.000Z');
    assert.strictEqual(isFyersTokenExpired({ expiresAtIso: expAfter.toISOString() }, afterResetMs), false);
    assert.strictEqual(
      isFyersTokenExpired({ expiresAtIso: expAfter.toISOString() }, new Date('2026-11-15T01:01:00Z').getTime()),
      true
    );

    // 2026-11-14 05:15 AM IST = 2026-11-13T23:45:00Z -> expires same day 2026-11-14 06:30 AM IST (01:00:00Z)
    const beforeResetMs = new Date('2026-11-13T23:45:00Z').getTime();
    const expBefore = computeNextFyersExpiryIst(beforeResetMs);
    assert.strictEqual(expBefore.toISOString(), '2026-11-14T01:00:00.000Z');
  });

  test('isFyersConfigured & getFyersSummary mask credentials and validate auth header', () => {
    const origAppId = process.env.FYERS_APP_ID;
    const origSecret = process.env.FYERS_SECRET_KEY;
    const origToken = process.env.FYERS_ACCESS_TOKEN;

    try {
      delete process.env.FYERS_APP_ID;
      delete process.env.FYERS_ACCESS_TOKEN;
      assert.strictEqual(isFyersConfigured(), false);

      process.env.FYERS_APP_ID = 'TESTAPP123-100';
      process.env.FYERS_SECRET_KEY = 'MYSECRETKEY99';
      process.env.FYERS_ACCESS_TOKEN = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.sampletoken';

      assert.strictEqual(isFyersConfigured(), true);
      assert.strictEqual(
        getFyersAuthHeader(),
        'TESTAPP123-100:eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.sampletoken'
      );

      const summary = getFyersSummary();
      assert.strictEqual(summary.configured, true);
      assert.strictEqual(summary.secretConfigured, true);
      assert(summary.appId.includes('••••'));
      assert(summary.accessToken.includes('••••'));
      assert(summary.authUrl && summary.authUrl.includes('generate-authcode'));

      const hash = computeFyersAppIdHash('TESTAPP123-100', 'MYSECRETKEY99');
      assert.strictEqual(hash.length, 64);

      const authUrl = buildFyersAuthUrl('state123');
      assert(authUrl && authUrl.includes('client_id=TESTAPP123-100'));
      assert(authUrl && authUrl.includes('state=state123'));
    } finally {
      if (origAppId !== undefined) process.env.FYERS_APP_ID = origAppId;
      else delete process.env.FYERS_APP_ID;

      if (origSecret !== undefined) process.env.FYERS_SECRET_KEY = origSecret;
      else delete process.env.FYERS_SECRET_KEY;

      if (origToken !== undefined) process.env.FYERS_ACCESS_TOKEN = origToken;
      else delete process.env.FYERS_ACCESS_TOKEN;
    }
  });
});
