import express, { NextFunction, Request, Response } from 'express';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import {
  fetchDhanExpiredOptionCandles,
  fetchDhanHistoricalCandles,
  fetchDhanOptionChain,
  fetchDhanOptionExpiries,
  fetchDhanQuotes,
  getDhanSummary,
  initializeDhanService,
  isDhanConfigured,
  renewDhanAccessToken,
  saveDhanCredentials,
  testDhanHandshake,
} from './src/core/dhanService';
import {
  getOrUpdateCandles,
  clampRangeForInterval,
  listCachedFiles,
  formatCandleTime,
  appendRealTimeCandle,
  readCachedCandles,
  writeCachedCandles,
  mergeAndAppendCandles,
} from './src/core/candleStore';
import {
  DataBrokerProvider,
  getOfficialNseLotSize,
  STRIKE_STEPS,
} from './src/core/calculations';
import { getOptionSnapshotCollectorConfig, optionSnapshotStatus, readOptionSnapshots, saveOptionSnapshot, saveOptionSnapshotCollectorConfig, OptionSnapshotRow } from './src/core/optionSnapshotStore';
import { createExportJob, getExportJob, listRecoverableExportJobs, updateExportJob } from './src/core/adminExportJobStore';
import { countUnmappedHistoricalOptionRows, createHistoricalOptionImport, getHistoricalOptionImport, historicalOptionArchiveStatus, readHistoricalOptionRows, updateHistoricalOptionImport } from './src/core/historicalOptionArchiveStore';
import { resumeHistoricalOptionImports, runHistoricalOptionImport } from './src/core/historicalOptionArchiveImporter';
import {
  aggregateCandles,
  normalizeTimeframe,
  ValidTimeframe,
} from './src/core/realMarketDataEngine';
import { parseStrategyPromptFallback } from './src/core/strategyPromptParser';
import { getExpectedBarsForRange } from './src/core/marketDataRanges';
import {
  analyzeStrategyDataInterval,
  orderLegsBuyFirst,
} from './src/core/executionGuards';
import { Candle, StrategyOptionLeg } from './src/types/trading';
import {
  bootstrapAdminFromEnvironment,
  clearSessionCookie,
  changeSessionPassword,
  createBrokerLinkRequest,
  destroySession,
  getSessionUser,
  loginAccount,
  listAccounts,
  listBrokerLinkRequests,
  markBrokerLinkRequestReviewed,
  setAccountTier,
  registerAccount,
  verifySessionPassword,
} from './src/core/authService';

dotenv.config();
initializeDhanService();
await bootstrapAdminFromEnvironment();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: '100kb' }));

function summarizeGeminiError(error: unknown): string {
  const value = error && typeof error === 'object' ? error as Record<string, any> : {};
  const nested = value.error && typeof value.error === 'object' ? value.error : {};
  const status = value.status || nested.code;
  const rawMessage = typeof nested.message === 'string'
    ? nested.message
    : typeof value.message === 'string' ? value.message : 'Unknown model error';
  const message = rawMessage.replace(/\s+/g, ' ').slice(0, 180);
  return `${status ? `HTTP ${status}: ` : ''}${message}`;
}

// Initialize Google Gen AI client with required telemetry header
let genAI: GoogleGenAI | null = null;
if (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY') {
  try {
    genAI = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
        retryOptions: {
          attempts: 2,
          initialDelay: 0.4,
          maxDelay: 1,
          expBase: 2,
          jitter: 0.25,
          httpStatusCodes: [408, 429, 500, 502, 503, 504],
        },
      },
    });
  } catch (err) {
    console.warn('Google GenAI initialization failed:', summarizeGeminiError(err));
  }
}

/**
 * Health check endpoint
 */
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

const authAttempts = new Map<string, { count: number; resetAt: number }>();
function authRateLimited(ip: string): boolean {
  const now = Date.now();
  for (const [key, value] of authAttempts) if (value.resetAt <= now) authAttempts.delete(key);
  const current = authAttempts.get(ip);
  if (!current || current.resetAt <= now) {
    authAttempts.set(ip, { count: 1, resetAt: now + 15 * 60 * 1000 });
    return false;
  }
  current.count += 1;
  return current.count > 12;
}

const expensiveApiAttempts = new Map<string, { count: number; resetAt: number }>();
function expensiveApiRateLimited(ip: string): boolean {
  const now = Date.now();
  for (const [key, value] of expensiveApiAttempts) if (value.resetAt <= now) expensiveApiAttempts.delete(key);
  const current = expensiveApiAttempts.get(ip);
  if (!current || current.resetAt <= now) { expensiveApiAttempts.set(ip, { count: 1, resetAt: now + 60_000 }); return false; }
  current.count++;
  return current.count > 10;
}

function isSecureRequest(req: Request): boolean {
  return process.env.NODE_ENV === 'production' || req.secure;
}

function requireAdmin(req: Request, res: Response): boolean {
  const user = getSessionUser(req.headers.cookie);
  if (user?.role === 'admin') return true;
  res.status(user ? 403 : 401).json({ error: 'Administrator authentication is required.' });
  return false;
}

function requireAuthenticated(req: Request, res: Response): boolean {
  if (getSessionUser(req.headers.cookie)) return true;
  res.status(401).json({ error: 'Sign in to use historical market-data services.' });
  return false;
}

app.get('/api/auth/session', (req: Request, res: Response) => {
  const user = getSessionUser(req.headers.cookie);
  if (!user) return res.status(401).json({ authenticated: false });
  return res.json({ authenticated: true, user });
});

app.post('/api/auth/register', async (req: Request, res: Response) => {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  if (authRateLimited(ip)) return res.status(429).json({ error: 'Too many sign-in attempts. Wait a few minutes and try again.' });
  try {
    const result = await registerAccount({ name: String(req.body?.name || ''), email: String(req.body?.email || ''), password: String(req.body?.password || '') }, isSecureRequest(req));
    res.setHeader('Set-Cookie', result.cookie);
    return res.status(201).json({ user: result.user });
  } catch (error) {
    return res.status(400).json({ error: error instanceof Error ? error.message : 'Could not create account.' });
  }
});

app.post('/api/auth/login', async (req: Request, res: Response) => {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  if (authRateLimited(ip)) return res.status(429).json({ error: 'Too many sign-in attempts. Wait a few minutes and try again.' });
  try {
    const result = await loginAccount(String(req.body?.email || ''), String(req.body?.password || ''), isSecureRequest(req));
    res.setHeader('Set-Cookie', result.cookie);
    return res.json({ user: result.user });
  } catch (error) {
    return res.status(401).json({ error: error instanceof Error ? error.message : 'Could not sign in.' });
  }
});

app.post('/api/auth/logout', (req: Request, res: Response) => {
  destroySession(req.headers.cookie);
  res.setHeader('Set-Cookie', clearSessionCookie(isSecureRequest(req)));
  return res.status(204).end();
});

app.post('/api/auth/verify-password', async (req: Request, res: Response) => {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  if (authRateLimited(ip)) return res.status(429).json({ error: 'Too many verification attempts. Wait a few minutes and try again.' });
  const valid = await verifySessionPassword(req.headers.cookie, String(req.body?.password || ''));
  return valid ? res.json({ valid: true }) : res.status(401).json({ valid: false, error: 'Password verification failed.' });
});

app.post('/api/auth/change-password', async (req: Request, res: Response) => {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  if (authRateLimited(ip)) return res.status(429).json({ error: 'Too many password attempts. Wait a few minutes and try again.' });
  try {
    await changeSessionPassword(req.headers.cookie, String(req.body?.currentPassword || ''), String(req.body?.newPassword || ''));
    return res.json({ success: true });
  } catch (error) {
    return res.status(400).json({ error: error instanceof Error ? error.message : 'Could not update password.' });
  }
});

app.post('/api/broker/link-requests', (req: Request, res: Response) => {
  try {
    const request = createBrokerLinkRequest(req.headers.cookie, String(req.body?.broker || '').toLowerCase());
    return res.status(201).json({ request, message: 'Your request was sent to administrator support. This does not connect a broker or enable real orders.' });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not create broker-link request.';
    return res.status(message.includes('Sign in') ? 401 : 400).json({ error: message });
  }
});

app.get('/api/admin/broker-link-requests', (req: Request, res: Response) => {
  try { return res.json({ requests: listBrokerLinkRequests(req.headers.cookie) }); }
  catch (error) {
    const message = error instanceof Error ? error.message : 'Could not load broker-link requests.';
    return res.status(message.includes('Administrator') ? (getSessionUser(req.headers.cookie) ? 403 : 401) : 500).json({ error: message });
  }
});

app.post('/api/admin/broker-link-requests/:id/review', (req: Request, res: Response) => {
  try {
    const reviewed = markBrokerLinkRequestReviewed(req.headers.cookie, req.params.id);
    return reviewed ? res.json({ reviewed: true }) : res.status(404).json({ error: 'Pending request not found.' });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not update broker-link request.';
    return res.status(message.includes('Administrator') ? (getSessionUser(req.headers.cookie) ? 403 : 401) : 500).json({ error: message });
  }
});

app.post('/api/admin/users/:id/tier', (req: Request, res: Response) => {
  try {
    const updated = setAccountTier(req.headers.cookie, req.params.id, String(req.body?.tier || ''));
    return updated ? res.json({ updated: true }) : res.status(404).json({ error: 'Trader account not found.' });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not update account tier.';
    return res.status(message.includes('Administrator') ? (getSessionUser(req.headers.cookie) ? 403 : 401) : 400).json({ error: message });
  }
});

app.get('/api/admin/users', (req: Request, res: Response) => {
  try { return res.json({ users: listAccounts(req.headers.cookie) }); }
  catch (error) {
    const message = error instanceof Error ? error.message : 'Could not load trader accounts.';
    return res.status(message.includes('Administrator') ? (getSessionUser(req.headers.cookie) ? 403 : 401) : 500).json({ error: message });
  }
});

/**
 * Endpoint to parse natural language prompt into structured trading strategy
 */
app.post('/api/ai/strategy-from-prompt', async (req: Request, res: Response) => {
  if (expensiveApiRateLimited(req.ip || req.socket.remoteAddress || 'unknown')) return res.status(429).json({ error: 'Too many requests. Wait a minute and try again.' });
  const { prompt, segment: requestedSegment, defaultSymbol } = req.body;

  if (!prompt || typeof prompt !== 'string') {
    return res.status(400).json({ error: 'Prompt is required' });
  }

  const promptLower = prompt.toLowerCase();

  // Smart symbol detection from prompt text
  let symbol = defaultSymbol || 'NIFTY';
  if (promptLower.includes('banknifty') || promptLower.includes('bank nifty') || promptLower.includes('nifty bank')) {
    symbol = 'BANKNIFTY';
  } else if (promptLower.includes('finnifty') || promptLower.includes('fin nifty') || promptLower.includes('nifty financial')) {
    symbol = 'FINNIFTY';
  } else if (promptLower.includes('midcpnifty') || promptLower.includes('midcap nifty') || promptLower.includes('mid cap')) {
    symbol = 'MIDCPNIFTY';
  } else if (promptLower.includes('sensex') || promptLower.includes('bsesn') || promptLower.includes('bse 30')) {
    symbol = 'SENSEX';
  } else if (promptLower.includes('reliance')) {
    symbol = 'RELIANCE';
  } else if (promptLower.includes('tata motors') || promptLower.includes('tatamotors') || promptLower.includes('tmcv')) {
    symbol = 'TATAMOTORS';
  } else if (promptLower.includes('tcs')) {
    symbol = 'TCS';
  } else if (promptLower.includes('infy') || promptLower.includes('infosys')) {
    symbol = 'INFY';
  } else if (promptLower.includes('hdfc bank') || promptLower.includes('hdfcbank')) {
    symbol = 'HDFCBANK';
  } else if (promptLower.includes('nifty 50') || promptLower.includes('nifty50') || promptLower.includes('nifty')) {
    symbol = 'NIFTY';
  }

  // Smart segment detection
  const isFnoExplicit =
    promptLower.includes('ce') ||
    promptLower.includes('pe') ||
    promptLower.includes('call') ||
    promptLower.includes('put') ||
    promptLower.includes('option') ||
    promptLower.includes('strangle') ||
    promptLower.includes('straddle') ||
    promptLower.includes('expiry') ||
    promptLower.includes('lots') ||
    promptLower.includes('strike');

  const isCashExplicit =
    promptLower.includes('cash') ||
    promptLower.includes('equity') ||
    promptLower.includes('delivery') ||
    promptLower.includes('shares') ||
    promptLower.includes('cnc');

  const targetSegment = isCashExplicit && !isFnoExplicit ? 'EQUITY' : (isFnoExplicit ? 'FNO' : (requestedSegment === 'EQUITY' ? 'EQUITY' : 'FNO'));
  const stdLotSize = getOfficialNseLotSize(symbol, targetSegment);

  if (genAI) {
    try {
      const systemInstruction = `You are a world-class institutional quantitative algorithmic strategist and options architect for Indian Financial Markets (NSE/BSE).
Your mission is to parse any natural language prompt, no matter how complex or custom, into an exact, production-grade JSON algorithmic strategy.

The user can express ideas across ALL directions:
1. Multi-Leg Options: Straddles, Strangles, Premium targeting (e.g. "Sell INR 25 options of CE and PE both", "ATM straddle"), Expiry selection ("current +1 expiry" -> "NEXT_WEEKLY"), Adjustments ("when any option price increases to 30 square off every trades and then reenter again with the same rule and continue repeating the same").
2. Opening Range Breakout (ORB): Time-based high/low markings (e.g. "Wait for 9:15 to 9:30, mark high or low of nifty and buy CE or PE on either side breakout according to the direction. Square off on the same day.").
3. Technical Indicators: Multi-timeframe trend filters, EMA/SMA crossovers (9/21, 20/50, 50/200), RSI momentum (>55 or <30), Supertrend, VWAP pullbacks, Bollinger squeezes, MACD.
4. Price Action & Cash Equity: High/Low breakouts, Support/Resistance retests, Swing delivery, Intraday MIS.

CRITICAL PROMPT FIDELITY RULES:
- Copy explicit entry, start, exit, square-off, close, and stop-monitor times from the user's prompt exactly into backtestConfig and autoSquareOffTime. Do not replace a stated time with a default.
- A time range such as "trade from 10:00 to 14:30" sets entryTime=10:00 and exitTime=14:30. It is an ORB only when the prompt explicitly describes an opening range / ORB / high-low breakout.
- Preserve every user-specified option leg, action (BUY/SELL), option type (CE/PE), expiry, strike criterion, premium, and lot count. Do not return placeholder legs.

Output STRICT JSON matching this comprehensive schema:
{
  "name": "Concise Descriptive Strategy Title",
  "description": "Comprehensive 2-3 sentence overview of entry rules, legs, risk management, and re-entry/adjustment logic",
  "strategyType": "MULTI_LEG_OPTIONS" | "ORB_BREAKOUT" | "INDICATOR_CROSSOVER" | "PRICE_ACTION" | "TIME_BASED",
  "segment": "FNO" | "EQUITY",
  "symbol": "${symbol}",
  "timeframe": "1m" | "5m" | "15m" | "1h" | "1D",
  "productType": "MIS" | "CNC" | "NRML",
  "stopLossPercent": number,
  "targetPercent": number,
  "trailingStopLossPercent": number optional,
  "autoSquareOffTime": "15:15",
  "fnoConfig": {
    "contractType": "CE" | "PE" | "FUT",
    "strikeOffset": "ATM" | "ITM_1" | "OTM_1",
    "expiry": "Current Weekly" | "Next Weekly" | "Current Monthly",
    "lotSize": ${stdLotSize},
    "numLots": number,
    "quantity": number
  } optional,
  "multiLegs": [
    {
      "id": "leg-1",
      "name": "Leg Label (e.g. Sell 25 CE Next Expiry)",
      "action": "BUY" | "SELL",
      "optionType": "CE" | "PE" | "FUT",
      "expiryType": "CURRENT_WEEKLY" | "NEXT_WEEKLY" | "CURRENT_MONTHLY" | "NEXT_MONTHLY",
      "strikeSelection": "ATM" | "PREMIUM_CLOSEST" | "DELTA_CLOSEST" | "OTM_1" | "ITM_1",
      "targetPremium": number optional (e.g. 25 if specified in prompt),
      "targetDelta": number optional,
      "lots": number,
      "lotSize": ${stdLotSize},
      "quantity": number (lots * lotSize),
      "stopLossType": "PREMIUM_PRICE" | "POINTS" | "PERCENT",
      "stopLossValue": number optional (e.g. 30 if user specified "price increases to 30"),
      "takeProfitType": "PREMIUM_PRICE" | "POINTS" | "PERCENT" optional,
      "takeProfitValue": number optional,
      "reEntryMode": "ASAP" | "RE_COST" | "NONE",
      "maxReEntries": number optional
    }
  ] optional,
  "orbConfig": {
    "enabled": boolean,
    "rangeStartTime": "09:15",
    "rangeEndTime": "09:30",
    "referenceCandleTimeframe": "15m" | "5m" | "30m",
    "breakoutType": "HIGH_LOW_BREAKOUT" | "HIGH_ONLY" | "LOW_ONLY",
    "upperBreakoutAction": "BUY_CE" | "BUY_FUT",
    "lowerBreakdownAction": "BUY_PE" | "SELL_FUT",
    "strikeOffset": "ATM" | "ITM_1" | "OTM_1",
    "lots": number,
    "sameDaySquareOff": boolean,
    "squareOffTime": "15:15"
  } optional,
  "adjustmentRules": [
    {
      "triggerType": "ANY_LEG_PRICE_REACHED" | "PORTFOLIO_MTM_LOSS" | "PORTFOLIO_MTM_PROFIT" | "TIME_ELAPSED",
      "triggerValue": number (e.g. 30),
      "actionOnTrigger": "SQUARE_OFF_ALL_AND_REENTER" | "SQUARE_OFF_ALL" | "SQUARE_OFF_LEG",
      "reEntryMode": "ASAP_SAME_RULE" | "RE_COST" | "NONE",
      "continuousRepeat": boolean,
      "maxRepeats": number optional
    }
  ] optional,
  "indicators": [
    { "type": "EMA" | "SMA" | "RSI" | "MACD" | "SUPERTREND" | "VWAP" | "BOLLINGER", "period": number, "multiplier": number optional }
  ],
  "entryRules": [
    { "id": "r1", "indicatorA": string, "operator": "CROSSES_ABOVE" | "CROSSES_BELOW" | "GREATER_THAN" | "LESS_THAN", "indicatorB": string, "thresholdValue": number optional }
  ],
  "exitRules": [
    { "id": "e1", "indicatorA": string, "operator": "CROSSES_ABOVE" | "CROSSES_BELOW" | "GREATER_THAN" | "LESS_THAN", "indicatorB": string, "thresholdValue": number optional }
  ],
  "equityShares": number optional,
  "backtestConfig": {
    "segmentTab": "INDEX_FNO" | "STOCKS_CASH_FNO",
    "underlyingFrom": "CASH" | "FUTURES",
    "strategyMode": "Intraday" | "BTST" | "Positional",
    "entryTime": "09:15",
    "exitTime": "15:15",
    "noReentryAfterEnabled": boolean,
    "noReentryAfterTime": "14:45",
    "stopMonitoringAfterEnabled": boolean,
    "stopMonitoringAfterTime": "15:14",
    "squareOffMode": "PARTIAL" | "COMPLETE",
    "trailSlToBreakEven": boolean,
    "breakEvenScope": "ALL_LEGS" | "SL_LEGS",
    "overallStopLoss": { "enabled": boolean, "type": "MAX_AMOUNT" | "PERCENT" | "POINTS", "value": number },
    "overallTarget": { "enabled": boolean, "type": "MAX_AMOUNT" | "PERCENT" | "POINTS", "value": number },
    "overallMomentum": { "enabled": boolean, "type": "ANY_LEG_PRICE" | "POINTS_UP" | "POINTS_DOWN" | "PERCENT", "value": number },
    "overallReentryOnSl": { "enabled": boolean, "mode": "RE_ASAP" | "RE_COST" | "RE_EXECUTE", "maxCount": number },
    "overallReentryOnTarget": { "enabled": boolean, "mode": "RE_ASAP" | "RE_COST" | "RE_EXECUTE", "maxCount": number },
    "trailingOptions": { "enabled": boolean, "mode": "LOCK" | "LOCK_AND_TRAIL" | "TRAIL_SL", "ifProfitReaches": number, "lockProfit": number, "increaseProfitBy": number, "trailBy": number }
  } optional
}

Note: Official NSE lot size for ${symbol} is ${stdLotSize}. Always set quantity = lots * ${stdLotSize}.`;

      const geminiPromise = genAI.models.generateContent({
        model: 'gemini-3.8-flash',
        contents: `Parse and synthesize this exact algorithmic trading strategy: "${prompt}". Segment: ${targetSegment}, Target Symbol: ${symbol}`,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          abortSignal: AbortSignal.timeout(15000),
          httpOptions: {
            timeout: 7000,
            retryOptions: {
              attempts: 2,
              initialDelay: 0.4,
              maxDelay: 1,
              expBase: 2,
              jitter: 0.25,
              httpStatusCodes: [408, 429, 500, 502, 503, 504],
            },
          },
        },
      });

      const response = await geminiPromise;

      const text = response.text;
      if (text) {
        const parsed = JSON.parse(text);
        const baseline = parseStrategyPromptFallback(prompt, targetSegment, symbol);
        const promptRequestsSimplePair =
          (/\b(?:strangle|straddle)\b/.test(promptLower) ||
            ((/\b(?:ce|calls?)\b/.test(promptLower)) && (/\b(?:pe|puts?)\b/.test(promptLower)))) &&
          !/\b(?:iron\s*condor|iron\s*fly)\b/.test(promptLower);
        const parsedLegs = Array.isArray(parsed.multiLegs) ? parsed.multiLegs : [];
        const merged = {
          ...baseline,
          ...parsed,
          id: baseline.id,
          promptOriginal: prompt,
          promptMeta: baseline.promptMeta,
          symbol: baseline.symbol,
          segment: baseline.segment,
          strategyType: baseline.strategyType === 'MULTI_LEG_OPTIONS' || baseline.strategyType === 'ORB_BREAKOUT'
            ? baseline.strategyType
            : parsed.strategyType || baseline.strategyType,
          autoSquareOffTime: baseline.autoSquareOffTime,
          multiLegs: promptRequestsSimplePair && baseline.multiLegs?.length === 2
            ? baseline.multiLegs
            : parsedLegs.length > 0
            ? parsedLegs
            : baseline.multiLegs,
          orbConfig: baseline.orbConfig?.enabled
            ? { ...parsed.orbConfig, ...baseline.orbConfig }
            : parsed.orbConfig || baseline.orbConfig,
          backtestConfig: {
            ...baseline.backtestConfig,
            ...(parsed.backtestConfig || {}),
            // Deterministic prompt extraction remains authoritative for times so
            // Gemini defaults cannot erase an explicit user schedule.
            entryTime: baseline.backtestConfig?.entryTime || '09:15',
            exitTime: baseline.backtestConfig?.exitTime || '15:15',
            noReentryAfterEnabled: baseline.backtestConfig?.noReentryAfterEnabled || false,
            noReentryAfterTime: baseline.backtestConfig?.noReentryAfterTime || '14:45',
            stopMonitoringAfterEnabled: baseline.backtestConfig?.stopMonitoringAfterEnabled || false,
            stopMonitoringAfterTime: baseline.backtestConfig?.stopMonitoringAfterTime || '15:14',
            overallStopLoss: {
              ...baseline.backtestConfig?.overallStopLoss,
              ...(parsed.backtestConfig?.overallStopLoss || {}),
            },
            overallTarget: {
              ...baseline.backtestConfig?.overallTarget,
              ...(parsed.backtestConfig?.overallTarget || {}),
            },
            overallMomentum: {
              ...baseline.backtestConfig?.overallMomentum,
              ...(parsed.backtestConfig?.overallMomentum || {}),
            },
            overallReentryOnSl: {
              ...baseline.backtestConfig?.overallReentryOnSl,
              ...(parsed.backtestConfig?.overallReentryOnSl || {}),
            },
            overallReentryOnTarget: {
              ...baseline.backtestConfig?.overallReentryOnTarget,
              ...(parsed.backtestConfig?.overallReentryOnTarget || {}),
            },
            trailingOptions: {
              ...baseline.backtestConfig?.trailingOptions,
              ...(parsed.backtestConfig?.trailingOptions || {}),
            },
          },
        };
        return res.json({ strategy: merged, source: 'gemini' });
      }
    } catch (err) {
      console.warn('Gemini strategy synthesis unavailable; using deterministic parser:', summarizeGeminiError(err));
    }
  }

  // High-Capability Deterministic Natural Language Parser (Modular & Tested)
  const fallbackStrategy = parseStrategyPromptFallback(prompt, targetSegment, symbol);
  res.json({ strategy: fallbackStrategy, source: 'deterministic-parser' });
});

/**
 * Endpoint to generate a fresh AI trade suggestion with quantitative confidence rating
 */
app.post('/api/ai/generate-suggestion', async (req: Request, res: Response) => {
  if (!requireAuthenticated(req, res)) return;
  if (expensiveApiRateLimited(req.ip || req.socket.remoteAddress || 'unknown')) return res.status(429).json({ error: 'Too many requests. Wait a minute and try again.' });
  const { symbol, segment, tradeType } = req.body;
  const targetSymbol = (symbol || 'NIFTY').toUpperCase();
  const targetSegment = segment || 'FNO';
  const targetTradeType = tradeType || 'Intraday';

  if (genAI) {
    try {
      const response = await genAI.models.generateContent({
        model: 'gemini-3.8-flash',
        contents: `Generate a quantitative high-confidence trading suggestion for Indian market: Symbol: ${targetSymbol}, Segment: ${targetSegment}, Type: ${targetTradeType}.
Provide JSON:
{
  "symbol": "${targetSymbol}",
  "segment": "${targetSegment}",
  "contractDisplay": "e.g. ${targetSymbol} 24800 CE or ${targetSymbol} Cash",
  "direction": "BUY" | "SELL",
  "tradeType": "${targetTradeType}",
  "timeHorizon": string,
  "confidenceScore": number between 75 and 93,
  "entryRange": string,
  "target1": number,
  "target2": number,
  "stopLoss": number,
  "riskRewardRatio": "1:2.2",
  "technicalThesis": "Detailed 2-3 sentence thesis with multi-timeframe confluence",
  "confluenceFactors": ["string1", "string2", "string3", "string4"]
}`,
        config: {
          responseMimeType: 'application/json',
          temperature: 0.3,
        },
      });

      const text = response.text;
      if (text) {
        const suggestion = JSON.parse(text);
        suggestion.id = `sug-${Date.now()}`;
        suggestion.status = 'ACTIVE';
        suggestion.publishedAt = new Date().toISOString();
        return res.json({ suggestion });
      }
    } catch (err) {
      console.warn('Gemini suggestion generation fallback:', err);
    }
  }

  return res.status(503).json({ error: 'AI suggestions are unavailable because no AI provider is configured. No market-backed suggestion was generated.' });
});

// ==========================================
// REAL-TIME & HISTORICAL DATA ROUTES
// ==========================================

let activeDataBroker: DataBrokerProvider = 'dhan';
let cachedQuotes: any[] = [];
let cachedQuotesBroker: DataBrokerProvider | null = null;
let cachedQuotesSource = 'dhan-api-v2';
let lastQuotesFetchTime = 0;
let quoteFetchInFlight: Promise<any[]> | null = null;

function resolveRequestedBroker(req: Request): DataBrokerProvider {
  return 'dhan';
}

function marketUserError(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message : fallback;
  return message
    .replace(/dhan(?:\s+data\s+apis?)?/gi, 'market data service')
    .replace(/DH-\d+/gi, 'provider validation error')
    .replace(/\/charts\/rollingoption/gi, 'historical options request');
}

async function fetchCandlesViaDataBroker(
  symbol: string,
  range: string,
  interval: ValidTimeframe,
  broker: DataBrokerProvider
): Promise<{ candles: Candle[] | null; dataProvider: string }> {
  if (!isDhanConfigured()) throw new Error('Dhan Data APIs are not configured. Connect Dhan in Admin → Data Manager.');
  const to = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const days = range === '5y' ? 1826 : range === '3y' ? 1096 : range === '2y' ? 731 : range === '1y' ? 366 : range === '6mo' ? 183 : range === '3mo' ? 93 : range === '2mo' ? 61 : range === '1mo' ? 32 : 8;
  const from = new Date(Date.parse(`${to}T00:00:00Z`) - days * 86400000).toISOString().slice(0, 10);
  return { candles: await fetchDhanHistoricalCandles(symbol, interval, from, to), dataProvider: 'dhan-api-v2' };
}

/**
 * Active Data Broker Selector Endpoints
 */
app.get('/api/market/data-broker', (_req: Request, res: Response) => {
  res.json({ dataAvailable: isDhanConfigured(), timestamp: new Date().toISOString() });
});

app.post('/api/market/data-broker', (req: Request, res: Response) => {
  void req.body?.broker;
  activeDataBroker = 'dhan';
  cachedQuotes = [];
  cachedQuotesBroker = null;
  lastQuotesFetchTime = 0;
  res.json({ dataAvailable: isDhanConfigured(), timestamp: new Date().toISOString() });
});

app.get('/api/dhan/status', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  return res.json(getDhanSummary());
});

// Market data is provided by the platform account; provider credentials never reach trader clients.
app.get('/api/market/options-expiries', async (req: Request, res: Response) => {
  if (expensiveApiRateLimited(req.ip || req.socket.remoteAddress || 'unknown')) return res.status(429).json({ error: 'Too many requests. Wait a minute and try again.' });
  const symbol = String(req.query.symbol || 'NIFTY').toUpperCase();
  if (!isDhanConfigured()) return res.status(503).json({ error: 'Live derivatives data is temporarily unavailable.' });
  try {
    return res.json({ symbol, expiries: await fetchDhanOptionExpiries(symbol) });
  } catch (err) {
    return res.status(502).json({ error: marketUserError(err, 'Could not load option expiries.') });
  }
});

app.get('/api/market/options-chain', async (req: Request, res: Response) => {
  if (expensiveApiRateLimited(req.ip || req.socket.remoteAddress || 'unknown')) return res.status(429).json({ error: 'Too many requests. Wait a minute and try again.' });
  const symbol = String(req.query.symbol || 'NIFTY').toUpperCase();
  const expiry = String(req.query.expiry || '');
  if (!isDhanConfigured()) return res.status(503).json({ error: 'Live derivatives data is temporarily unavailable.' });
  try {
    const chain = await fetchDhanOptionChain(symbol, expiry);
    return res.setHeader('Cache-Control', 'private, max-age=2').json(chain);
  } catch (err) {
    const message = marketUserError(err, 'Could not load the live option chain.');
    return res.status(/rate limit|too many requests/i.test(message) ? 429 : 502).json({ error: message });
  }
});

type SnapshotCollectorConfig = { running: boolean; symbol: string; expiry: string; intervalMinutes: 1 | 5; offsetBelow: number; offsetAbove: number; lastCapture: string | null; lastError: string | null; inFlight: boolean };
const savedCollectorConfig = getOptionSnapshotCollectorConfig();
const snapshotCollector: SnapshotCollectorConfig = {
  running: Boolean(savedCollectorConfig?.running), symbol: savedCollectorConfig?.symbol || 'NIFTY',
  expiry: savedCollectorConfig?.expiry || '', intervalMinutes: savedCollectorConfig?.intervalMinutes || 1,
  offsetBelow: savedCollectorConfig?.offsetBelow ?? 30, offsetAbove: savedCollectorConfig?.offsetAbove ?? 30,
  lastCapture: savedCollectorConfig?.running ? optionSnapshotStatus(savedCollectorConfig.symbol).lastCapture || null : null,
  lastError: null, inFlight: false,
};
function inIndianMarketHours(now = new Date()): boolean {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const get = (type: string) => parts.find(p => p.type === type)?.value || '';
  const weekday = get('weekday'); const minutes = Number(get('hour')) * 60 + Number(get('minute'));
  return ['Mon','Tue','Wed','Thu','Fri'].includes(weekday) && minutes >= 555 && minutes <= 930;
}
async function captureOptionSnapshot() {
  if (!snapshotCollector.running || snapshotCollector.inFlight || !inIndianMarketHours()) return;
  if (!isDhanConfigured()) { snapshotCollector.lastError = 'Configure Dhan Data API credentials to resume option-chain capture.'; return; }
  const now = Date.now();
  if (snapshotCollector.lastCapture && now - Date.parse(snapshotCollector.lastCapture) < snapshotCollector.intervalMinutes * 60_000) return;
  snapshotCollector.inFlight = true;
  try {
    const chain = await fetchDhanOptionChain(snapshotCollector.symbol, snapshotCollector.expiry);
    const step = STRIKE_STEPS[chain.symbol] || 50;
    const atm = Math.round(chain.underlyingPrice / step) * step;
    const rows: OptionSnapshotRow[] = chain.quotes
      .map(q => ({ ...q, offset: Math.round((q.strike - atm) / step) }))
      .filter(q => q.offset >= -snapshotCollector.offsetBelow && q.offset <= snapshotCollector.offsetAbove)
      .map(q => ({
        capturedAt: chain.updatedAt, symbol: chain.symbol, expiry: chain.expiry,
        underlyingPrice: chain.underlyingPrice, strike: q.strike, offset: q.offset, optionType: q.optionType,
        securityId: q.securityId, lastPrice: q.lastPrice, bid: q.bid, ask: q.ask, volume: q.volume,
        openInterest: q.openInterest, impliedVolatility: q.impliedVolatility,
        delta: q.delta, gamma: q.gamma, theta: q.theta, vega: q.vega,
      }));
    const count = saveOptionSnapshot(rows);
    if (!count) throw new Error('No ATM ±30 strike quotes with valid prices were returned by Dhan.');
    snapshotCollector.lastCapture = chain.updatedAt;
    snapshotCollector.lastError = null;
  } catch (error) {
    snapshotCollector.lastError = error instanceof Error ? error.message : 'Option chain capture failed.';
  } finally { snapshotCollector.inFlight = false; }
}
setInterval(() => { void captureOptionSnapshot(); }, 15_000).unref();

app.get('/api/admin/option-snapshot-collector', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  return res.json({ ...snapshotCollector, stored: optionSnapshotStatus(snapshotCollector.symbol) });
});
app.post('/api/admin/option-snapshot-collector', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const action = String(req.body?.action || '');
  if (action === 'stop') {
    snapshotCollector.running = false;
    saveOptionSnapshotCollectorConfig({ symbol: snapshotCollector.symbol, expiry: snapshotCollector.expiry, intervalMinutes: snapshotCollector.intervalMinutes, running: false, offsetBelow: snapshotCollector.offsetBelow, offsetAbove: snapshotCollector.offsetAbove });
    return res.json({ ...snapshotCollector, stored: optionSnapshotStatus(snapshotCollector.symbol) });
  }
  if (!isDhanConfigured()) return res.status(503).json({ error: 'Configure Dhan Data API credentials before starting option-chain capture.' });
  const symbol = String(req.body?.symbol || '').toUpperCase();
  const expiry = String(req.body?.expiry || '');
  const intervalMinutes = Number(req.body?.intervalMinutes);
  const offsetBelow = Number(req.body?.offsetBelow);
  const offsetAbove = Number(req.body?.offsetAbove);
  if (action !== 'start' || !['NIFTY','BANKNIFTY','FINNIFTY','MIDCPNIFTY','SENSEX'].includes(symbol) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(expiry) || !Number.isFinite(Date.parse(`${expiry}T00:00:00Z`)) || ![1,5].includes(intervalMinutes) ||
      !Number.isInteger(offsetBelow) || offsetBelow < 0 || offsetBelow > 100 || !Number.isInteger(offsetAbove) || offsetAbove < 0 || offsetAbove > 100 || offsetBelow + offsetAbove === 0) {
    return res.status(400).json({ error: 'Choose a supported index, valid expiry, 1 or 5 minute frequency, and 1 to 100 strikes on either side.' });
  }
  snapshotCollector.symbol = symbol; snapshotCollector.expiry = expiry;
  snapshotCollector.intervalMinutes = intervalMinutes as 1 | 5;
  snapshotCollector.offsetBelow = offsetBelow; snapshotCollector.offsetAbove = offsetAbove;
  snapshotCollector.running = true; snapshotCollector.lastError = null;
  saveOptionSnapshotCollectorConfig({ symbol, expiry, intervalMinutes: snapshotCollector.intervalMinutes, running: true, offsetBelow, offsetAbove });
  void captureOptionSnapshot();
  return res.json({ ...snapshotCollector, stored: optionSnapshotStatus(symbol) });
});

app.get('/api/admin/option-snapshots.csv', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const symbol = String(req.query.symbol || '').toUpperCase();
  const from = String(req.query.from || ''); const to = String(req.query.to || '');
  if (!['NIFTY','BANKNIFTY','FINNIFTY','MIDCPNIFTY','SENSEX'].includes(symbol) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) ||
      !Number.isFinite(Date.parse(`${from}T00:00:00Z`)) || !Number.isFinite(Date.parse(`${to}T00:00:00Z`)) || from > to) {
    return res.status(400).json({ error: 'Choose a supported index and valid date range.' });
  }
  const rows = readOptionSnapshots(symbol, from, to);
  if (!rows.length) return res.status(404).json({ error: 'No captured option-chain snapshots exist for this index and date range.' });
  const headers = ['CapturedAt','Symbol','Expiry','UnderlyingPrice','Strike','ATMOffset','OptionType','SecurityId','LTP','Bid','Ask','DayVolume','OpenInterest','IV','Delta','Gamma','Theta','Vega'];
  const csv = [headers, ...rows.map(row => [row.capturedAt,row.symbol,row.expiry,row.underlyingPrice,row.strike,row.offset,row.optionType,row.securityId,row.lastPrice,row.bid,row.ask,row.volume,row.openInterest,row.impliedVolatility,row.delta,row.gamma,row.theta,row.vega])]
    .map(row => row.map(value => `"${String(value ?? '').replace(/"/g,'""')}"`).join(',')).join('\r\n');
  res.setHeader('Content-Type','text/csv; charset=utf-8');
  res.setHeader('Content-Disposition',`attachment; filename="${symbol}_option_chain_snapshots_${from}_${to}.csv"`);
  res.setHeader('Cache-Control','no-store'); return res.send('\uFEFF' + csv);
});
app.post('/api/dhan/configure', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  try {
    const status = saveDhanCredentials(String(req.body?.clientId || ''), String(req.body?.accessToken || ''));
    cachedQuotes = [];
    cachedQuotesBroker = null;
    lastQuotesFetchTime = 0;
    return res.json({ success: true, status });
  } catch (err) {
    return res.status(400).json({ success: false, error: err instanceof Error ? err.message : 'Invalid Dhan credentials.' });
  }
});
app.post('/api/dhan/renew', async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  try {
    const result = await renewDhanAccessToken();
    cachedQuotes = [];
    cachedQuotesBroker = null;
    lastQuotesFetchTime = 0;
    return res.json(result);
  } catch (err) {
    return res.status(502).json({ success: false, error: err instanceof Error ? err.message : 'Dhan token renewal failed.' });
  }
});
app.post('/api/dhan/test', async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  try { return res.json(await testDhanHandshake()); }
  catch (err) { return res.status(502).json({ success: false, message: err instanceof Error ? err.message : 'Dhan handshake failed.' }); }
});

/** Returns the platform live market feed without exposing its internal provider configuration. */
app.get('/api/market/quotes', async (_req: Request, res: Response) => {
  const now = Date.now();
  if (cachedQuotes.length > 0 && now - lastQuotesFetchTime < 3000) {
    return res.json({ quotes: cachedQuotes, source: 'platform-live-feed', cached: true, timestamp: new Date(lastQuotesFetchTime).toISOString() });
  }
  if (!isDhanConfigured()) return res.status(503).json({ error: 'Live market data is temporarily unavailable.' });
  try {
    if (!quoteFetchInFlight) quoteFetchInFlight = fetchDhanQuotes();
    const quotes = await quoteFetchInFlight;
    if (!quotes.length) return res.status(502).json({ error: 'The market data service returned no quotes for the configured instruments.' });
    cachedQuotes = quotes;
    cachedQuotesBroker = 'dhan';
    cachedQuotesSource = 'dhan-api-v2';
    lastQuotesFetchTime = Date.now();
    return res.json({ quotes, source: 'platform-live-feed', cached: false, timestamp: new Date(lastQuotesFetchTime).toISOString() });
  } catch (err) {
    const message = marketUserError(err, 'Live quote request failed.');
    return res.status(502).json({ error: 'The live market feed could not be refreshed.' });
  } finally {
    quoteFetchInFlight = null;
  }
});

/**
 * Inspect currently stored cache files on disk without triggering any network download
 */
app.get('/api/market/cache-status', (_req: Request, res: Response) => {
  res.json({
    files: listCachedFiles(),
    activeBroker: activeDataBroker,
    timestamp: new Date().toISOString(),
  });
});

/** Read one persistent candle file for the admin cache inspector without updating it from a broker. */
app.get('/api/market/cache-file', (req: Request, res: Response) => {
  const symbol = String(req.query.symbol || '').trim().toUpperCase();
  const interval = String(req.query.interval || '').trim().toLowerCase();
  if (!/^[A-Z0-9_-]+$/.test(symbol) || !/^(1m|5m|15m|30m|1h|4h|1d|1w)$/.test(interval)) {
    return res.status(400).json({ error: 'A valid symbol and interval are required.' });
  }
  const stored = readCachedCandles(symbol, interval);
  if (!stored) return res.status(404).json({ error: 'No persistent candle file exists for that symbol and interval.' });
  return res.json({ symbol, interval, candles: stored.candles });
});

app.get('/api/market/cache-file.csv', (req: Request, res: Response) => {
  const symbol = String(req.query.symbol || '').trim().toUpperCase();
  const interval = String(req.query.interval || '').trim().toLowerCase();
  if (!/^[A-Z0-9_-]+$/.test(symbol) || !/^(1m|5m|15m|30m|1h|4h|1d|1w)$/.test(interval)) {
    return res.status(400).json({ error: 'A valid symbol and interval are required.' });
  }
  const stored = readCachedCandles(symbol, interval);
  if (!stored) return res.status(404).json({ error: 'No persistent candle file exists for that symbol and interval.' });
  const csv = [
    'Time,Timestamp,Open,High,Low,Close,Volume',
    ...stored.candles.map((candle) => `${candle.time},${candle.timestamp},${candle.open.toFixed(2)},${candle.high.toFixed(2)},${candle.low.toFixed(2)},${candle.close.toFixed(2)},${candle.volume}`),
  ].join('\n');
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="${symbol}_${interval}_Persistent_Candles.csv"`);
  return res.send(csv);
});

/**
 * Historical OHLCV Candle Endpoint. Cache is accepted only when tagged as Dhan data.
 */
app.get('/api/market/history', async (req: Request, res: Response) => {
  if (!requireAuthenticated(req, res)) return;
  if (expensiveApiRateLimited(req.ip || req.socket.remoteAddress || 'unknown')) return res.status(429).json({ error: 'Too many historical-data requests. Wait a minute and try again.' });
  const symbol = ((req.query.symbol as string) || 'NIFTY').toUpperCase();
  const range = (req.query.range as string) || '1y';
  const rawInterval = (req.query.interval as string) || '1d';
  const interval = normalizeTimeframe(rawInterval);
  const startDate = typeof req.query.startDate === 'string' ? req.query.startDate : '';
  const endDate = typeof req.query.endDate === 'string' ? req.query.endDate : '';
  const exactDateRange = startDate || endDate ? { from: startDate, to: endDate } : undefined;
  if (exactDateRange && (!startDate || !endDate)) {
    return res.status(400).json({ error: 'Both startDate and endDate are required for an exact backtest history request.' });
  }
  const forceAppend = req.query.append === 'true';
  const broker = resolveRequestedBroker(req);
  const baseInterval: ValidTimeframe =
    interval === '30m' ? '15m' :
    interval === '4h' ? '1h' :
    interval === '1w' ? '1d' : interval;
  const requireFreshDhan = req.query.fresh === 'true';
  if (requireFreshDhan) {
    if (!isDhanConfigured()) {
      return res.status(503).json({ error: 'Live market data is temporarily unavailable. Contact support if the issue continues.' });
    }
    try {
      const to = exactDateRange?.to || new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      const dayCount = range === '5y' ? 1826 : range === '3y' ? 1096 : range === '2y' ? 731 : range === '1y' ? 366 : range === '6mo' ? 183 : range === '3mo' ? 93 : range === '2mo' ? 61 : range === '1mo' ? 32 : 8;
      const from = exactDateRange?.from || new Date(Date.parse(`${to}T00:00:00Z`) - dayCount * 86400000).toISOString().slice(0, 10);
      const candles = await fetchDhanHistoricalCandles(symbol, baseInterval, from, to);
      if (!candles || candles.length < 2) {
        return res.status(502).json({ error: `The market data service returned fewer than two historical candles for ${symbol} (${interval}, ${from} to ${to}).` });
      }
      const previous = readCachedCandles(symbol, baseInterval);
      const rangeStartTs = Date.parse(`${from}T00:00:00Z`);
      const rangeEndTs = Date.parse(`${to}T23:59:59.999Z`);
      const mergedCandles = [
        ...(previous?.candles || []).filter((candle) => candle.timestamp < rangeStartTs || candle.timestamp > rangeEndTs),
        ...candles,
      ].sort((a, b) => a.timestamp - b.timestamp);
      writeCachedCandles(symbol, baseInterval, mergedCandles, previous?.updateCount || 0);
      const finalCandles = interval === baseInterval
        ? candles
        : aggregateCandles(candles, interval);
      return res.json({ symbol, range, interval, baseInterval, dataProvider: 'platform-market-data', source: 'live-fetch', count: finalCandles.length, candles: finalCandles });
    } catch (err) {
      console.warn(`Dhan backtest history fetch failed for ${symbol}:`, err);
      const message = marketUserError(err, 'Historical data request failed.');
      return res.status(502).json({ error: `Historical market data is unavailable: ${message} No backtest was run.` });
    }
  }
  let dataProvider = 'dhan-api-v2';

  try {
    const storeResult = await getOrUpdateCandles(
      symbol,
      baseInterval,
      range,
      async (sym, rng, int) => {
        const fetched = await fetchCandlesViaDataBroker(sym, rng, normalizeTimeframe(int), broker);
        dataProvider = fetched.dataProvider;
        return fetched.candles;
      },
      forceAppend
    );

    if (storeResult.source === 'cache') {
      dataProvider = 'dhan-api-v2 persistent cache';
    }

    let finalCandles = storeResult.candles;
    if (interval !== baseInterval) {
      finalCandles = aggregateCandles(storeResult.candles, interval);
    }

    return res.json({
      symbol,
      range: storeResult.clampedRange,
      requestedRange: range,
      interval,
      baseInterval,
      dataProvider: 'platform-market-data',
      count: finalCandles.length,
      source: storeResult.source,
      wasClamped: storeResult.wasClamped,
      maxAllowed: storeResult.maxAllowed,
      meta: storeResult.meta,
      candles: finalCandles,
    });
  } catch (err) {
    console.warn(`CandleStore retrieval error for ${symbol}:`, err);
    return res.status(502).json({ error: marketUserError(err, 'Historical market data is unavailable.') });
  }
});

/** Fetch real, expired option contract candles for every configured strategy leg. */
function getFnoMissingRanges(
  spotCandles: Candle[],
  legSeries: Array<{ legId: string; candles: Candle[] }>
): Array<{ from: string; to: string; legIds: string[]; bars: number }> {
  const timestampsByLeg = new Map(legSeries.map((series) => [
    series.legId,
    new Set(series.candles.map((candle) => candle.timestamp)),
  ]));
  const ranges: Array<{ from: string; to: string; legIds: string[]; bars: number }> = [];
  let current: { from: string; to: string; legIds: string[]; bars: number } | null = null;
  let previousSpotIndex = -2;
  const formatTime = (timestamp: number) => new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(timestamp));

  for (let index = 0; index < spotCandles.length; index++) {
    const candle = spotCandles[index];
    const missingLegIds = legSeries
      .filter((series) => !timestampsByLeg.get(series.legId)?.has(candle.timestamp))
      .map((series) => series.legId)
      .sort();
    if (!missingLegIds.length) {
      current = null;
      previousSpotIndex = -2;
      continue;
    }
    if (current && previousSpotIndex === index - 1 && current.legIds.join(',') === missingLegIds.join(',')) {
      current.to = formatTime(candle.timestamp);
      current.bars++;
    } else {
      current = {
        from: formatTime(candle.timestamp),
        to: formatTime(candle.timestamp),
        legIds: missingLegIds,
        bars: 1,
      };
      ranges.push(current);
    }
    previousSpotIndex = index;
  }
  return ranges;
}

function tradingSessionDates(candles: Candle[]): string[] {
  return [...new Set(candles.map((candle) => candle.time.slice(0, 10)))]
    .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date))
    .sort();
}

app.post('/api/market/fno-backtest-history', async (req: Request, res: Response) => {
  if (!requireAuthenticated(req, res)) return;
  if (expensiveApiRateLimited(req.ip || req.socket.remoteAddress || 'unknown')) return res.status(429).json({ error: 'Too many options-history requests. Wait a minute and try again.' });
  if (!isDhanConfigured()) {
    return res.status(503).json({ error: 'Live market data is temporarily unavailable. Contact support if the issue continues.' });
  }
  const { symbol, interval, startDate, endDate, legs } = req.body || {};
  if (!symbol || !/^\d{4}-\d{2}-\d{2}$/.test(String(startDate || '')) || !/^\d{4}-\d{2}-\d{2}$/.test(String(endDate || '')) ||
      !Number.isFinite(Date.parse(`${startDate}T00:00:00Z`)) || !Number.isFinite(Date.parse(`${endDate}T00:00:00Z`)) || !Array.isArray(legs) || legs.length === 0) {
    return res.status(400).json({ error: 'Symbol, valid start/end dates, and at least one option leg are required.' });
  }
  if (String(startDate) > String(endDate)) {
    return res.status(400).json({ error: 'The start date must be on or before the end date.' });
  }
  if (!Array.isArray(legs) || legs.length > 6 || (Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86400000 > 366) {
    return res.status(400).json({ error: 'Historical option backtests support at most six legs and a one-year date window per request.' });
  }
  try {
    const requestedInterval = normalizeTimeframe(String(interval || '1m'));
    const baseInterval: ValidTimeframe = requestedInterval === '30m' ? '15m'
      : requestedInterval === '4h' || requestedInterval === '1d' || requestedInterval === '1w' ? '1h'
      : requestedInterval;
    const rawSpotCandles = await fetchDhanHistoricalCandles(String(symbol), baseInterval, String(startDate), String(endDate));
    const spotCandles = requestedInterval === baseInterval ? rawSpotCandles : aggregateCandles(rawSpotCandles, requestedInterval);
    if (!spotCandles || spotCandles.length < 2) {
      return res.status(422).json({ error: 'Fewer than two underlying candles were available for the selected dates. No option backtest was run.' });
    }
    // Use the actual underlying sessions to avoid requesting holidays or
    // weekends. The live rolling-options endpoint rejects wider windows even
    // though its published contract describes a 30-day maximum.
    const optionTradingDates = tradingSessionDates(rawSpotCandles);
    const legSeries: Array<{ legId: string; candles: Candle[] }> = [];
    for (const leg of legs as StrategyOptionLeg[]) {
      const rawOptionCandles = await fetchDhanExpiredOptionCandles(
        String(symbol), leg, String(startDate), String(endDate), baseInterval, optionTradingDates
      );
      legSeries.push({
        legId: String(leg.id),
        candles: requestedInterval === baseInterval ? rawOptionCandles : aggregateCandles(rawOptionCandles, requestedInterval),
      });
    }
    if (legSeries.some((series) => series.candles.length === 0)) {
      const missingLegIds = legSeries.filter((series) => series.candles.length === 0).map((series) => series.legId);
      return res.status(422).json({
        error: `No real option candles were available for leg(s) ${missingLegIds.join(', ')}. There are no complete timestamps to calculate an actual multi-leg result.`,
      });
    }
    const missingRanges = getFnoMissingRanges(spotCandles, legSeries);
    return res.json({ symbol, interval, source: 'platform-option-history', legSeries, missingRanges });
  } catch (err) {
    const message = marketUserError(err, 'Historical option data request failed.');
    console.warn('Dhan F&O history fetch failed:', err);
    return res.status(502).json({ error: message });
  }
});

/**
 * Real Options Historical OHLCV Endpoint
 * Computes institutional multi-timeframe options bars for any underlying index or stock
 */
app.get('/api/market/options-history', async (req: Request, res: Response) => {
  if (!requireAuthenticated(req, res)) return;
  if (expensiveApiRateLimited(req.ip || req.socket.remoteAddress || 'unknown')) return res.status(429).json({ error: 'Too many options-history requests. Wait a minute and try again.' });
  const symbol = ((req.query.symbol as string) || 'NIFTY').toUpperCase();
  const optionType = ((req.query.optionType as string) || 'CE').toUpperCase() as 'CE' | 'PE';
  const rawInterval = (req.query.interval as string) || '1d';
  const interval = normalizeTimeframe(rawInterval);
  const range = (req.query.range as string) || '1y';
  if (!isDhanConfigured()) return res.status(503).json({ error: 'Historical option data is temporarily unavailable. Contact support if the issue continues.' });
  try {
    const requested = interval;
    const baseInterval: ValidTimeframe = requested === '30m' ? '15m' :
      requested === '4h' || requested === '1d' || requested === '1w' ? '1h' : requested;
    const to = typeof req.query.endDate === 'string' ? req.query.endDate : new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const spanDays = range === '5y' ? 1826 : range === '3y' ? 1096 : range === '2y' ? 731 : range === '1y' ? 366 : range === '6mo' ? 183 : range === '3mo' ? 93 : range === '2mo' ? 61 : range === '1mo' ? 32 : 8;
    const from = typeof req.query.startDate === 'string' ? req.query.startDate : new Date(Date.parse(`${to}T00:00:00Z`) - spanDays * 86400000).toISOString().slice(0, 10);
    const expiryType = String(req.query.expiryType || 'CURRENT_WEEKLY');
    const underlyingCandles = await fetchDhanHistoricalCandles(symbol, baseInterval, from, to);
    const optionCandlesRaw = await fetchDhanExpiredOptionCandles(symbol, {
      id: 'options-inspector', optionType, expiryType, strikeSelection: 'ATM',
    }, from, to, baseInterval, tradingSessionDates(underlyingCandles));
    const optionsCandles = requested === baseInterval ? optionCandlesRaw : aggregateCandles(optionCandlesRaw, requested);
    if (!optionsCandles.length) return res.status(404).json({ error: 'No real option candles were available for this date window.' });

    return res.json({
      symbol,
      contract: `${symbol} ${expiryType} rolling ATM ${optionType}`,
      strike: null,
      optionType,
      range: `${from} to ${to}`,
      interval,
      dataProvider: 'platform-market-data',
      strikeSelection: 'ATM rolling contract',
      candles: optionsCandles,
      count: optionsCandles.length,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    const message = marketUserError(err, 'Historical option data is unavailable.');
    console.warn(`Dhan options history failed for ${symbol}:`, err);
    return res.status(502).json({ error: message });
  }
});

/**
 * Download Historical CSV Endpoint
 * Uses selected Data Broker + single persistent incremental cache file
 */
app.get('/api/market/download-csv', async (req: Request, res: Response) => {
  if (!requireAuthenticated(req, res)) return;
  if (expensiveApiRateLimited(req.ip || req.socket.remoteAddress || 'unknown')) return res.status(429).json({ error: 'Too many data-export requests. Wait a minute and try again.' });
  const symbol = ((req.query.symbol as string) || 'NIFTY').toUpperCase();
  const rawInterval = ((req.query.interval as string) || '1d').toLowerCase();
  const interval = normalizeTimeframe(rawInterval);
  const range = (req.query.range as string) || (interval === '1h' ? '1y' : '5y');
  const broker = resolveRequestedBroker(req);

  try {
    const baseInterval: ValidTimeframe =
      interval === '30m' ? '15m' :
      interval === '4h' ? '1h' :
      interval === '1w' ? '1d' : interval;

    const storeResult = await getOrUpdateCandles(
      symbol,
      baseInterval,
      range,
      async (sym, rng, int) => {
        const fetched = await fetchCandlesViaDataBroker(sym, rng, normalizeTimeframe(int), broker);
        return fetched.candles;
      }
    );

    let finalCandles = storeResult.candles;
    if (interval !== baseInterval) {
      finalCandles = aggregateCandles(storeResult.candles, interval);
    }

    let csv = 'Time,Timestamp,Open,High,Low,Close,Volume\n';
    for (const c of finalCandles) {
      csv += `${c.time},${c.timestamp},${c.open.toFixed(2)},${c.high.toFixed(2)},${c.low.toFixed(2)},${c.close.toFixed(2)},${c.volume}\n`;
    }

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${symbol}_${storeResult.clampedRange.toUpperCase()}_${interval.toUpperCase()}_Market_Data_Historical.csv"`
    );
    return res.send(csv);
  } catch (err) {
    console.warn('CSV export error:', err);
    res.status(500).json({ error: 'Failed to export historical CSV from incremental store' });
  }
});

/** Download real Dhan rolling option OHLCV/spot/strike/IV/OI history as CSV. */
app.get('/api/market/download-options-csv', async (req: Request, res: Response) => {
  if (!requireAuthenticated(req, res)) return;
  if (expensiveApiRateLimited(req.ip || req.socket.remoteAddress || 'unknown')) return res.status(429).json({ error: 'Too many data-export requests. Wait a minute and try again.' });
  const symbol = ((req.query.symbol as string) || 'NIFTY').toUpperCase();
  const optionType = ((req.query.optionType as string) || 'CE').toUpperCase() as 'CE' | 'PE';
  const rawInterval = (req.query.interval as string) || '1d';
  const interval = normalizeTimeframe(rawInterval);
  const range = (req.query.range as string) || '1y';
  try {
    const baseInterval: ValidTimeframe = interval === '30m' ? '15m' : interval === '4h' || interval === '1d' || interval === '1w' ? '1h' : interval;
    const to = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const days = range === '5y' ? 1826 : range === '3y' ? 1096 : range === '2y' ? 731 : range === '1y' ? 366 : range === '6mo' ? 183 : range === '3mo' ? 93 : range === '2mo' ? 61 : range === '1mo' ? 32 : 8;
    const from = new Date(Date.parse(`${to}T00:00:00Z`) - days * 86400000).toISOString().slice(0, 10);
    const expiryType = String(req.query.expiryType || 'CURRENT_WEEKLY');
    const underlyingCandles = await fetchDhanHistoricalCandles(symbol, baseInterval, from, to);
    const fetched = await fetchDhanExpiredOptionCandles(symbol, {
      id: 'options-export', optionType, expiryType, strikeSelection: 'ATM',
    }, from, to, baseInterval, tradingSessionDates(underlyingCandles));
    const optionsCandles = interval === baseInterval ? fetched : aggregateCandles(fetched, interval);
    if (!optionsCandles.length) return res.status(404).json({ error: 'No real option candles were available for this date window.' });

    let csv = 'Time,Timestamp,UnderlyingSpot,Strike,OptionType,ExpirySelection,Open,High,Low,Close,Volume,ImpliedVolatility,OpenInterest,ContractSeries\n';
    for (const c of optionsCandles) {
      csv += `${c.time},${c.timestamp},${c.underlyingSpot ?? ''},${c.strike ?? ''},${optionType},${expiryType},${c.open.toFixed(2)},${c.high.toFixed(2)},${c.low.toFixed(2)},${c.close.toFixed(2)},${c.volume},${c.iv ?? ''},${c.openInterest ?? ''},${c.contractSymbol ?? ''}\n`;
    }

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${symbol}_rolling_ATM_${optionType}_${interval.toUpperCase()}_Market_Data.csv"`
    );
    return res.send(csv);
  } catch (err) {
    console.warn('Options CSV export error:', err);
    res.status(502).json({ error: marketUserError(err, 'Failed to export historical option data.') });
  }
});

type ZipEntry = { name: string; body: Buffer };

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeZip(entries: ZipEntry[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name.replace(/\\/g, '/'), 'utf8');
    const compressed = deflateRawSync(entry.body);
    const checksum = crc32(entry.body);
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8); local.writeUInt32LE(checksum, 14); local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(entry.body.length, 22); local.writeUInt16LE(name.length, 26); name.copy(local, 30);
    localParts.push(local, compressed);
    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8); central.writeUInt16LE(8, 10); central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20); central.writeUInt32LE(entry.body.length, 24);
    central.writeUInt16LE(name.length, 28); central.writeUInt32LE(offset, 42); name.copy(central, 46);
    centralParts.push(central);
    offset += local.length + compressed.length;
  }
  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, centralDirectory, end]);
}

function financialMonthPath(date: string): string {
  const [year, month] = date.slice(0, 7).split('-').map(Number);
  const monthName = new Date(Date.UTC(year, month - 1, 1)).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' });
  const fiscalStart = month >= 4 ? year : year - 1;
  const financialYear = `FY${fiscalStart}-${String((fiscalStart + 1) % 100).padStart(2, '0')}`;
  return `${financialYear}/${year}-${String(month).padStart(2, '0')}-${monthName}`;
}

function localSnapshotDate(iso: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(iso));
  const get = (key: string) => parts.find(part => part.type === key)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function localSnapshotTime(iso: string): string {
  return new Date(Date.parse(iso) + 330 * 60_000).toISOString().slice(11, 16);
}

const activeExportJobs = new Set<string>();
async function runSnapshotExportJob(id: string, ownerId: string): Promise<void> {
  if (activeExportJobs.has(id)) return;
  const job = getExportJob(id, ownerId);
  if (!job || ['complete','downloaded','failed'].includes(job.status)) return;
  activeExportJobs.add(id);
  const startedAt = Date.now();
  try {
    const { symbol, startDate, endDate, optionTypes, offsets } = job.params as {
      symbol: string; startDate: string; endDate: string; optionTypes: string[]; offsets: number[];
    };
    updateExportJob(id, ownerId, { status: 'running', phase: 'Reading imported history and captured snapshots', startedAt, updatedAt: Date.now(), progress: 0, total: 0 });
    const rows = readOptionSnapshots(symbol, startDate, endDate, offsets, optionTypes);
    const archiveRows = symbol === 'NIFTY' ? readHistoricalOptionRows(symbol, startDate, endDate, offsets, optionTypes) : [];
    const total = rows.length + archiveRows.length;
    const unmappedLegacyRows = symbol === 'NIFTY' ? countUnmappedHistoricalOptionRows(symbol, startDate, endDate, optionTypes) : 0;
    if (!total) {
      if (unmappedLegacyRows) throw new Error(`${unmappedLegacyRows.toLocaleString()} imported option rows exist in this period, but cached NIFTY spot candles are missing, so their ATM offsets cannot be calculated.`);
      throw new Error('No matching historical option bars or captured option-chain snapshots exist in this date range. Import a legacy TXT/ZIP option archive or start the live collector.');
    }
    updateExportJob(id, ownerId, { total, phase: 'Preparing monthly strike CSVs', updatedAt: Date.now() });
    const groups = new Map<string, unknown[][]>();
    const headers = ['Date','Time','Timestamp','Symbol','Expiry','UnderlyingSpot','Strike','ATMOffset','OptionType','Open','High','Low','Close','LastPrice','Volume','OpenInterest','ImpliedVolatility','Bid','Ask','Delta','Gamma','Theta','Vega','Source'];
    let progress = 0;
    const append = (day: string, optionType: string, offset: number, csvRow: unknown[]) => {
      const monthPath = financialMonthPath(day);
      const strikeLabel = offset === 0 ? 'ATM' : `ATM${offset > 0 ? '+' : ''}${offset}`;
      const key = `${monthPath}/${optionType}_${strikeLabel}.csv`;
      const group = groups.get(key) || [headers]; group.push(csvRow); groups.set(key, group);
    };
    for (const row of archiveRows) {
      if (row.offset == null || row.underlyingSpot == null) continue;
      append(row.tradingDate, row.optionType, row.offset, [row.tradingDate,row.time,row.timestamp,row.symbol,'',row.underlyingSpot,row.strike,row.offset,row.optionType,row.open,row.high,row.low,row.close,'',row.volume,'','','','','','','','',`TXT archive: ${row.sourceFile}`]);
      progress++;
      if (progress % 500 === 0 || progress === total) {
        const elapsed = Date.now() - startedAt;
        updateExportJob(id, ownerId, { progress, phase: 'Writing monthly strike CSVs', updatedAt: Date.now(), estimatedRemainingMs: Math.round(elapsed * (total - progress) / progress) });
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    }
    for (const row of rows) {
      const day = localSnapshotDate(row.capturedAt);
      append(day, row.optionType, row.offset, [day,localSnapshotTime(row.capturedAt),Date.parse(row.capturedAt),row.symbol,row.expiry,row.underlyingPrice,row.strike,row.offset,row.optionType,'','','','',row.lastPrice,row.volume,row.openInterest,row.impliedVolatility,row.bid,row.ask,row.delta,row.gamma,row.theta,row.vega,'Dhan option-chain snapshot']);
      progress++;
      if (progress % 500 === 0 || progress === total) {
        const elapsed = Date.now() - startedAt;
        updateExportJob(id, ownerId, { progress, phase: 'Writing monthly strike CSVs', updatedAt: Date.now(), estimatedRemainingMs: progress ? Math.round(elapsed * (total - progress) / progress) : null });
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    }
    const entries: ZipEntry[] = [];
    for (const [name, records] of groups) {
      records.sort((a, b) => a === headers ? -1 : b === headers ? 1 : Number(a[2]) - Number(b[2]));
      const body = Buffer.from('\uFEFF' + records.map(row => row.map(value => `"${String(value ?? '').replace(/"/g,'""')}"`).join(',')).join('\r\n'), 'utf8');
      entries.push({ name, body });
    }
    const strikeLabel = (offset: number) => offset === 0 ? 'ATM' : `ATM${offset > 0 ? '+' : ''}${offset}`;
    const requestedSeries = optionTypes.flatMap(type => offsets.map(offset => `${type}_${strikeLabel(offset)}`));
    const includedSeries = new Set([...groups.keys()].map(name => name.slice(name.lastIndexOf('/') + 1).replace(/\.csv$/i, '')));
    const missingSeries = requestedSeries.filter(name => !includedSeries.has(name));
    const manifest = [
      `${symbol} historical option archive`,
      `Requested dates: ${startDate} to ${endDate}`,
      `Requested option side/offset series: ${requestedSeries.length}`,
      `Series with data: ${includedSeries.size}`,
      `Requested series with no rows in this period: ${missingSeries.length ? missingSeries.join(', ') : 'None'}`,
      `Imported contract rows excluded because no matching NIFTY spot minute was available: ${unmappedLegacyRows.toLocaleString()}`,
      'CSV files contain actual imported option OHLCV bars and/or captured option-chain snapshots. Missing contract history is not synthesized.',
    ].join('\r\n');
    entries.push({ name: 'README.txt', body: Buffer.from(manifest, 'utf8') });
    const outputDir = path.resolve(process.cwd(), 'data', 'exports'); fs.mkdirSync(outputDir, { recursive: true });
    const outputPath = path.join(outputDir, `${id}.zip`);
    fs.writeFileSync(outputPath, makeZip(entries));
    updateExportJob(id, ownerId, { status: 'complete', phase: 'Archive ready', progress: total, total, updatedAt: Date.now(), estimatedRemainingMs: 0, outputPath, error: null });
  } catch (error) {
    updateExportJob(id, ownerId, { status: 'failed', phase: 'Export failed', updatedAt: Date.now(), estimatedRemainingMs: null, error: error instanceof Error ? error.message : 'Historical export failed.' });
  } finally { activeExportJobs.delete(id); }
}

app.post('/api/admin/market-data/historical-option-imports', (req: Request, res: Response, next: NextFunction) => {
  if (!requireAdmin(req, res)) return;
  express.raw({ type: ['application/zip', 'application/x-zip-compressed', 'application/octet-stream', 'text/plain'], limit: '50mb' })(req, res, next);
}, (req: Request, res: Response) => {
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) return res.status(400).json({ error: 'Choose a non-empty ZIP or TXT option history file.' });
  let requestedName = req.get('x-file-name') || 'option-history.zip';
  try { requestedName = decodeURIComponent(requestedName); } catch { /* keep the safe raw header */ }
  const fileName = requestedName.replace(/\\/g, '/').split('/').pop() || 'option-history.zip';
  const extension = fileName.toLowerCase().endsWith('.zip') ? 'zip' : fileName.toLowerCase().endsWith('.txt') ? 'txt' : null;
  if (!extension) return res.status(400).json({ error: 'Upload a .zip archive or a .txt contract history file.' });
  const user = getSessionUser(req.headers.cookie)!;
  const job = createHistoricalOptionImport(user.id, fileName, extension);
  try {
    fs.writeFileSync(job.filePath, req.body, { flag: 'wx' });
    setImmediate(() => { void runHistoricalOptionImport(job.id, user.id); });
  } catch (error) {
    updateHistoricalOptionImport(job.id, user.id, { status: 'failed', phase: 'Could not save upload', updatedAt: Date.now(), error: error instanceof Error ? error.message : 'Could not save uploaded archive.' });
    return res.status(500).json({ error: 'Could not save uploaded archive.' });
  }
  const { filePath: _filePath, ownerId: _ownerId, ...publicJob } = job;
  return res.status(202).json(publicJob);
});

app.get('/api/admin/market-data/historical-option-archive', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  return res.json(historicalOptionArchiveStatus());
});

app.get('/api/admin/market-data/historical-option-imports/:id', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const user = getSessionUser(req.headers.cookie)!;
  const job = getHistoricalOptionImport(req.params.id, user.id);
  if (!job) return res.status(404).json({ error: 'Historical option import not found.' });
  if (job.status === 'queued' || job.status === 'running') setImmediate(() => { void runHistoricalOptionImport(job.id, user.id); });
  const { filePath: _filePath, ownerId: _ownerId, ...publicJob } = job;
  return res.json(publicJob);
});

resumeHistoricalOptionImports();

app.post('/api/admin/market-data/export-jobs', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const symbol = String(req.body?.symbol || '').trim().toUpperCase();
  const startDate = String(req.body?.startDate || ''); const endDate = String(req.body?.endDate || '');
  const rawTypes = Array.isArray(req.body?.optionTypes) ? req.body.optionTypes : [];
  const rawStrikes = Array.isArray(req.body?.strikeSelection) ? req.body.strikeSelection : [];
  const optionTypes = [...new Set<string>((rawTypes as unknown[]).map(value => String(value).toUpperCase()))];
  const labels = [...new Set<string>((rawStrikes as unknown[]).map(value => String(value).toUpperCase()))];
  if (!['NIFTY','BANKNIFTY','FINNIFTY','MIDCPNIFTY','SENSEX'].includes(symbol) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate) || startDate > endDate ||
      !Number.isFinite(Date.parse(`${startDate}T00:00:00Z`)) || !Number.isFinite(Date.parse(`${endDate}T00:00:00Z`)) ||
      !optionTypes.length || optionTypes.some(type => !['CE','PE'].includes(type)) || !labels.length || labels.length > 201 ||
      labels.some(label => !/^(ATM|ATM\+(?:[1-9]\d?|100)|ATM-(?:[1-9]\d?|100))$/.test(label))) {
    return res.status(400).json({ error: 'Select an index, valid dates, one or both option sides, and strike offsets from ATM to ATM ±100.' });
  }
  const offsets = labels.map(label => label === 'ATM' ? 0 : (label.startsWith('ATM-') ? -1 : 1) * Number(label.slice(4)));
  const job = createExportJob(getSessionUser(req.headers.cookie)!.id, { symbol, startDate, endDate, optionTypes, offsets });
  setImmediate(() => { void runSnapshotExportJob(job.id, job.ownerId); });
  return res.status(202).json(job);
});

app.get('/api/admin/market-data/export-jobs/:id', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const user = getSessionUser(req.headers.cookie)!;
  const job = getExportJob(req.params.id, user.id);
  if (!job) return res.status(404).json({ error: 'Export job not found.' });
  if (job.status === 'queued' || job.status === 'running') setImmediate(() => { void runSnapshotExportJob(job.id, user.id); });
  const { outputPath: _path, ...publicJob } = job;
  return res.json(publicJob);
});

app.get('/api/admin/market-data/export-jobs/:id/download', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const user = getSessionUser(req.headers.cookie)!;
  const job = getExportJob(req.params.id, user.id);
  if (!job) return res.status(404).json({ error: 'Export job not found.' });
  if (job.status !== 'complete' || !job.outputPath || !fs.existsSync(job.outputPath)) return res.status(409).json({ error: 'The archive is not ready to download yet.' });
  res.setHeader('Cache-Control', 'no-store');
  updateExportJob(job.id, user.id, { status: 'downloading', phase: 'Sending archive', updatedAt: Date.now() });
  res.download(job.outputPath, `${job.params.symbol}_historical_options.zip`, error => {
    if (error) {
      updateExportJob(job.id, user.id, { status: 'complete', phase: 'Archive ready to retry', updatedAt: Date.now() });
      return;
    }
    try { fs.rmSync(job.outputPath!, { force: true }); } catch {}
    updateExportJob(job.id, user.id, { status: 'downloaded', phase: 'Downloaded', updatedAt: Date.now(), outputPath: null });
  });
});

for (const job of listRecoverableExportJobs()) setTimeout(() => { void runSnapshotExportJob(job.id, job.ownerId); }, 0).unref();

/** Admin-only archive export. Files are partitioned by Indian financial year/month and cached server-side. */
app.get('/api/admin/market-data/export.zip', async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const kind = String(req.query.kind || 'option');
  const symbol = String(req.query.symbol || '').trim().toUpperCase();
  const intervalRaw = String(req.query.interval || '1m');
  const startDate = String(req.query.startDate || '');
  const endDate = String(req.query.endDate || '');
  if (!['index', 'spot', 'option'].includes(kind) || !/^[A-Z0-9._-]{1,32}$/.test(symbol) ||
      !/^(1m|5m|15m|30m|1h|4h|1d|1w)$/.test(intervalRaw) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate) || startDate > endDate) {
    return res.status(400).json({ error: 'Choose an instrument, supported interval and valid start/end dates.' });
  }
  if (!isDhanConfigured()) return res.status(503).json({ error: 'Configure and verify the platform market-data account first.' });
  const interval = normalizeTimeframe(intervalRaw);
  const baseInterval: ValidTimeframe = interval === '30m' ? '15m' : interval === '4h' ? '1h' : interval === '1w' ? '1d' : interval;
  try {
    const files: ZipEntry[] = [];
    const asCsv = (rows: unknown[][]) => Buffer.from('\uFEFF' + rows.map(row => row.map(value => `"${String(value ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n'), 'utf8');
    const addMonthFiles = (candles: Candle[], filename: string, headers: string[], rowFor: (candle: Candle) => unknown[]) => {
      const monthGroups = new Map<string, Candle[]>();
      for (const candle of candles) {
        const monthPath = financialMonthPath(candle.time);
        const group = monthGroups.get(monthPath) || [];
        group.push(candle); monthGroups.set(monthPath, group);
      }
      for (const [monthPath, group] of monthGroups) {
        files.push({ name: `${monthPath}/${filename}.csv`, body: asCsv([headers, ...group.map(rowFor)]) });
      }
    };
    if (kind === 'option') {
      if (!['1m', '5m', '15m', '30m', '1h'].includes(interval)) {
        return res.status(400).json({ error: 'Rolling option history supports minute and hourly intervals only.' });
      }
      const spot = await fetchDhanHistoricalCandles(symbol, baseInterval, startDate, endDate);
      const priorSpot = readCachedCandles(symbol, baseInterval);
      writeCachedCandles(symbol, baseInterval, mergeAndAppendCandles(priorSpot?.candles || [], spot), priorSpot?.updateCount || 0);
      const rawSelections = Array.isArray(req.query.strikeSelection) ? req.query.strikeSelection : [req.query.strikeSelection || 'ATM'];
      const selections = [...new Set(rawSelections.map(value => String(value).toUpperCase()))];
      if (!selections.length || selections.length > 21 || selections.some(selection => !/^(ATM|ATM\+[1-9]|ATM\+10|ATM-[1-9]|ATM-10)$/.test(selection))) {
        return res.status(400).json({ error: 'Strike selection must be ATM or a supported ATM offset from 1 to 10.' });
      }
      const rawTypes = Array.isArray(req.query.optionType) ? req.query.optionType : [req.query.optionType || 'CE'];
      const optionTypes = [...new Set(rawTypes.map(value => String(value).toUpperCase()))];
      if (!optionTypes.length || optionTypes.some(type => type !== 'CE' && type !== 'PE')) return res.status(400).json({ error: 'Choose CE, PE, or both.' });
      if (selections.length * optionTypes.length > 42) return res.status(400).json({ error: 'Choose no more than 42 option side and strike combinations per archive.' });
      const expiryType = String(req.query.expiryType || 'CURRENT_WEEKLY').toUpperCase();
      if (!['CURRENT_WEEKLY', 'CURRENT_MONTHLY'].includes(expiryType)) return res.status(400).json({ error: 'Choose weekly or monthly rolling expiry.' });
      for (const selection of selections) for (const optionType of optionTypes) {
        const raw = await fetchDhanExpiredOptionCandles(symbol, {
          id: 'admin-archive-export', optionType, expiryType, strikeSelection: selection,
        }, startDate, endDate, baseInterval, tradingSessionDates(spot));
        const candles = interval === baseInterval ? raw : aggregateCandles(raw, interval);
        if (!candles.length) continue;
        addMonthFiles(candles, `${optionType}_${selection}`, ['Time','Timestamp','UnderlyingSpot','Strike','OptionType','ExpiryCycle','Open','High','Low','Close','Volume','ImpliedVolatility','OpenInterest'], c => [c.time,c.timestamp,c.underlyingSpot,c.strike,optionType,expiryType,c.open,c.high,c.low,c.close,c.volume,c.iv,c.openInterest]);
      }
    } else {
      const raw = await fetchDhanHistoricalCandles(symbol, baseInterval, startDate, endDate);
      const prior = readCachedCandles(symbol, baseInterval);
      writeCachedCandles(symbol, baseInterval, mergeAndAppendCandles(prior?.candles || [], raw), prior?.updateCount || 0);
      const candles = interval === baseInterval ? raw : aggregateCandles(raw, interval);
      if (!candles.length) return res.status(404).json({ error: 'No candles were returned for that instrument and date range.' });
      addMonthFiles(candles, kind === 'index' ? 'INDEX_OHLCV' : 'SPOT_OHLCV', ['Symbol','Time','Timestamp','Open','High','Low','Close','Volume'], c => [symbol,c.time,c.timestamp,c.open,c.high,c.low,c.close,c.volume]);
    }
    if (!files.length) return res.status(404).json({ error: 'No candles were returned for the selected instruments and date range.' });
    const archive = makeZip(files);
    const safeName = `${symbol}_${kind}_${interval}_${startDate}_${endDate}`.replace(/[^A-Z0-9_-]/gi, '_');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}.zip"`);
    res.setHeader('Cache-Control', 'no-store');
    return res.send(archive);
  } catch (error) {
    console.warn('Admin historical dataset export failed:', error);
    return res.status(502).json({ error: marketUserError(error, 'Could not fetch this historical dataset.') });
  }
});

/** No personal broker adapters are configured; never report a fabricated connection. */
app.post('/api/broker/test-connection', (_req: Request, res: Response) => {
  return res.status(503).json({ error: 'Personal broker connectivity is not available yet. No credentials were checked and no orders can be sent.' });
});

/**
 * Admin-Only: Strategy Data Interval Error Analysis Endpoint
 * Inspects Dhan-backed persistent cache coverage and anomalous bars.
 */
app.get('/api/admin/data-diagnostics', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const symbol = ((req.query.symbol as string) || 'NIFTY').toUpperCase();
  const rawInterval = (req.query.interval as string) || '1d';
  const interval = normalizeTimeframe(rawInterval);
  const range = (req.query.range as string) || '1y';
  const strategyId = (req.query.strategyId as string) || '';
  const strategyName = (req.query.strategyName as string) || `${symbol} Strategy`;
  const segment = ((req.query.segment as string) || 'FNO').toUpperCase() as 'EQUITY' | 'FNO';

  const baseInterval: ValidTimeframe =
      interval === '30m' ? '15m' :
    interval === '4h' ? '1h' :
    interval === '1w' ? '1d' : interval;

  const { clampedRange, wasClamped, maxAllowed } = clampRangeForInterval(range, baseInterval);
  const stored = readCachedCandles(symbol, baseInterval);
  const candles = stored?.candles || [];
  const expectedMinBars = Math.min(20, getExpectedBarsForRange(clampedRange, baseInterval));

  let anomalyCount = 0;
  for (const c of candles) {
    const closeRef = Math.max(1, c.close || 1);
    const wickRatio = (c.high - c.low) / closeRef;
    if (wickRatio > 0.08 || c.low > c.high) {
      anomalyCount += 1;
    }
  }

  const diagnostic = analyzeStrategyDataInterval({
    strategy: {
      id: strategyId,
      name: strategyName,
      symbol,
      segment: segment as 'EQUITY' | 'FNO',
    },
    interval,
    range,
    dataBroker: activeDataBroker,
    dhanConfigured: isDhanConfigured(),
    fyersConfigured: false,
    cacheMeta: stored
      ? {
          totalStoredBars: candles.length,
          earliestBarTime: candles[0]?.time,
          latestBarTime: candles[candles.length - 1]?.time,
          hasWickAnomaly: anomalyCount > 0,
        }
      : null,
  });

  res.json({
    symbol,
    interval,
    baseInterval,
    range,
    clampedRange,
    activeDataBroker,
    diagnostic,
    cacheMeta: stored
      ? {
          fileName: `${symbol}_${baseInterval}.json`,
          totalStoredBars: candles.length,
          earliestBarTime: candles[0]?.time || 'N/A',
          latestBarTime: candles[candles.length - 1]?.time || 'N/A',
        }
      : null,
    timestamp: new Date().toISOString(),
  });
});

/**
 * Live Broker Execution Dispatch (Buy-First Sequenced + Condition Validated)
 */
app.post('/api/broker/live-deploy', (req: Request, res: Response) => {
  return res.status(501).json({
    success: false,
    error: 'No real broker order adapter is connected to this server. No order was sent and no live bot was armed.',
  });
});

/**
 * Global Emergency Kill Switch Endpoint
 */
app.post('/api/broker/kill-switch', (req: Request, res: Response) => {
  if (!requireAuthenticated(req, res)) return;
  return res.status(501).json({ success: false, brokerDisconnected: false, engineHalted: false, brokerPositionsSquaredOff: false,
    message: 'No server-side execution engine or personal broker adapter is connected. Only local paper bot state can be stopped.' });
});

// In production, serve the dist folder; in development, Vite handles frontend
if (process.env.NODE_ENV === 'production') {
  app.use(express.static(path.resolve(__dirname, 'dist')));
  app.get('*', (_req: Request, res: Response) => {
    res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
  });
} else {
  const { createServer } = await import('vite');
  const vite = await createServer({
    server: { middlewareMode: true },
    appType: 'spa',
  });
  app.use(vite.middlewares);
}

function listen(port: number, fallbackAttempts = 0): void {
  const httpServer = app.listen(port, () => {
    console.log(`Server listening on http://localhost:${port}`);
  });

  httpServer.on('error', (error: Error & { code?: string }) => {
    if (error.code === 'EADDRINUSE' && process.env.NODE_ENV !== 'production' && fallbackAttempts < 20) {
      const nextPort = port + 1;
      console.warn(`Port ${port} is already in use; trying development port ${nextPort}.`);
      listen(nextPort, fallbackAttempts + 1);
      return;
    }
    if (error.code === 'EADDRINUSE') {
      console.error(`Port ${port} is already in use. Stop the existing listener or configure another PORT.`);
    } else {
      console.error(`Could not start the app server on port ${port}:`, error.message);
    }
    process.exit(1);
  });
}

listen(Number(PORT));
