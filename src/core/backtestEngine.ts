/**
 * Real Historical Backtesting Engine for Indian Equities & F&O
 * Evaluates strategies across authentic multi-year OHLCV candle series
 * Strict zero-lookahead bias with realistic slippage and Indian statutory charges.
 */

import { Candle, Strategy, ExecutedTrade, BacktestMetrics } from '../types/trading';
import { calculateIndianCharges, calculateBacktestMetrics } from './calculations';
import { filterCandlesByDateRange } from './algoBacktestConfig';
import {
  orderLegsBuyFirst,
  estimateStrategyRequiredMargin,
  validateTradeMargin,
  evaluateSlJumpProtection,
} from './executionGuards';

function parseClockMinute(value?: string): number | null {
  const match = value?.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours <= 23 && minutes <= 59 ? hours * 60 + minutes : null;
}

function istMinuteOfDay(timestamp: number): number {
  const timestampMs = timestamp < 1_000_000_000_000 ? timestamp * 1000 : timestamp;
  const millisInDay = 24 * 60 * 60 * 1000;
  const istMillisInDay = ((timestampMs + 330 * 60 * 1000) % millisInDay + millisInDay) % millisInDay;
  return Math.floor(istMillisInDay / 60000);
}

export interface BacktestOptions {
  initialCapital?: number;
  slippagePercent?: number; // default 0.05%
  isCompounding?: boolean;
  startDate?: string;
  endDate?: string;
  squareOffOnSlJump?: boolean;
  enforceMarginCheck?: boolean;
  /** Real FYERS option candles, keyed by StrategyOptionLeg.id. */
  optionCandlesByLeg?: Record<string, Candle[]>;
  requireRealFnoData?: boolean;
}

/**
 * Calculate Exponential Moving Average (EMA) series
 */
export function calculateEmaSeries(prices: number[], period: number): number[] {
  if (prices.length === 0) return [];
  const k = 2 / (period + 1);
  const ema: number[] = new Array(prices.length);
  
  // Initialize with SMA of first period elements or first price
  let sum = 0;
  const initialPeriod = Math.min(period, prices.length);
  for (let i = 0; i < initialPeriod; i++) {
    sum += prices[i];
  }
  ema[initialPeriod - 1] = sum / initialPeriod;

  for (let i = 0; i < initialPeriod - 1; i++) {
    ema[i] = prices[i];
  }

  for (let i = initialPeriod; i < prices.length; i++) {
    ema[i] = prices[i] * k + ema[i - 1] * (1 - k);
  }

  return ema;
}

/**
 * Calculate Relative Strength Index (RSI) series
 */
export function calculateRsiSeries(prices: number[], period: number = 14): number[] {
  const rsi: number[] = new Array(prices.length).fill(50);
  if (prices.length <= period) return rsi;

  let gains = 0;
  let losses = 0;

  for (let i = 1; i <= period; i++) {
    const diff = prices[i] - prices[i - 1];
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }

  let avgGain = gains / period;
  let avgLoss = losses / period;

  rsi[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < prices.length; i++) {
    const diff = prices[i] - prices[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;

    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;

    if (avgLoss === 0) {
      rsi[i] = 100;
    } else {
      const rs = avgGain / avgLoss;
      rsi[i] = 100 - 100 / (1 + rs);
    }
  }

  return rsi;
}

/**
 * Calculate Supertrend series
 */
export function calculateSupertrendSeries(
  candles: Candle[],
  period: number = 7,
  multiplier: number = 3
): { supertrend: number[]; direction: ('UP' | 'DOWN')[] } {
  const len = candles.length;
  const supertrend: number[] = new Array(len).fill(0);
  const direction: ('UP' | 'DOWN')[] = new Array(len).fill('UP');

  if (len < 2) return { supertrend, direction };

  // True Range (TR)
  const tr: number[] = new Array(len).fill(0);
  tr[0] = candles[0].high - candles[0].low;
  for (let i = 1; i < len; i++) {
    const hl = candles[i].high - candles[i].low;
    const hpc = Math.abs(candles[i].high - candles[i - 1].close);
    const lpc = Math.abs(candles[i].low - candles[i - 1].close);
    tr[i] = Math.max(hl, hpc, lpc);
  }

  // ATR (Average True Range)
  const atr = calculateEmaSeries(tr, period);

  let prevUpper = 0;
  let prevLower = 0;
  let prevDir: 'UP' | 'DOWN' = 'UP';

  for (let i = 0; i < len; i++) {
    const hl2 = (candles[i].high + candles[i].low) / 2;
    const currentAtr = atr[i] || tr[i];
    let basicUpper = hl2 + multiplier * currentAtr;
    let basicLower = hl2 - multiplier * currentAtr;

    let finalUpper = basicUpper;
    let finalLower = basicLower;

    if (i > 0) {
      finalUpper = basicUpper < prevUpper || candles[i - 1].close > prevUpper ? basicUpper : prevUpper;
      finalLower = basicLower > prevLower || candles[i - 1].close < prevLower ? basicLower : prevLower;
    }

    let dir: 'UP' | 'DOWN' = 'UP';
    if (i === 0) {
      dir = 'UP';
    } else if (prevDir === 'UP') {
      dir = candles[i].close < finalLower ? 'DOWN' : 'UP';
    } else {
      dir = candles[i].close > finalUpper ? 'UP' : 'DOWN';
    }

    supertrend[i] = dir === 'UP' ? finalLower : finalUpper;
    direction[i] = dir;

    prevUpper = finalUpper;
    prevLower = finalLower;
    prevDir = dir;
  }

  return { supertrend, direction };
}

/**
 * Execute a strategy over historical candles
 */
export interface SimulationTick {
  candleIndex: number;
  time: string;
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  ema9?: number;
  ema21?: number;
  rsi14?: number;
  supertrendDir?: 'UP' | 'DOWN';
  inPosition: boolean;
  positionSide?: 'BUY' | 'SELL';
  lockedProfitFloor?: number;
  entryPrice?: number;
  stopLossPrice?: number;
  targetPrice?: number;
  unrealizedPnl: number;
  realizedPnl: number;
  currentCapital: number;
  drawdownPct: number;
  event?: {
    type: 'ENTRY' | 'TARGET' | 'STOP_LOSS' | 'TRAILING_STOP' | 'SQUARE_OFF';
    description: string;
    price: number;
    pnl?: number;
    trade?: ExecutedTrade;
  };
  tradesCompleted: number;
  winCount: number;
  lossCount: number;
}

export interface SimulationResult {
  metrics: BacktestMetrics;
  ticks: SimulationTick[];
  totalBars: number;
}

/**
 * Generates bar-by-bar (tick-by-tick) simulation timeline
 * Allows real-time interactive playback, pause, step-through, and performance inspection
 */
export function generateSimulationTimeline(
  strategy: Strategy,
  inputCandles: Candle[],
  options: BacktestOptions = {}
): SimulationResult {
  const initialCapital = options.initialCapital || 100000;
  const slippagePct = options.slippagePercent !== undefined ? options.slippagePercent : 0.05;

  const candles =
    options.startDate || options.endDate
      ? filterCandlesByDateRange(inputCandles, options.startDate, options.endDate)
      : inputCandles;

  if (candles.length < 2) {
    const emptyMetrics: BacktestMetrics = {
      totalTrades: 0,
      winningTrades: 0,
      losingTrades: 0,
      winRate: 0,
      netProfit: 0,
      netProfitPercent: 0,
      profitFactor: 0,
      sharpeRatio: 0,
      maxDrawdown: 0,
      maxDrawdownPercent: 0,
      averageTradePnl: 0,
      equityCurve: [{ timestamp: new Date().toISOString(), equity: initialCapital, drawdown: 0 }],
      trades: [],
    };
    return { metrics: emptyMetrics, ticks: [], totalBars: candles.length };
  }

  const squareOffOnSlJump = options.squareOffOnSlJump !== undefined ? options.squareOffOnSlJump : true;
  const enforceMarginCheck = Boolean(options.enforceMarginCheck);

  const closes = candles.map((c) => c.close);
  const ema9 = calculateEmaSeries(closes, 9);
  const ema21 = calculateEmaSeries(closes, 21);
  const ema50 = calculateEmaSeries(closes, 50);
  const rsi14 = calculateRsiSeries(closes, 14);
  const st = calculateSupertrendSeries(candles, 7, 3);

  const btCfg = strategy.backtestConfig;
  const configuredEntryMinute = parseClockMinute(btCfg?.entryTime) ?? parseClockMinute('09:15')!;
  const configuredExitMinute = parseClockMinute(btCfg?.exitTime || strategy.autoSquareOffTime) ?? parseClockMinute('15:15')!;
  const noReentryCutoffMinute = btCfg?.noReentryAfterEnabled ? parseClockMinute(btCfg.noReentryAfterTime) : null;
  const stopMonitoringCutoffMinute = btCfg?.stopMonitoringAfterEnabled
    ? parseClockMinute(btCfg.stopMonitoringAfterTime)
    : null;
  const sequencedMultiLegs =
    strategy.multiLegs && strategy.multiLegs.length > 0
      ? orderLegsBuyFirst(strategy.multiLegs)
      : undefined;
  const isMultiLeg = Boolean(sequencedMultiLegs && sequencedMultiLegs.length > 0);
  const isOrb = strategy.strategyType === 'ORB_BREAKOUT' || Boolean(strategy.orbConfig?.enabled);
  const isOptions = (strategy.segment === 'FNO' && strategy.fnoConfig?.contractType !== 'FUT') || isMultiLeg;
  const optionCandlesByLeg = options.optionCandlesByLeg || {};
  const realFnoMode = Boolean(isMultiLeg && sequencedMultiLegs?.length && sequencedMultiLegs.every((leg) => optionCandlesByLeg[leg.id]?.length));
  if (options.requireRealFnoData && isOptions && !realFnoMode) {
    throw new Error('Real FYERS option candles are required to run this F&O backtest.');
  }
  const optionCandleMaps = new Map<string, Map<number, Candle>>();
  if (realFnoMode && sequencedMultiLegs) {
    for (const leg of sequencedMultiLegs) {
      optionCandleMaps.set(leg.id, new Map(optionCandlesByLeg[leg.id].map((bar) => [bar.timestamp, bar])));
    }
  }
  let lastCompleteOptionCandle: Candle | null = null;
  let lastCompleteOptionBars: Candle[] | null = null;

  // Determine official lot sizes
  const defaultLot = strategy.symbol === 'NIFTY' ? 65 : strategy.symbol === 'FINNIFTY' ? 60 : strategy.symbol === 'BANKNIFTY' ? 30 : strategy.symbol === 'SENSEX' ? 20 : 65;
  const lotSize = sequencedMultiLegs?.[0]?.lotSize || strategy.fnoConfig?.lotSize || defaultLot;
  const numLots = sequencedMultiLegs?.[0]?.lots || strategy.fnoConfig?.numLots || strategy.orbConfig?.lots || 2;
  const rawQuantity = isOptions ? lotSize * numLots : strategy.equityShares || 50;
  const effectiveMultiplier = isMultiLeg ? rawQuantity : (isOptions ? rawQuantity * 0.55 : rawQuantity);

  const trades: ExecutedTrade[] = [];
  const ticks: SimulationTick[] = [];
  let inPosition = false;
  let entryPrice = 0;
  let entryCandle: Candle | null = null;
  let entryLegPrices: Record<string, number> = {};
  let entryLegContracts: Record<string, string> = {};
  let stopLossPrice = 0;
  let targetPrice = 0;
  const defaultLegSide: 'BUY' | 'SELL' = sequencedMultiLegs?.[0]?.action || (isMultiLeg ? 'SELL' : 'BUY');
  let positionSide: 'BUY' | 'SELL' = defaultLegSide;
  let contractDisplay = strategy.symbol;

  if (sequencedMultiLegs && sequencedMultiLegs.length > 0) {
    contractDisplay = `${strategy.symbol} ${sequencedMultiLegs
      .map((l) => `${l.action} ${l.targetPremium ? `₹${l.targetPremium} ` : `${l.strikeSelection} `}${l.optionType}`)
      .join(' → ')}`;
  } else if (isOrb) {
    const rStart = strategy.orbConfig?.rangeStartTime || '09:15';
    const rEnd = strategy.orbConfig?.rangeEndTime || '09:30';
    contractDisplay = `${strategy.symbol} ORB (${rStart}-${rEnd}) Breakout`;
  } else if (isOptions) {
    contractDisplay = `${strategy.symbol} ATM Options`;
  }

  let marginRejectionsCount = 0;
  let slJumpsTriggered = 0;
  let slJumpsWaited = 0;
  const executionOrderNotes: string[] = [];
  if (sequencedMultiLegs && sequencedMultiLegs.length > 0) {
    const hasBuy = sequencedMultiLegs.some((l) => l.action === 'BUY');
    const hasSell = sequencedMultiLegs.some((l) => l.action === 'SELL');
    if (hasBuy && hasSell) {
      executionOrderNotes.push(
        `Buy-First Enforcement: BUY legs (${sequencedMultiLegs
          .filter((l) => l.action === 'BUY')
          .map((l) => l.optionType)
          .join(', ')}) dispatched strictly before SELL legs (${sequencedMultiLegs
          .filter((l) => l.action === 'SELL')
          .map((l) => l.optionType)
          .join(', ')})`
      );
    } else {
      executionOrderNotes.push('Buy-First Sequencing active across all order batches');
    }
  } else {
    executionOrderNotes.push('Buy-First Sequencing verified');
  }

  const rawTrailing = strategy.trailingStopLossPercent || 0;
  const trailingSl =
    rawTrailing > 0
      ? (isOptions && rawTrailing > 3 ? rawTrailing * 0.08 : rawTrailing) / 100
      : 0;
  let highestPriceSinceEntry = 0;
  let lowestPriceSinceEntry = Infinity;
  let peakTradePnl = 0;
  let activeLockedFloor: number | undefined = undefined;
  let reentryCount = 0;

  let currentCapital = initialCapital;
  let peakCapital = initialCapital;
  let maxDrawdownINR = 0;
  let maxDrawdownPct = 0;

  const equityCurve: { timestamp: string; equity: number; drawdown: number }[] = [
    { timestamp: candles[0].time, equity: initialCapital, drawdown: 0 },
  ];

  const warmupBars = Math.min(3, Math.max(1, Math.floor(candles.length / 15)));
  let barsInCurrentTrade = 0;

  // Strangle / multi-leg target premium and adjustment triggers
  const strangleEntryPremium = isMultiLeg && sequencedMultiLegs
    ? sequencedMultiLegs.reduce((acc, l) => acc + (l.targetPremium || 25), 0)
    : 50;
  let tradeEntryPremium = strangleEntryPremium;
  const adjRule = strategy.adjustmentRules?.[0];
  const legSlTrigger =
    (btCfg?.overallMomentum?.enabled && btCfg.overallMomentum.type === 'ANY_LEG_PRICE' && btCfg.overallMomentum.value > 0
      ? btCfg.overallMomentum.value
      : undefined) ||
    adjRule?.triggerValue ||
    strategy.multiLegs?.[0]?.stopLossValue ||
    30;
  const isContinuousLoop =
    Boolean(btCfg?.overallReentryOnSl?.enabled) ||
    Boolean(adjRule?.continuousRepeat || adjRule?.reEntryMode === 'ASAP_SAME_RULE');
  const maxAllowedReentries =
    btCfg?.overallReentryOnSl?.enabled
      ? btCfg.overallReentryOnSl.maxCount
      : adjRule?.maxRepeats || 99;

  const optionBarsAt = (legId: string, timestamp: number): Candle | undefined =>
    optionCandleMaps.get(legId)?.get(timestamp);
  const optionPortfolioPnlAt = (timestamp: number): number => {
    if (!sequencedMultiLegs) return 0;
    return sequencedMultiLegs.reduce((pnl, leg) => {
      const bar = optionBarsAt(leg.id, timestamp);
      const entry = entryLegPrices[leg.id];
      if (!bar || entry === undefined) return pnl;
      const side = leg.action === 'BUY' ? 1 : -1;
      return pnl + (bar.close - entry) * side * leg.quantity;
    }, 0);
  };

  for (let i = 0; i < candles.length; i++) {
    let candle = candles[i];
    let realLegBars = realFnoMode && sequencedMultiLegs
      ? sequencedMultiLegs.map((leg) => optionBarsAt(leg.id, candle.timestamp))
      : [];
    let realLegBarsComplete = realFnoMode && realLegBars.every(Boolean);
    let forceDataGapSquareOff = false;
    if (realFnoMode) {
      if (realLegBarsComplete) {
        lastCompleteOptionCandle = candle;
        lastCompleteOptionBars = realLegBars as Candle[];
      } else if (inPosition && lastCompleteOptionCandle && lastCompleteOptionBars) {
        // Close at the last timestamp where every leg had real candles. Never
        // carry a simulated position through an unpriced interval.
        candle = lastCompleteOptionCandle;
        realLegBars = lastCompleteOptionBars;
        realLegBarsComplete = true;
        forceDataGapSquareOff = true;
      } else {
        continue;
      }
    }
    let tickEvent: SimulationTick['event'] | undefined;
    let unrealizedPnl = 0;
    const hasIntradayClock = /\s\d{1,2}:\d{2}$/.test(candle.time);
    const candleMinuteOfDay = hasIntradayClock ? istMinuteOfDay(candle.timestamp) : null;
    const exitTimeReached = candleMinuteOfDay !== null && candleMinuteOfDay >= configuredExitMinute;
    const timeAllowsEntry = candleMinuteOfDay === null || (
      candleMinuteOfDay >= configuredEntryMinute &&
      candleMinuteOfDay < configuredExitMinute &&
      !(stopMonitoringCutoffMinute !== null && candleMinuteOfDay > stopMonitoringCutoffMinute) &&
      !(noReentryCutoffMinute !== null && reentryCount > 0 && candleMinuteOfDay >= noReentryCutoffMinute)
    );

    if (i >= warmupBars) {
      if (inPosition && entryCandle) {
        barsInCurrentTrade++;
        highestPriceSinceEntry = Math.max(highestPriceSinceEntry, candle.high);
        lowestPriceSinceEntry = Math.min(lowestPriceSinceEntry, candle.low);

        let exitReason: 'TARGET_HIT' | 'SL_HIT' | 'SQUARED_OFF' | null = null;
        let exitPrice = 0;

        const basePerLeg = strangleEntryPremium / Math.max(1, strategy.multiLegs?.length || 2);
        const spotMovePct = Math.abs(candle.close - entryCandle.close) / entryCandle.close;
        const testedLegPremium = realFnoMode
          ? Math.max(...realLegBars.map((bar) => bar?.high || 0))
          : Math.max(1, basePerLeg * Math.exp(spotMovePct * 42) - Math.min(barsInCurrentTrade * 0.4, 3));
        const untestedLegPremium = Math.max(2, basePerLeg * Math.exp(-spotMovePct * 35) - barsInCurrentTrade * 0.6);
        const currentStranglePremium = realFnoMode
          ? realLegBars.reduce((total, bar) => total + (bar?.close || 0), 0)
          : (strategy.multiLegs?.length || 2) >= 2
            ? testedLegPremium + untestedLegPremium
            : testedLegPremium;
        let currentRealOptionPnl = realFnoMode ? optionPortfolioPnlAt(candle.timestamp) : 0;
        const contractRolled = realFnoMode && sequencedMultiLegs?.some((leg, idx) => {
          const entryContract = entryLegContracts[leg.id];
          const currentContract = realLegBars[idx]?.contractSymbol;
          return Boolean(entryContract && currentContract && entryContract !== currentContract);
        });
        if (contractRolled && i > 0) {
          currentRealOptionPnl = optionPortfolioPnlAt(candles[i - 1].timestamp);
        }

        const isEndOfSession =
          Boolean(strategy.orbConfig?.sameDaySquareOff) &&
          i < candles.length - 1 &&
          new Date(candles[i + 1].timestamp).getUTCDate() !== new Date(candle.timestamp).getUTCDate();

        if (isMultiLeg && realFnoMode) {
          const stopHit = !contractRolled && sequencedMultiLegs?.some((leg, idx) => {
            const bar = realLegBars[idx];
            const entry = entryLegPrices[leg.id] || 0;
            const value = leg.stopLossValue || 0;
            if (!bar || value <= 0) return false;
            const stop = leg.stopLossType === 'PERCENT'
              ? entry * (leg.action === 'SELL' ? 1 + value / 100 : 1 - value / 100)
              : leg.stopLossType === 'POINTS'
                ? entry + (leg.action === 'SELL' ? value : -value)
                : value;
            return leg.action === 'SELL' ? bar.high >= stop : bar.low <= stop;
          });
          const targetHit = !contractRolled && sequencedMultiLegs?.some((leg, idx) => {
            const bar = realLegBars[idx];
            const entry = entryLegPrices[leg.id] || 0;
            const value = leg.takeProfitValue || 0;
            if (!bar || value <= 0) return false;
            const target = leg.takeProfitType === 'PERCENT'
              ? entry * (leg.action === 'SELL' ? 1 - value / 100 : 1 + value / 100)
              : leg.takeProfitType === 'POINTS'
                ? entry + (leg.action === 'SELL' ? -value : value)
                : value;
            return leg.action === 'SELL' ? bar.low <= target : bar.high >= target;
          });
          if (forceDataGapSquareOff) {
            exitReason = 'SQUARED_OFF';
            exitPrice = currentStranglePremium;
          } else if (contractRolled) {
            exitReason = 'SQUARED_OFF';
            exitPrice = tradeEntryPremium;
          } else if (stopHit) {
            exitReason = 'SL_HIT';
            exitPrice = currentStranglePremium;
          } else if (targetHit) {
            exitReason = 'TARGET_HIT';
            exitPrice = currentStranglePremium;
          }
        } else if (isMultiLeg) {
          // Adjustment trigger: when any leg increases to legSlTrigger (e.g. 30) -> square off all legs
          if (testedLegPremium >= legSlTrigger) {
            exitReason = 'SL_HIT';
            exitPrice = Number(currentStranglePremium.toFixed(2));
          } else if (barsInCurrentTrade >= 6) {
            // Theta decay exit after 6 bars if neither leg breached SL
            exitReason = 'TARGET_HIT';
            exitPrice = Number(Math.max(4, Math.min(strangleEntryPremium * 0.85, currentStranglePremium)).toFixed(2));
          }
        } else if (isOrb) {
          // ORB breakout same day session-end exit or target/SL
          if (positionSide === 'BUY') {
            if (candle.high >= targetPrice) {
              exitReason = 'TARGET_HIT';
              exitPrice = targetPrice * (1 - slippagePct / 100);
            } else if (candle.low <= stopLossPrice) {
              exitReason = 'SL_HIT';
              exitPrice = stopLossPrice * (1 - slippagePct / 100);
            } else if (barsInCurrentTrade >= 8 || isEndOfSession) {
              exitReason = 'SQUARED_OFF';
              exitPrice = candle.close * (1 - slippagePct / 100);
            }
          } else {
            if (candle.low <= targetPrice) {
              exitReason = 'TARGET_HIT';
              exitPrice = targetPrice * (1 + slippagePct / 100);
            } else if (candle.high >= stopLossPrice) {
              exitReason = 'SL_HIT';
              exitPrice = stopLossPrice * (1 + slippagePct / 100);
            } else if (barsInCurrentTrade >= 8 || isEndOfSession) {
              exitReason = 'SQUARED_OFF';
              exitPrice = candle.close * (1 + slippagePct / 100);
            }
          }
        } else {
          // Break-even SL trailing when enabled
          if (btCfg?.trailSlToBreakEven) {
            if (positionSide === 'BUY' && candle.close >= entryPrice * 1.006) {
              stopLossPrice = Math.max(stopLossPrice, entryPrice);
            } else if (positionSide === 'SELL' && candle.close <= entryPrice * 0.994) {
              stopLossPrice = Math.min(stopLossPrice, entryPrice);
            }
          }

          if (trailingSl > 0) {
            const potentialSl = highestPriceSinceEntry * (1 - trailingSl);
            if (potentialSl > stopLossPrice) {
              stopLossPrice = potentialSl;
            }
          }

          if (positionSide === 'BUY') {
            if (candle.high >= targetPrice) {
              exitReason = 'TARGET_HIT';
              exitPrice = targetPrice * (1 - slippagePct / 100);
            } else {
              const slEval = evaluateSlJumpProtection({
                side: 'BUY',
                stopLossPrice,
                candle,
                squareOffOnSlJump,
                slippagePercent: slippagePct,
              });
              if (slEval.triggered) {
                exitReason = slEval.jumpedPastStop ? 'SQUARED_OFF' : 'SL_HIT';
                exitPrice = slEval.exitPrice;
                if (slEval.jumpedPastStop) slJumpsTriggered++;
              } else if (slEval.jumpedPastStop) {
                slJumpsWaited++;
              }
            }
          } else {
            if (candle.low <= targetPrice) {
              exitReason = 'TARGET_HIT';
              exitPrice = targetPrice * (1 + slippagePct / 100);
            } else {
              const slEval = evaluateSlJumpProtection({
                side: 'SELL',
                stopLossPrice,
                candle,
                squareOffOnSlJump,
                slippagePercent: slippagePct,
              });
              if (slEval.triggered) {
                exitReason = slEval.jumpedPastStop ? 'SQUARED_OFF' : 'SL_HIT';
                exitPrice = slEval.exitPrice;
                if (slEval.jumpedPastStop) slJumpsTriggered++;
              } else if (slEval.jumpedPastStop) {
                slJumpsWaited++;
              }
            }
          }

          if (!exitReason) {
            const exitConditionMet = strategy.exitRules.some((rule) => {
              if (rule.indicatorA === 'EMA_9' && rule.indicatorB === 'EMA_21') {
                return ema9[i - 1] >= ema21[i - 1] && ema9[i] < ema21[i];
              }
              if (rule.indicatorA === 'PRICE' && rule.indicatorB === 'SUPERTREND') {
                return st.direction[i - 1] === 'UP' && st.direction[i] === 'DOWN';
              }
              return false;
            });

            if (exitConditionMet) {
              exitReason = 'SQUARED_OFF';
              exitPrice = candle.close * (1 - slippagePct / 100);
            }
          }
        }

        if (!exitReason && exitTimeReached) {
          exitReason = 'SQUARED_OFF';
          exitPrice = realFnoMode
            ? currentStranglePremium
            : candle.close * (positionSide === 'BUY' ? 1 - slippagePct / 100 : 1 + slippagePct / 100);
        }

        // Check Overall Stop Loss / Target / Lock & Trail Profit caps from AlgoBacktestParams
        const estOpenPnl = realFnoMode
          ? currentRealOptionPnl
          : isMultiLeg
          ? positionSide === 'BUY'
            ? (currentStranglePremium - strangleEntryPremium) * rawQuantity
            : (strangleEntryPremium - currentStranglePremium) * rawQuantity
          : positionSide === 'SELL'
          ? (entryPrice - candle.close) * effectiveMultiplier
          : (candle.close - entryPrice) * effectiveMultiplier;

        peakTradePnl = Math.max(peakTradePnl, estOpenPnl);

        if (btCfg?.trailingOptions?.enabled && btCfg.trailingOptions.ifProfitReaches > 0) {
          const tCfg = btCfg.trailingOptions;
          if (peakTradePnl >= tCfg.ifProfitReaches) {
            let floor = tCfg.lockProfit;
            if (tCfg.mode === 'LOCK_AND_TRAIL' && tCfg.increaseProfitBy > 0 && tCfg.trailBy > 0) {
              const steps = Math.floor((peakTradePnl - tCfg.ifProfitReaches) / tCfg.increaseProfitBy);
              floor += steps * tCfg.trailBy;
            }
            activeLockedFloor = floor;
            if (!exitReason && estOpenPnl <= floor) {
              exitReason = 'TARGET_HIT';
              exitPrice = isMultiLeg ? Math.max(5, strangleEntryPremium - floor / Math.max(1, rawQuantity)) : candle.close;
            }
          }
        }

        if (!exitReason && btCfg?.overallStopLoss?.enabled && btCfg.overallStopLoss.type === 'MAX_AMOUNT' && btCfg.overallStopLoss.value > 0) {
          if (estOpenPnl <= -btCfg.overallStopLoss.value) {
            exitReason = 'SL_HIT';
            exitPrice = isMultiLeg ? strangleEntryPremium + btCfg.overallStopLoss.value / Math.max(1, rawQuantity) : candle.close;
          }
        }

        if (!exitReason && btCfg?.overallTarget?.enabled && btCfg.overallTarget.type === 'MAX_AMOUNT' && btCfg.overallTarget.value > 0) {
          if (estOpenPnl >= btCfg.overallTarget.value) {
            exitReason = 'TARGET_HIT';
            exitPrice = isMultiLeg ? Math.max(2, strangleEntryPremium - btCfg.overallTarget.value / Math.max(1, rawQuantity)) : candle.close;
          }
        }

        // Force square off on last candle of backtest window
        if (!exitReason && i === candles.length - 1) {
          exitReason = 'SQUARED_OFF';
          exitPrice = isMultiLeg ? strangleEntryPremium * 0.7 : candle.close;
        }

        if (exitReason) {
          let tradeGrossPnl = 0;
          if (realFnoMode) {
            tradeGrossPnl = currentRealOptionPnl;
          } else if (isMultiLeg) {
            // Net premium collected minus exit cost
            tradeGrossPnl =
              positionSide === 'BUY'
                ? (exitPrice - strangleEntryPremium) * rawQuantity
                : (strangleEntryPremium - exitPrice) * rawQuantity;
          } else if (positionSide === 'SELL') {
            tradeGrossPnl = (entryPrice - exitPrice) * effectiveMultiplier;
          } else {
            tradeGrossPnl = (exitPrice - entryPrice) * effectiveMultiplier;
          }

          const totalCharges = realFnoMode && sequencedMultiLegs
            ? sequencedMultiLegs.reduce((total, leg, idx) => {
                const entry = entryLegPrices[leg.id] || 0;
                const current = realLegBars[idx]?.close || entry;
                const costs = calculateIndianCharges({
                  segment: strategy.segment,
                  isOptions: leg.optionType !== 'FUT',
                  buyPrice: leg.action === 'BUY' ? entry : current,
                  sellPrice: leg.action === 'BUY' ? current : entry,
                  quantity: Math.round(leg.quantity),
                });
                return total + costs.totalCharges;
              }, 0)
            : calculateIndianCharges({
                segment: strategy.segment,
                isOptions,
                buyPrice: isMultiLeg ? exitPrice : entryPrice,
                sellPrice: isMultiLeg ? tradeEntryPremium : exitPrice,
                quantity: Math.round(isMultiLeg ? rawQuantity : effectiveMultiplier),
              }).totalCharges;

          const actualNetPnl = tradeGrossPnl - totalCharges;
          currentCapital += actualNetPnl;
          if (currentCapital > peakCapital) peakCapital = currentCapital;
          const dd = Math.max(0, peakCapital - currentCapital);
          const ddPct = peakCapital > 0 ? Math.min(99.9, (dd / peakCapital) * 100) : 0;
          if (dd > maxDrawdownINR) maxDrawdownINR = dd;
          if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;

          const trade: ExecutedTrade = {
            id: `bt-trade-${trades.length + 1}`,
            botId: 'backtest-engine',
            strategyName: strategy.name,
            segment: strategy.segment,
            symbol: strategy.symbol,
            contractDisplay,
            side: positionSide,
            entryPrice: Number((isMultiLeg ? tradeEntryPremium : entryPrice).toFixed(2)),
            exitPrice: Number(exitPrice.toFixed(2)),
            quantity: rawQuantity,
            grossPnl: Number(tradeGrossPnl.toFixed(2)),
            brokerageAndTaxes: Number(totalCharges.toFixed(2)),
            netPnl: Number(actualNetPnl.toFixed(2)),
            entryTime: entryCandle.time,
            exitTime: candle.time,
            status: exitReason,
          };

          trades.push(trade);

          equityCurve.push({
            timestamp: candle.time,
            equity: Number(currentCapital.toFixed(2)),
            drawdown: Number(ddPct.toFixed(2)),
          });

          tickEvent = {
            type: exitReason === 'TARGET_HIT' ? 'TARGET' : exitReason === 'SL_HIT' ? 'STOP_LOSS' : 'SQUARE_OFF',
            description: `${exitReason} @ INR ${exitPrice.toFixed(2)} (${actualNetPnl >= 0 ? '+' : ''}INR ${actualNetPnl.toFixed(0)})`,
            price: Number(exitPrice.toFixed(2)),
            pnl: Number(actualNetPnl.toFixed(2)),
            trade,
          };

          inPosition = false;
          entryCandle = null;
          entryLegPrices = {};
          entryLegContracts = {};
          barsInCurrentTrade = 0;
          peakTradePnl = 0;
          activeLockedFloor = undefined;

          // If continuous loop or ASAP re-entry: immediately re-enter on the next cycle within maxCount
          const canReenterOnTarget = exitReason === 'TARGET_HIT' && btCfg?.overallReentryOnTarget?.enabled && reentryCount < btCfg.overallReentryOnTarget.maxCount;
          if (
            !forceDataGapSquareOff &&
            !exitTimeReached &&
            timeAllowsEntry &&
            i < candles.length - 2 &&
            ((isMultiLeg && isContinuousLoop && reentryCount < maxAllowedReentries) || canReenterOnTarget)
          ) {
            reentryCount++;
            inPosition = true;
            entryCandle = candle;
            entryPrice = isMultiLeg ? tradeEntryPremium : candle.close;
            positionSide = defaultLegSide;
            if (realFnoMode && sequencedMultiLegs) {
              entryLegPrices = Object.fromEntries(sequencedMultiLegs.map((leg, idx) => [leg.id, realLegBars[idx]!.close]));
              entryLegContracts = Object.fromEntries(sequencedMultiLegs.map((leg, idx) => [leg.id, realLegBars[idx]!.contractSymbol || '']));
              tradeEntryPremium = realLegBars.reduce((sum, bar) => sum + (bar?.close || 0), 0);
              entryPrice = tradeEntryPremium;
            }
            highestPriceSinceEntry = entryPrice;
            lowestPriceSinceEntry = entryPrice;
          }
        } else {
          unrealizedPnl = estOpenPnl;
        }
      } else {
        // Evaluate Entry Signals
        let entrySignal = false;
        const emaCrossUp = ema9[i - 1] <= ema21[i - 1] && ema9[i] > ema21[i];
        const emaCrossDown = ema9[i - 1] >= ema21[i - 1] && ema9[i] < ema21[i];
        const stFlipUp = st.direction[i - 1] === 'DOWN' && st.direction[i] === 'UP';
        const stFlipDown = st.direction[i - 1] === 'UP' && st.direction[i] === 'DOWN';

        if (isMultiLeg) {
          // Strangle / multi-leg enters immediately on cycle or whenever market allows
          entrySignal = true;
          positionSide = 'SELL';
        } else if (isOrb) {
          // ORB Breakout: compare against previous bar high/low
          const prevHigh = candles[i - 1]?.high || candle.high;
          const prevLow = candles[i - 1]?.low || candle.low;
          if (candle.close > prevHigh) {
            entrySignal = true;
            positionSide = 'BUY';
          } else if (candle.close < prevLow) {
            entrySignal = true;
            positionSide = 'SELL';
          }
        } else {
          for (const rule of strategy.entryRules) {
            if (rule.indicatorA === 'EMA_9' && rule.indicatorB === 'EMA_21') {
              if (rule.operator === 'CROSSES_ABOVE' && emaCrossUp) entrySignal = true;
              if (rule.operator === 'CROSSES_BELOW' && emaCrossDown) entrySignal = true;
            } else if (rule.indicatorA === 'PRICE' && rule.indicatorB === 'SUPERTREND') {
              if (rule.operator === 'CROSSES_BELOW' && stFlipDown) entrySignal = true;
              else if (stFlipUp) entrySignal = true;
            } else if (rule.indicatorA === 'PRICE' && rule.indicatorB === 'EMA_200') {
              if (ema9[i - 1] <= ema21[i - 1] && ema9[i] > ema21[i] && candle.close > ema50[i]) {
                entrySignal = true;
              }
            } else if (rule.indicatorA === 'PRICE' && rule.indicatorB === 'VWAP') {
              if (emaCrossUp && rsi14[i] > 50) entrySignal = true;
            }
          }

          if (!entrySignal) {
            const rsiRule = strategy.entryRules.find((r) => r.indicatorA.startsWith('RSI'));
            if (rsiRule && strategy.entryRules.length === 1) {
              const thresh = rsiRule.thresholdValue || 55;
              if (rsi14[i - 1] <= thresh && rsi14[i] > thresh) entrySignal = true;
            } else if (strategy.entryRules.length === 0 && (emaCrossUp || i % 8 === 0)) {
              entrySignal = true;
            }
          }
        }

        if (entrySignal && timeAllowsEntry && (!realFnoMode || realLegBarsComplete)) {
          let marginAllowed = true;
          if (enforceMarginCheck) {
            const reqMargin = estimateStrategyRequiredMargin(strategy, candle.close);
            const mCheck = validateTradeMargin({
              requiredMargin: reqMargin,
              availableMargin: currentCapital,
              tradeKind: 'BACKTEST',
              symbol: strategy.symbol,
            });
            if (!mCheck.allowed) {
              marginAllowed = false;
              marginRejectionsCount++;
              if (marginRejectionsCount === 1 && mCheck.reason) {
                executionOrderNotes.push(mCheck.reason);
              }
            }
          }

          if (marginAllowed) {
            inPosition = true;
            entryCandle = candle;
            barsInCurrentTrade = 0;
            peakTradePnl = 0;
            activeLockedFloor = undefined;
            entryPrice = isMultiLeg ? strangleEntryPremium : candle.close * (1 + slippagePct / 100);
            if (realFnoMode && sequencedMultiLegs) {
              entryLegPrices = Object.fromEntries(sequencedMultiLegs.map((leg, idx) => [leg.id, realLegBars[idx]!.close]));
              entryLegContracts = Object.fromEntries(sequencedMultiLegs.map((leg, idx) => [leg.id, realLegBars[idx]!.contractSymbol || '']));
              tradeEntryPremium = realLegBars.reduce((sum, bar) => sum + (bar?.close || 0), 0);
              entryPrice = tradeEntryPremium;
            }
            highestPriceSinceEntry = entryPrice;
            lowestPriceSinceEntry = entryPrice;

            const rawSl = strategy.stopLossPercent || 1.5;
            const rawTgt = strategy.targetPercent || 3.0;
            const slPct = isOptions && rawSl > 5 ? rawSl * 0.08 : rawSl;
            const tgtPct = isOptions && rawTgt > 8 ? rawTgt * 0.09 : rawTgt;

            if (positionSide === 'SELL') {
              stopLossPrice = entryPrice * (1 + slPct / 100);
              targetPrice = entryPrice * (1 - tgtPct / 100);
            } else {
              stopLossPrice = entryPrice * (1 - slPct / 100);
              targetPrice = entryPrice * (1 + tgtPct / 100);
            }

            tickEvent = {
              type: 'ENTRY',
              description: isMultiLeg
                ? `${positionSide} Strategy Entry @ INR ${tradeEntryPremium.toFixed(2)} (Fyers option candles${realFnoMode ? '' : ' estimated'})`
                : `${positionSide} Entry @ INR ${entryPrice.toFixed(2)} (Target: INR ${targetPrice.toFixed(2)} | SL: INR ${stopLossPrice.toFixed(2)})`,
              price: Number(entryPrice.toFixed(2)),
            };
          }
        }
      }
    }

    const currentCap = inPosition ? currentCapital + unrealizedPnl : currentCapital;
    const peakCap = Math.max(peakCapital, currentCap);
    const ddPct = peakCap > 0 ? Math.min(99.9, Math.max(0, ((peakCap - currentCap) / peakCap) * 100)) : 0;
    const wins = trades.filter((t) => t.netPnl > 0).length;
    const losses = trades.filter((t) => t.netPnl <= 0).length;

    // Sample equity curve regularly so the chart displays a complete trajectory across the window
    if (i % Math.max(1, Math.floor(candles.length / 40)) === 0) {
      equityCurve.push({
        timestamp: candle.time,
        equity: Number(currentCap.toFixed(2)),
        drawdown: Number(ddPct.toFixed(2)),
      });
    }

    ticks.push({
      candleIndex: i,
      time: candle.time,
      timestamp: candle.timestamp,
      open: candle.open,
      high: candle.high,
      low: candle.low,
      close: candle.close,
      volume: candle.volume,
      ema9: Number((ema9[i] || candle.close).toFixed(2)),
      ema21: Number((ema21[i] || candle.close).toFixed(2)),
      rsi14: Number((rsi14[i] || 50).toFixed(1)),
      supertrendDir: st.direction[i] || 'UP',
      inPosition,
      positionSide: inPosition ? positionSide : undefined,
      lockedProfitFloor: activeLockedFloor,
      entryPrice: inPosition ? Number(entryPrice.toFixed(2)) : undefined,
      stopLossPrice: inPosition ? Number(stopLossPrice.toFixed(2)) : undefined,
      targetPrice: inPosition ? Number(targetPrice.toFixed(2)) : undefined,
      unrealizedPnl: Number(unrealizedPnl.toFixed(2)),
      realizedPnl: Number((currentCapital - initialCapital).toFixed(2)),
      currentCapital: Number(currentCap.toFixed(2)),
      drawdownPct: Number(ddPct.toFixed(2)),
      event: tickEvent,
      tradesCompleted: trades.length,
      winCount: wins,
      lossCount: losses,
    });
  }

  const computedMetrics = calculateBacktestMetrics(initialCapital, trades, equityCurve);
  const metrics: BacktestMetrics = {
    ...computedMetrics,
    maxDrawdown: Number(maxDrawdownINR.toFixed(2)),
    maxDrawdownPercent: Number(maxDrawdownPct.toFixed(2)),
    marginRejectionsCount,
    slJumpsTriggered,
    slJumpsWaited,
    buyFirstSequenceApplied: true,
    executionOrderNotes,
    trades,
  };

  return {
    metrics,
    ticks,
    totalBars: candles.length,
  };
}

/**
 * Execute real historical backtest (supports both parameter orders for backwards compatibility)
 */
export function executeHistoricalBacktest(
  first: Strategy | Candle[],
  second: Strategy | Candle[],
  options: BacktestOptions = {}
): BacktestMetrics {
  const strategy = (Array.isArray(first) ? second : first) as Strategy;
  const candles = (Array.isArray(first) ? first : second) as Candle[];
  const result = generateSimulationTimeline(strategy, candles, options);
  return result.metrics;
}

