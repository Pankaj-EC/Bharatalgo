import test from 'node:test';
import assert from 'node:assert/strict';
import { nearestNiftyAtm, parseHistoricalOptionTextLine } from './historicalOptionArchiveImporter';

test('parses the supplied contract/date/time/OHLCV historical text format', () => {
  assert.deepEqual(parseHistoricalOptionTextLine('CE 8700,2017/03/14,09:15,432.05,460,421,421,11700'), {
    optionType: 'CE', strike: 8700, tradingDate: '2017-03-14', time: '09:15',
    open: 432.05, high: 460, low: 421, close: 421, volume: 11700,
  });
  assert.deepEqual(parseHistoricalOptionTextLine('PE 8750,2017/03/14,09:18,360.9,360.9,360.9,360.9,75'), {
    optionType: 'PE', strike: 8750, tradingDate: '2017-03-14', time: '09:18',
    open: 360.9, high: 360.9, low: 360.9, close: 360.9, volume: 75,
  });
});

test('rejects malformed rows and impossible dates', () => {
  assert.equal(parseHistoricalOptionTextLine('CE 8700,2017/02/30,09:15,10,10,10,10,5'), null);
  assert.equal(parseHistoricalOptionTextLine('CE 8700,2017/03/14,09:15,10,10,10,10'), null);
});

test('maps NIFTY index prices to the nearest 50-point ATM strike', () => {
  assert.equal(nearestNiftyAtm(9087.5), 9100);
  assert.equal(nearestNiftyAtm(9074.9), 9050);
  assert.equal(nearestNiftyAtm(9100), 9100);
});
