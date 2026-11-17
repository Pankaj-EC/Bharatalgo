import { test, describe } from 'node:test';
import assert from 'node:assert';
import {
  calculateEmaSeries,
  calculateRsiSeries,
  calculateSupertrendSeries,
  executeHistoricalBacktest,
  generateSimulationTimeline,
} from './backtestEngine';
import { Candle, Strategy } from '../types/trading';

describe('Historical Backtest Engine Tests', () => {
  test('calculateEmaSeries generates expected length and values', () => {
    const prices = [100, 102, 104, 106, 108, 110, 112, 114, 116, 118];
    const ema = calculateEmaSeries(prices, 3);
    assert.strictEqual(ema.length, prices.length);
    assert(ema[ema.length - 1] > 110, 'EMA should trend up with upward series');
  });

  test('calculateRsiSeries produces values between 0 and 100', () => {
    const prices = Array.from({ length: 30 }, (_, i) => 100 + (i % 2 === 0 ? 2 : -1));
    const rsi = calculateRsiSeries(prices, 14);
    assert.strictEqual(rsi.length, prices.length);
    for (const val of rsi) {
      assert(val >= 0 && val <= 100, `RSI ${val} out of bounds`);
    }
  });

  test('generateSimulationTimeline produces tick stream and metrics for backtesting', () => {
    const candles: Candle[] = [];
    let price = 24000;
    const baseTime = new Date('2021-01-01T09:15:00Z').getTime();

    for (let i = 0; i < 150; i++) {
      const delta = Math.sin(i / 10) * 150 + 10;
      const open = price;
      const close = price + delta;
      const high = Math.max(open, close) + 25;
      const low = Math.min(open, close) - 25;
      price = close;

      candles.push({
        time: new Date(baseTime + i * 86400000).toISOString().split('T')[0],
        timestamp: baseTime + i * 86400000,
        open,
        high,
        low,
        close,
        volume: 100000 + Math.random() * 50000,
      });
    }

    const testStrategy: Strategy = {
      id: 'test-strat',
      name: 'NIFTY 9/21 EMA Trend',
      description: 'Test trend following strategy',
      segment: 'EQUITY',
      symbol: 'NIFTY',
      timeframe: '1D',
      productType: 'CNC',
      indicators: [
        { type: 'EMA', period: 9 },
        { type: 'EMA', period: 21 },
      ],
      entryRules: [
        {
          id: 'e1',
          indicatorA: 'EMA_9',
          operator: 'CROSSES_ABOVE',
          indicatorB: 'EMA_21',
        },
      ],
      exitRules: [
        {
          id: 'x1',
          indicatorA: 'EMA_9',
          operator: 'CROSSES_BELOW',
          indicatorB: 'EMA_21',
        },
      ],
      stopLossPercent: 2.0,
      targetPercent: 5.0,
      equityShares: 25,
      createdAt: new Date().toISOString(),
    };

    const sim = generateSimulationTimeline(testStrategy, candles);
    assert.strictEqual(sim.ticks.length, candles.length, 'Simulation should generate tick for every candle');
    assert(sim.totalBars === 150, 'Total bars should match candle count');
    assert(sim.metrics.totalTrades >= 0, 'Metrics total trades should be non-negative');

    const metrics = executeHistoricalBacktest(testStrategy, candles);
    assert.strictEqual(metrics.totalTrades, sim.metrics.totalTrades, 'Wrapper metrics should match simulation metrics');
    assert.strictEqual(metrics.netProfit, sim.metrics.netProfit, 'Net profit should match');
  });
});

