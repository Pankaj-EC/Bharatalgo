import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { attachDhanClientId, buildDhanRollingOptionRequest, dateChunks } from './dhanService';

describe('Dhan rolling option request contract', () => {
  it('includes the client id in POST bodies, as required by the official SDK transport', () => {
    assert.deepEqual(attachDhanClientId({ securityId: '13' }, 'client-123'), {
      securityId: '13', dhanClientId: 'client-123',
    });
  });

  it('uses the rolling endpoint 1-based expiry enum and includes all supported fields', () => {
    const request = buildDhanRollingOptionRequest({
      exchangeSegment: 'NSE_FNO', interval: '5', securityId: 13, instrument: 'OPTIDX',
      expiry: { expiryFlag: 'WEEK', expiryCode: 1 }, strike: 'ATM+1', optionType: 'PE',
      fromDate: '2026-01-01', toDate: '2026-01-31',
    });
    assert.equal(request.interval, 5);
    assert.equal(request.securityId, '13');
    assert.equal(request.expiryCode, 1);
    assert.equal(request.expiryFlag, 'WEEK');
    assert.equal(request.drvOptionType, 'PUT');
    assert.deepEqual(request.requiredData, ['open', 'high', 'low', 'close', 'iv', 'volume', 'strike', 'oi', 'spot']);
    for (const key of ['exchangeSegment', 'interval', 'securityId', 'instrument', 'expiryFlag', 'expiryCode', 'strike', 'drvOptionType', 'requiredData', 'fromDate', 'toDate']) {
      assert.ok(Object.hasOwn(request, key), `missing ${key}`);
    }
  });

  it('preserves next monthly expiry code', () => {
    const request = buildDhanRollingOptionRequest({
      exchangeSegment: 'NSE_FNO', interval: '1', securityId: 13, instrument: 'OPTIDX',
      expiry: { expiryFlag: 'MONTH', expiryCode: 2 }, strike: 'ATM', optionType: 'CE',
      fromDate: '2026-01-01', toDate: '2026-01-02',
    });
    assert.equal(request.expiryCode, 2);
    assert.equal(request.drvOptionType, 'CALL');
  });

  it('splits date ranges into inclusive single-day windows without gaps', () => {
    assert.deepEqual(dateChunks('2026-11-10', '2026-11-12', 1), [
      { from: '2026-11-10', to: '2026-11-10' },
      { from: '2026-11-11', to: '2026-11-11' },
      { from: '2026-11-12', to: '2026-11-12' },
    ]);
  });
});
