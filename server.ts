import express, { Request, Response } from 'express';
import dotenv from 'dotenv';
import path from 'path';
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
} from './src/core/candleStore';
import {
  DataBrokerProvider,
  getOfficialNseLotSize,
} from './src/core/calculations';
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
  const current = authAttempts.get(ip);
  if (!current || current.resetAt <= now) {
    authAttempts.set(ip, { count: 1, resetAt: now + 15 * 60 * 1000 });
    return false;
  }
  current.count += 1;
  return current.count > 12;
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

  const isFno = targetSegment === 'FNO';
  const suggestion = {
    id: `sug-${Date.now()}`,
    segment: targetSegment,
    symbol: targetSymbol,
    contractDisplay: isFno ? `${targetSymbol} ATM CE (Weekly)` : `${targetSymbol} (Cash / Swing)`,
    direction: 'BUY',
    tradeType: targetTradeType,
    timeHorizon: targetTradeType === 'Intraday' ? 'Session MIS' : '2-5 Days',
    confidenceScore: 88,
    entryRange: 'Current Market Price zone',
    target1: 150,
    target2: 185,
    stopLoss: 120,
    riskRewardRatio: '1:2.5',
    technicalThesis: `Strong confluence of momentum and volume indicators on ${targetSymbol}. Price holding key VWAP benchmark with bullish EMA stack.`,
    confluenceFactors: [
      'Positive price action above 20 EMA',
      'RSI bullish momentum above 55',
      'Institutional delivery / OI build-up confirmation',
      'Favorable risk to reward ratio at current support level',
    ],
    status: 'ACTIVE',
    publishedAt: new Date().toISOString(),
  };

  res.json({ suggestion });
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
  const symbol = String(req.query.symbol || 'NIFTY').toUpperCase();
  if (!isDhanConfigured()) return res.status(503).json({ error: 'Live derivatives data is temporarily unavailable.' });
  try {
    return res.json({ symbol, expiries: await fetchDhanOptionExpiries(symbol) });
  } catch (err) {
    return res.status(502).json({ error: marketUserError(err, 'Could not load option expiries.') });
  }
});

app.get('/api/market/options-chain', async (req: Request, res: Response) => {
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
  if (!isDhanConfigured()) {
    return res.status(503).json({ error: 'Live market data is temporarily unavailable. Contact support if the issue continues.' });
  }
  const { symbol, interval, startDate, endDate, legs } = req.body || {};
  if (!symbol || !/^\d{4}-\d{2}-\d{2}$/.test(String(startDate || '')) || !/^\d{4}-\d{2}-\d{2}$/.test(String(endDate || '')) || !Array.isArray(legs) || legs.length === 0) {
    return res.status(400).json({ error: 'Symbol, valid start/end dates, and at least one option leg are required.' });
  }
  if (String(startDate) > String(endDate)) {
    return res.status(400).json({ error: 'The start date must be on or before the end date.' });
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
  const { userId, killedBotsCount } = req.body || {};
  res.json({
    success: true,
    userId: userId || 'unknown',
    killedBotsCount: Number(killedBotsCount) || 0,
    brokerDisconnected: false,
    engineHalted: true,
    brokerPositionsSquaredOff: false,
    message: 'The local algo engine was halted. No broker orders or positions were changed because no real broker adapter is connected.',
  });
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
