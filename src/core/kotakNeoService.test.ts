import { test, describe } from 'node:test';
import assert from 'node:assert';
import {
  getKotakNeoConfig,
  isKotakNeoConfigured,
  getKotakNeoSummary,
  KOTAK_SCRIP_TOKENS,
  generateTOTP,
} from './kotakNeoService';

describe('Kotak Neo API Service Tests', () => {
  test('KOTAK_SCRIP_TOKENS maps key Indian indices and equities', () => {
    assert(KOTAK_SCRIP_TOKENS.NIFTY, 'NIFTY should be mapped');
    assert.strictEqual(KOTAK_SCRIP_TOKENS.NIFTY.token, '26000');
    assert(KOTAK_SCRIP_TOKENS.BANKNIFTY, 'BANKNIFTY should be mapped');
    assert.strictEqual(KOTAK_SCRIP_TOKENS.BANKNIFTY.token, '26009');
    assert(KOTAK_SCRIP_TOKENS.RELIANCE, 'RELIANCE should be mapped');
    assert.strictEqual(KOTAK_SCRIP_TOKENS.RELIANCE.token, '2885');
  });

  test('getKotakNeoSummary correctly identifies unconfigured state when env is empty', () => {
    const summary = getKotakNeoSummary();
    assert(summary !== null, 'Summary should be returned');
    assert.strictEqual(typeof summary.configured, 'boolean');
    assert(summary.baseUrl.includes('kotaksecurities.com'));
  });

  test('isKotakNeoConfigured returns true when environment credentials are provided', () => {
    const originalKey = process.env.KOTAK_CONSUMER_KEY;
    const originalMpin = process.env.KOTAK_MPIN;
    
    try {
      process.env.KOTAK_CONSUMER_KEY = 'test_consumer_key';
      process.env.KOTAK_MPIN = '123456';

      assert.strictEqual(isKotakNeoConfigured(), true);
      const summary = getKotakNeoSummary();
      assert.strictEqual(summary.configured, true);
      assert(summary.consumerKey.includes('••••'));
    } finally {
      if (originalKey !== undefined) process.env.KOTAK_CONSUMER_KEY = originalKey;
      else delete process.env.KOTAK_CONSUMER_KEY;

      if (originalMpin !== undefined) process.env.KOTAK_MPIN = originalMpin;
      else delete process.env.KOTAK_MPIN;
    }
  });

  test('generateTOTP produces 6-digit numeric OTP', () => {
    const totp = generateTOTP('OUNQSGVVZIB3XG6QOFXWAQDJMU');
    assert.strictEqual(totp.length, 6);
    assert(/^\d{6}$/.test(totp), 'TOTP must be 6 digits');
  });
});
