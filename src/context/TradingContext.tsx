import React, { createContext, useContext, useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  AISuggestion,
  BacktestMetrics,
  Candle,
  ExecutedTrade,
  ExecutionBrokerProvider,
  LiveDeployConditions,
  MarketSegment,
  PaperBot,
  Strategy,
  UserBrokerConnection,
  UserProfile,
  UserRole,
  UserTradingSettings,
  SubscriptionTier,
} from '../types/trading';
import {
  INITIAL_INSTRUMENTS,
  INITIAL_STRATEGIES,
  INITIAL_SUGGESTIONS,
  INITIAL_USERS,
  MarketInstrument,
} from '../data/mockMarketData';
import {
  calculateIndianCharges,
  canUserDeployBot,
  resolveFnoContractDetails,
  formatToIST,
  DataBrokerProvider,
} from '../core/calculations';
import { getExpectedBarsForRange } from '../core/marketDataRanges';
import { executeHistoricalBacktest, generateSimulationTimeline, SimulationResult } from '../core/backtestEngine';
import {
  FyersSessionHealth,
  FyersValidityEvaluation,
  evaluateFyersSessionHealth,
  shouldTriggerFyersReloginPrompt,
} from '../core/fyersTokenGuard';
import {
  buildSequencedOrderPlan,
  estimateStrategyRequiredMargin,
  orderLegsBuyFirst,
  validateLiveDeployEligibility,
  validateTradeMargin,
} from '../core/executionGuards';

const DEFAULT_USER_SETTINGS: UserTradingSettings = {
  squareOffOnSlJump: true,
  enforceBuyFirstOrder: true,
  defaultProductType: 'MIS',
  maxDailyLossINR: 25000,
  emailAlertsEnabled: true,
  telegramAlertsEnabled: false,
  defaultSlippagePercent: 0.05,
  autoSquareOffTime: '15:15',
  requirePasswordOnKillSwitch: true,
  tradeNotifications: true,
};

const UNPRICED_INSTRUMENTS: MarketInstrument[] = INITIAL_INSTRUMENTS.map((instrument) => ({
  ...instrument, lastPrice: 0, change: 0, changePercent: 0,
  high: 0, low: 0, open: 0, prevClose: 0, volume: 'N/A',
}));

const DEFAULT_BROKER_CONNECTION: UserBrokerConnection = {
  broker: 'zerodha',
  clientId: '',
  apiKey: '',
  apiSecret: '',
  isConnected: false,
  adminApproved: false,
  adminConnectionRequested: false,
  connectionStatus: 'DISCONNECTED',
  availableLiveMargin: 0,
};

function readWorkspaceValue<T>(userId: string, key: string, fallback: T): T {
  try {
    const saved = localStorage.getItem(`algotrade:${userId}:${key}`);
    return saved ? JSON.parse(saved) as T : fallback;
  } catch { return fallback; }
}

function normalizeUsers(users: UserProfile[]): UserProfile[] {
  return users.map((u) => {
    const seed = INITIAL_USERS.find((s) => s.id === u.id || s.email === u.email);
    return {
      ...seed,
      ...u,
      executionPassword: undefined,
      settings: {
        ...DEFAULT_USER_SETTINGS,
        ...(seed?.settings || {}),
        ...(u.settings || {}),
      },
      brokerConnection: {
        ...DEFAULT_BROKER_CONNECTION,
        broker: u.brokerConnection?.broker || seed?.brokerConnection?.broker || DEFAULT_BROKER_CONNECTION.broker,
        clientId: '', apiKey: '', apiSecret: '', isConnected: false,
        adminApproved: false, adminConnectionRequested: false,
        connectionStatus: 'DISCONNECTED', availableLiveMargin: 0,
      },
    };
  });
}

function profileFromAuthUser(authUser: { id: string; name: string; email: string; role: UserRole; tier: SubscriptionTier }): UserProfile {
  return {
    id: authUser.id, name: authUser.name, email: authUser.email, role: authUser.role,
    tier: authUser.tier, phone: '', virtualBalance: 1_000_000, utilizedMargin: 0,
    createdAt: new Date().toISOString(), status: 'active', settings: DEFAULT_USER_SETTINGS,
    brokerConnection: DEFAULT_BROKER_CONNECTION,
  };
}

export interface HistoricalFetchResponse {
  candles: Candle[];
  source: string;
  broker?: DataBrokerProvider;
  dataProvider?: string;
  wasClamped: boolean;
  maxAllowed: string;
  range: string;
  error?: string;
  meta?: {
    fileName: string;
    symbol: string;
    interval: string;
    totalStoredBars: number;
    newlyAppendedBars: number;
    earliestBarTime: string;
    latestBarTime: string;
    lastUpdatedIso: string;
  };
}

interface TradingContextType {
  currentUser: UserProfile;
  allUsers: UserProfile[];
  isAuthenticated: boolean;
  isAuthModalOpen: boolean;
  setIsAuthModalOpen: (open: boolean) => void;
  login: (identifier: string, password: string, mode?: 'login' | 'register', name?: string) => Promise<{ success: boolean; role: UserRole; message: string }>;
  logout: () => void;
  verifyActionPassword: (password: string) => Promise<boolean>;
  changeAccountPassword: (currentPassword: string, newPassword: string) => Promise<{ success: boolean; message: string }>;
  activeSegment: 'ALL' | MarketSegment;
  setActiveSegment: (segment: 'ALL' | MarketSegment) => void;
  instruments: MarketInstrument[];
  strategies: Strategy[];
  paperBots: PaperBot[];
  tradeHistory: ExecutedTrade[];
  aiSuggestions: AISuggestion[];
  isUpgradeModalOpen: boolean;
  setIsUpgradeModalOpen: (open: boolean) => void;

  // Real-time & Historical Data Management
  dataBroker: DataBrokerProvider;
  setDataBroker: (broker: DataBrokerProvider) => Promise<void>;
  activeQuoteSource: string;
  fyersStatus: any | null;
  kotakStatus: any | null;
  fyersSessionHealth: FyersSessionHealth;
  fyersReloginReason: string | null;
  isCheckingFyersSession: boolean;
  checkFyersTokenValidity: (options?: {
    triggerReloginOnFailure?: boolean;
    forcePrompt?: boolean;
  }) => Promise<FyersValidityEvaluation>;
  dismissFyersReloginBanner: () => void;
  refreshBrokerStatuses: () => Promise<void>;
  dataSourceMode: 'live' | 'simulated';
  liveFeedError: string | null;
  setDataSourceMode: (mode: 'live' | 'simulated') => void;
  isLiveFeedActive: boolean;
  liveFeedLatency: number;
  isDataManagerOpen: boolean;
  setIsDataManagerOpen: (open: boolean) => void;
  refreshLiveQuotes: (overrideBroker?: DataBrokerProvider) => Promise<void>;
  fetchHistoricalData: (symbol: string, range?: string, interval?: string) => Promise<Candle[]>;
  fetchHistoricalDataWithMeta: (
    symbol: string,
    range?: string,
    interval?: string,
    forceAppend?: boolean,
    overrideBroker?: DataBrokerProvider,
    requireFreshFyers?: boolean,
    exactDateRange?: { from: string; to: string }
  ) => Promise<HistoricalFetchResponse>;

  // Risk Governance, Kill Switch, Profile, Settings, & Broker Execution
  algoEngineHalted: boolean;
  isKillSwitchModalOpen: boolean;
  setIsKillSwitchModalOpen: (open: boolean) => void;
  lastRiskAlert: string | null;
  clearRiskAlert: () => void;
  updateUserProfile: (patch: {
    name?: string;
    email?: string;
    phone?: string;
  }) => { success: boolean; message: string };
  updateUserSettings: (patch: Partial<UserTradingSettings>) => void;
  toggleBrokerConnection: (enable: boolean) => { success: boolean; message: string };
  requestAdminBrokerConnection: (broker?: ExecutionBrokerProvider) => Promise<{ success: boolean; message: string }>;
  deployLiveBot: (
    strategyId: string,
    conditions: LiveDeployConditions,
    password: string
  ) => Promise<{
    success: boolean;
    message: string;
    requiresAdminBrokerContact?: boolean;
  }>;
  killSingleBot: (botId: string) => { success: boolean; message: string };
  executeGlobalKillSwitch: (
    password: string
  ) => Promise<{ success: boolean; message: string; squaredOffCount: number }>;
  resumeAlgoEngine: () => void;

  // Actions
  switchUserRole: (role: UserRole) => void;
  setUserTier: (userId: string, tier: SubscriptionTier) => Promise<{ success: boolean; message: string }>;
  addStrategy: (strategy: Strategy) => void;
  deployBot: (strategyId: string, capitalINR?: number) => { success: boolean; message: string };
  pauseBot: (botId: string) => void;
  resumeBot: (botId: string) => void;
  squareOffBot: (botId: string) => void;
  deleteBot: (botId: string) => void;
  updateBot: (botId: string, updates: Partial<PaperBot>) => void;
  deleteStrategy: (strategyId: string) => void;
  updateStrategy: (strategy: Strategy) => void;
  killAllBots: () => void;
  publishSuggestion: (suggestion: AISuggestion) => void;
  runBacktest: (strategy: Strategy, periodMonths?: number, customCandles?: Candle[]) => BacktestMetrics;
  runTickSimulation: (
    strategy: Strategy,
    periodMonths?: number,
    customCandles?: Candle[],
    dateFilter?: { startDate?: string; endDate?: string },
    optionCandlesByLeg?: Record<string, Candle[]>
  ) => SimulationResult;
  selectedInstrument: MarketInstrument;
  setSelectedInstrument: (inst: MarketInstrument) => void;
}

const TradingContext = createContext<TradingContextType | undefined>(undefined);

export const TradingProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [allUsers, setAllUsers] = useState<UserProfile[]>(() => normalizeUsers(INITIAL_USERS));

  const [currentUserId, setCurrentUserId] = useState<string>(() => {
    return 'user-trader-1';
  });

  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(() => {
    return false;
  });

  const [isAuthModalOpen, setIsAuthModalOpen] = useState<boolean>(false);

  const [activeSegment, setActiveSegment] = useState<'ALL' | MarketSegment>('ALL');
  const [instruments, setInstruments] = useState<MarketInstrument[]>(UNPRICED_INSTRUMENTS);
  const [selectedInstrument, setSelectedInstrument] = useState<MarketInstrument>(UNPRICED_INSTRUMENTS[0]);

  const [strategies, setStrategies] = useState<Strategy[]>(() => readWorkspaceValue('user-trader-1', 'strategies', INITIAL_STRATEGIES));

  const [paperBots, setPaperBots] = useState<PaperBot[]>(() => readWorkspaceValue('user-trader-1', 'bots', []));

  const [tradeHistory, setTradeHistory] = useState<ExecutedTrade[]>(() => readWorkspaceValue('user-trader-1', 'trades', []));

  const [aiSuggestions, setAiSuggestions] = useState<AISuggestion[]>(() => {
    return readWorkspaceValue('user-trader-1', 'suggestions', INITIAL_SUGGESTIONS);
  });

  const [isUpgradeModalOpen, setIsUpgradeModalOpen] = useState(false);

  const [algoEngineHalted, setAlgoEngineHalted] = useState<boolean>(() => {
    return false;
  });
  const [isKillSwitchModalOpen, setIsKillSwitchModalOpen] = useState<boolean>(false);
  const [lastRiskAlert, setLastRiskAlert] = useState<string | null>(null);
  const clearRiskAlert = useCallback(() => setLastRiskAlert(null), []);

  const [dataBroker, setDataBrokerState] = useState<DataBrokerProvider>(() => {
    return 'dhan';
  });
  const [activeQuoteSource, setActiveQuoteSource] = useState<string>('Not connected');
  const [fyersStatus, setFyersStatus] = useState<any | null>(null);
  const [kotakStatus, setKotakStatus] = useState<any | null>(null);
  const [fyersSessionHealth, setFyersSessionHealth] = useState<FyersSessionHealth>('unconfigured');
  const [fyersReloginReason, setFyersReloginReason] = useState<string | null>(null);
  const [isCheckingFyersSession, setIsCheckingFyersSession] = useState<boolean>(false);
  const [dataSourceMode, setDataSourceMode] = useState<'live' | 'simulated'>('live');
  const [liveFeedError, setLiveFeedError] = useState<string | null>(null);
  const [isLiveFeedActive, setIsLiveFeedActive] = useState<boolean>(false);
  const [liveFeedLatency, setLiveFeedLatency] = useState<number>(0);
  const [isDataManagerOpen, setIsDataManagerOpen] = useState<boolean>(false);
  const hasTriggeredAutoReloginRef = useRef<boolean>(false);

  const loadWorkspace = (userId: string) => {
    setStrategies(readWorkspaceValue(userId, 'strategies', INITIAL_STRATEGIES));
    setPaperBots(readWorkspaceValue<PaperBot[]>(userId, 'bots', []).filter((bot) => bot.userId === userId && bot.executionMode === 'PAPER'));
    setTradeHistory(readWorkspaceValue(userId, 'trades', []));
    setAiSuggestions(readWorkspaceValue(userId, 'suggestions', INITIAL_SUGGESTIONS));
    setAlgoEngineHalted(false);
  };

  useEffect(() => {
    let cancelled = false;
    fetch('/api/auth/session', { credentials: 'same-origin' })
      .then(async (response) => response.ok ? response.json() : null)
      .then(async (payload) => {
        if (cancelled || !payload?.user) return;
        const authUser = payload.user;
        const account = profileFromAuthUser(authUser);
        loadWorkspace(account.id);
        if (authUser.role === 'admin') {
          const response = await fetch('/api/admin/users', { credentials: 'same-origin' });
          const accounts = response.ok ? (await response.json()).users : [];
          const traderProfiles = accounts.map((user: any) => profileFromAuthUser(user));
          setAllUsers([account, ...traderProfiles]);
        } else {
          setAllUsers([account]);
        }
        setCurrentUserId(account.id);
        setIsAuthenticated(true);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    localStorage.setItem(`algotrade:${currentUserId}:strategies`, JSON.stringify(strategies));
  }, [currentUserId, strategies]);

  useEffect(() => {
    localStorage.setItem(`algotrade:${currentUserId}:bots`, JSON.stringify(paperBots));
  }, [currentUserId, paperBots]);

  useEffect(() => {
    localStorage.setItem(`algotrade:${currentUserId}:trades`, JSON.stringify(tradeHistory));
  }, [currentUserId, tradeHistory]);

  useEffect(() => {
    localStorage.setItem(`algotrade:${currentUserId}:suggestions`, JSON.stringify(aiSuggestions));
  }, [currentUserId, aiSuggestions]);

  // Enforce strict role security: if not authenticated, never allow admin role
  const currentUser = useMemo(() => {
    const found = allUsers.find((u) => u.id === currentUserId) || allUsers[0];
    if (!isAuthenticated && found.role === 'admin') {
      return allUsers.find((u) => u.role === 'trader') || allUsers[0];
    }
    return found;
  }, [allUsers, currentUserId, isAuthenticated]);

  const refreshBrokerStatuses = async () => {
    try {
      const dhanRes = await fetch('/api/dhan/status').catch(() => null);
      if (dhanRes?.ok) setFyersStatus(await dhanRes.json());
    } catch {
      // ignore offline status polling error
    }
  };

  const dismissFyersReloginBanner = useCallback(() => {
    setFyersReloginReason(null);
  }, []);

  /**
   * Automated Fyers Session Validity Job:
   * Validates daily Fyers OAuth token on app load, sign-in, broker switch, and 60s intervals.
   * Triggers the re-login flow automatically when expired (06:30 AM IST) or rejected.
   */
  const checkFyersTokenValidity = useCallback(
    async (options?: {
      triggerReloginOnFailure?: boolean;
      forcePrompt?: boolean;
    }): Promise<FyersValidityEvaluation> => {
      setIsCheckingFyersSession(true);
      try {
        const res = await fetch('/api/fyers/validate-session', { method: 'POST' });
        if (!res.ok) {
          const fallbackEval: FyersValidityEvaluation = {
            health: 'unconfigured',
            needsRelogin: false,
            reason: 'Unable to reach Fyers session validation endpoint.',
          };
          setFyersSessionHealth(fallbackEval.health);
          return fallbackEval;
        }

        const data = await res.json();
        if (data.status) {
          setFyersStatus(data.status);
        }

        const evaluation: FyersValidityEvaluation =
          data.evaluation || evaluateFyersSessionHealth(data.status, data.handshake);

        setFyersSessionHealth(evaluation.health);

        if (evaluation.needsRelogin) {
          setFyersReloginReason(evaluation.reason);
          // Data broker re-login flow is strictly an Admin panel task
          const isAdminUser = isAuthenticated && currentUser.role === 'admin';
          const shouldOpenFlow =
            isAdminUser &&
            (options?.forcePrompt ||
              (options?.triggerReloginOnFailure !== false &&
                shouldTriggerFyersReloginPrompt({
                  isAuthenticated,
                  dataBroker,
                  evaluation,
                  alreadyPromptedThisCycle: hasTriggeredAutoReloginRef.current,
                })));

          if (shouldOpenFlow) {
            hasTriggeredAutoReloginRef.current = true;
            setIsDataManagerOpen(true);
          }
        } else {
          setFyersReloginReason(null);
          hasTriggeredAutoReloginRef.current = false;
        }

        return evaluation;
      } catch {
        const offlineEval: FyersValidityEvaluation = {
          health: 'unconfigured',
          needsRelogin: false,
          reason: 'Network error during Fyers token validation.',
        };
        return offlineEval;
      } finally {
        setIsCheckingFyersSession(false);
      }
    },
    [isAuthenticated, dataBroker, currentUser.role]
  );

  const setDataBroker = async (broker: DataBrokerProvider) => {
    setDataBrokerState('dhan');
    try {
      await fetch('/api/market/data-broker', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ broker: 'dhan' }),
      });
    } catch {
      // server sync fallback
    }
    await refreshLiveQuotes('dhan');
  };

  const refreshLiveQuotes = async (overrideBroker?: DataBrokerProvider) => {
    const broker: DataBrokerProvider = 'dhan';
    const t0 = performance.now();
    try {
      const res = await fetch('/api/market/quotes');
      if (res.ok) {
        const data = await res.json();
        setLiveFeedError(null);
        const latency = Math.round(performance.now() - t0);
        setLiveFeedLatency(latency);
        setIsLiveFeedActive(true);
        if (data.source) {
          setActiveQuoteSource(data.source);
        }

        if (Array.isArray(data.quotes) && data.quotes.length > 0) {
          setSelectedInstrument((current) => {
            const live = data.quotes.find((quote: any) => quote.symbol === current.symbol);
            return live ? { ...current, ...live } : current;
          });
          setInstruments((prev) => {
            const quoteMap = new Map(data.quotes.map((q: any) => [q.symbol, q]));
            return prev.map((inst) => {
              const live = quoteMap.get(inst.symbol) as any;
              if (live) {
                return {
                  ...inst,
                  lastPrice: live.lastPrice,
                  change: live.change,
                  changePercent: live.changePercent,
                  high: live.high,
                  low: live.low,
                  open: live.open,
                  prevClose: live.prevClose,
                  updatedAt: live.updatedAt,
                  volume: live.volume || 'N/A',
                };
              }
              return inst;
            });
          });
        }
      } else {
        const data = await res.json().catch(() => ({}));
        setLiveFeedError(data.error || `Live market quote request failed (HTTP ${res.status}).`);
        setIsLiveFeedActive(false);
        setInstruments(UNPRICED_INSTRUMENTS);
        setSelectedInstrument((current) => UNPRICED_INSTRUMENTS.find((item) => item.symbol === current.symbol) || UNPRICED_INSTRUMENTS[0]);
      }
    } catch (err) {
      console.warn('Live market quote request failed; quote values were cleared:', err);
      setLiveFeedError(err instanceof Error ? err.message : 'Could not reach the Dhan quote service.');
      setIsLiveFeedActive(false);
      setInstruments(UNPRICED_INSTRUMENTS);
      setSelectedInstrument((current) => UNPRICED_INSTRUMENTS.find((item) => item.symbol === current.symbol) || UNPRICED_INSTRUMENTS[0]);
    }
  };

  /**
   * On-Demand Historical Candle Fetch + Incremental Append with full storage metadata
   */
  const fetchHistoricalDataWithMeta = async (
    symbol: string,
    range: string = '1y',
    interval: string = '1d',
    forceAppend: boolean = false,
    overrideBroker?: DataBrokerProvider,
    requireFreshFyers: boolean = false,
    exactDateRange?: { from: string; to: string }
  ): Promise<HistoricalFetchResponse> => {
    const broker = overrideBroker || dataBroker;
    try {
      const url = `/api/market/history?symbol=${encodeURIComponent(symbol)}&range=${encodeURIComponent(
        range
      )}&interval=${encodeURIComponent(interval)}${
        forceAppend ? '&append=true' : ''
      }${requireFreshFyers ? '&fresh=true' : ''}${exactDateRange ? `&startDate=${encodeURIComponent(exactDateRange.from)}&endDate=${encodeURIComponent(exactDateRange.to)}` : ''}`;
      const res = await fetch(url);
      const responseData = await res.json().catch(() => ({}));
      if (res.ok) {
        const data = responseData;
        if (Array.isArray(data.candles) && data.candles.length > 0) {
          return {
            candles: data.candles,
            source: data.source || 'cache',
            broker: data.broker || broker,
            dataProvider: data.dataProvider || broker,
            wasClamped: Boolean(data.wasClamped),
            maxAllowed: data.maxAllowed || (interval === '1h' ? '1y' : '5y'),
            range: data.range || range,
            meta: data.meta,
          };
        }
      }
      return {
        candles: [], source: 'fetch-error', broker, dataProvider: 'platform-market-data',
        wasClamped: false, maxAllowed: interval === '1h' ? '2y' : '5y', range,
        error: responseData.error || `Historical data request failed (${res.status}).`,
      };
    } catch (err) {
      console.warn('Failed to fetch real historical data from API:', err);
    }

    return {
      candles: [],
      source: 'offline-cache-pending',
      broker,
      dataProvider: 'offline-cache-pending',
      wasClamped: false,
      maxAllowed: interval === '1h' || interval === '4h' ? '2y' : '5y',
      range,
      error: 'Could not reach the historical data service.',
    };
  };

  const fetchHistoricalData = async (
    symbol: string,
    range: string = '1y',
    interval: string = '1d'
  ): Promise<Candle[]> => {
    const resp = await fetchHistoricalDataWithMeta(symbol, range, interval, false);
    return resp.candles;
  };

  // Lock market data routing to Dhan; data feeds never fall back to another broker or generated prices.
  useEffect(() => {
    refreshBrokerStatuses();
    fetch('/api/market/data-broker', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ broker: 'dhan' }),
    }).catch(() => {});
  }, []);

  useEffect(() => {
    refreshLiveQuotes(dataBroker);
    const interval = setInterval(() => refreshLiveQuotes(dataBroker), 4000);
    return () => clearInterval(interval);
  }, [dataSourceMode, dataBroker]);

  useEffect(() => {
    const interval = setInterval(() => {
      setPaperBots((prevBots) =>
        prevBots.map((bot) => {
          if (bot.status !== 'active' || !bot.activePosition) return bot;
          const inst = instruments.find((i) => i.symbol === bot.symbol);
          if (!isLiveFeedActive || !inst || !Number.isFinite(inst.lastPrice) || inst.lastPrice <= 0 || bot.segment === 'FNO') return bot;
          const currentPrice = inst.lastPrice;
          const grossPnl =
            bot.activePosition.side === 'BUY'
              ? (currentPrice - bot.activePosition.entryPrice) * bot.activePosition.quantity
              : (bot.activePosition.entryPrice - currentPrice) * bot.activePosition.quantity;
          const pnlPercent = Number(
            (((currentPrice - bot.activePosition.entryPrice) / bot.activePosition.entryPrice) * 100).toFixed(2)
          );

          return {
            ...bot,
            currentPnl: Number(grossPnl.toFixed(2)),
            currentPnlPercent: pnlPercent,
            activePosition: {
              ...bot.activePosition,
              currentPrice,
            },
          };
        })
      );
    }, 2000);
    return () => clearInterval(interval);
  }, [instruments, isLiveFeedActive]);

  /** Server session assigns account identity and role. */
  const login = async (identifier: string, password: string, mode: 'login' | 'register' = 'login', name = '') => {
    try {
      const response = await fetch(`/api/auth/${mode}`, {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(mode === 'register' ? { name, email: identifier, password } : { email: identifier, password }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.user) {
        return { success: false, role: 'trader' as UserRole, message: payload.error || 'Authentication failed.' };
      }
      const authUser = payload.user;
      const account = profileFromAuthUser(authUser);
      loadWorkspace(account.id);
      if (authUser.role === 'admin') {
        const usersResponse = await fetch('/api/admin/users', { credentials: 'same-origin' });
        const accounts = usersResponse.ok ? (await usersResponse.json()).users : [];
        setAllUsers([account, ...accounts.map((user: any) => profileFromAuthUser(user))]);
      } else {
        setAllUsers([account]);
      }
      setCurrentUserId(account.id);
      setIsAuthenticated(true);
      return { success: true, role: authUser.role as UserRole, message: mode === 'register' ? 'Account created securely.' : `Signed in as ${authUser.name}.` };
    } catch {
      return { success: false, role: 'trader' as UserRole, message: 'Could not reach the account service.' };
    }
  };

  const logout = () => {
    fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
    setIsAuthenticated(false);
    setCurrentUserId('user-trader-1');
  };

  const verifyActionPassword = async (password: string): Promise<boolean> => {
    try {
      const response = await fetch('/api/auth/verify-password', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      return response.ok;
    } catch { return false; }
  };

  const changeAccountPassword = async (currentPassword: string, newPassword: string) => {
    try {
      const response = await fetch('/api/auth/change-password', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const payload = await response.json().catch(() => ({}));
      return response.ok ? { success: true, message: 'Account password updated.' } : { success: false, message: payload.error || 'Could not update password.' };
    } catch { return { success: false, message: 'Could not reach the account service.' }; }
  };

  const switchUserRole = (_role: UserRole) => { /* Role changes require a server authenticated account. */ };

  const setUserTier = async (userId: string, tier: SubscriptionTier) => {
    try {
      const response = await fetch(`/api/admin/users/${encodeURIComponent(userId)}/tier`, {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tier }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) return { success: false, message: payload.error || 'Only an administrator can change account tiers.' };
    setAllUsers((prev) => {
      const next = prev.map((u) => (u.id === userId ? { ...u, tier } : u));
      return next;
    });
      return { success: true, message: 'Account tier updated.' };
    } catch { return { success: false, message: 'Could not reach the account service.' }; }
  };

  const addStrategy = (strategy: Strategy) => {
    setStrategies((prev) => [strategy, ...prev]);
  };

  const updateUserProfile = (patch: {
    name?: string;
    email?: string;
    phone?: string;
  }) => {
    setAllUsers((prev) =>
      prev.map((u) => {
        if (u.id !== currentUser.id) return u;
        return {
          ...u,
          name: patch.name !== undefined ? patch.name : u.name,
          email: patch.email !== undefined ? patch.email : u.email,
          phone: patch.phone !== undefined ? patch.phone : u.phone,
        };
      })
    );
    return { success: true, message: 'Profile details updated.' };
  };

  const updateUserSettings = (patch: Partial<UserTradingSettings>) => {
    setAllUsers((prev) =>
      prev.map((u) => {
        if (u.id !== currentUser.id) return u;
        return {
          ...u,
          settings: {
            ...DEFAULT_USER_SETTINGS,
            ...(u.settings || {}),
            ...patch,
          },
        };
      })
    );
  };

  const requestAdminBrokerConnection = async (broker?: ExecutionBrokerProvider) => {
    if (!broker) return { success: false, message: 'Choose a broker before sending a support request.' };
    try {
      const response = await fetch('/api/broker/link-requests', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ broker }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) return { success: false, message: payload.error || 'Could not send the broker-link request.' };
    setAllUsers((prev) =>
      prev.map((u) => {
        if (u.id !== currentUser.id) return u;
        return {
          ...u,
          brokerConnection: {
            ...(u.brokerConnection || DEFAULT_BROKER_CONNECTION),
            ...(broker ? { broker } : {}),
            adminConnectionRequested: true,
            connectionStatus: 'PENDING_ADMIN',
            isConnected: false,
          },
        };
      })
    );
    return {
      success: true,
      message: payload.message || 'Your request was sent to administrator support. This does not connect a broker or enable real orders.',
    };
    } catch {
      return { success: false, message: 'Could not reach administrator support. No broker-link request was sent.' };
    }
  };

  const toggleBrokerConnection = (enable: boolean) => {
    const conn = currentUser.brokerConnection || DEFAULT_BROKER_CONNECTION;
    if (enable) {
      const msg = 'Live order routing is not enabled for this account. Keep using virtual trading until a secure personal broker adapter is linked and verified.';
      setLastRiskAlert(msg);
      return { success: false, message: msg };
    }
    setAllUsers((prev) =>
      prev.map((u) => {
        if (u.id !== currentUser.id) return u;
        return {
          ...u,
          brokerConnection: {
            ...(u.brokerConnection || DEFAULT_BROKER_CONNECTION),
            isConnected: false,
            connectedAt: undefined,
          },
        };
      })
    );
    return {
      success: true,
      message: `Live connection switched OFF (${conn.broker.toUpperCase()}).`,
    };
  };

  const deployBot = (strategyId: string, capitalINR: number = 50000): { success: boolean; message: string } => {
    if (algoEngineHalted) {
      const msg = 'Algo Engine is currently HALTED by the Emergency Kill Switch. Reset engine before deploying strategies.';
      setLastRiskAlert(msg);
      return { success: false, message: msg };
    }

    const strat = strategies.find((s) => s.id === strategyId);
    if (!strat) return { success: false, message: 'Strategy not found' };

    const userActiveBots = paperBots.filter(
      (b) => b.userId === currentUser.id && b.status === 'active'
    ).length;

    const validation = canUserDeployBot(userActiveBots, currentUser.tier);
    if (!validation.allowed) {
      setIsUpgradeModalOpen(true);
      return { success: false, message: validation.reason || 'Upgrade required' };
    }

    const inst = instruments.find((i) => i.symbol === strat.symbol) || instruments[0];
    if (!isLiveFeedActive || !inst || !Number.isFinite(inst.lastPrice) || inst.lastPrice <= 0) {
      return { success: false, message: 'Cannot deploy: a verified live market quote for this underlying is not currently available.' };
    }
    if (strat.segment === 'FNO') {
      return { success: false, message: 'Cannot deploy an F&O paper bot yet: live option-contract quotes are not connected to the bot execution loop. No underlying-price premium estimate will be used.' };
    }
    // Rule 7: Insufficient Margin Fallback (Virtual Paper Trades)
    const availableVirtualMargin = Math.max(
      0,
      currentUser.virtualBalance - currentUser.utilizedMargin
    );
    const estRequiredMargin = Math.max(
      capitalINR,
      estimateStrategyRequiredMargin(strat, inst.lastPrice)
    );
    const marginCheck = validateTradeMargin({
      tradeKind: 'VIRTUAL_PAPER',
      availableMargin: availableVirtualMargin,
      requiredMargin: estRequiredMargin,
      symbol: strat.symbol,
    });
    if (!marginCheck.allowed) {
      const msg = marginCheck.reason || 'Insufficient margin to deploy strategy.';
      setLastRiskAlert(msg);
      return { success: false, message: msg };
    }

    // Rule 8: Always Buy First Then Sell sequencing
    const orderPlan = buildSequencedOrderPlan(strat, inst.lastPrice);
    const orderSequenceStrings = orderPlan.map(
      (p) => `#${p.sequenceNumber} ${p.action} ${p.label} (${p.quantity} qty)`
    );

    let contractDisplay = strat.symbol;
    let initialPrice = inst.lastPrice;
    let qty = strat.equityShares || 50;
    let side: 'BUY' | 'SELL' = 'BUY';
    let stopLossPrice = Number((initialPrice * (1 - (strat.stopLossPercent || 15) / 100)).toFixed(2));
    let targetPrice = Number((initialPrice * (1 + (strat.targetPercent || 30) / 100)).toFixed(2));

    if (strat.strategyType === 'MULTI_LEG_OPTIONS' && strat.multiLegs && strat.multiLegs.length > 0) {
      const orderedLegs = orderLegsBuyFirst(strat.multiLegs);
      const legSummary = orderedLegs
        .map((l) => `${l.action} ${l.targetPremium ? `₹${l.targetPremium}` : l.strikeSelection} ${l.optionType}`)
        .join(' → ');
      const expiryDesc = orderedLegs[0]?.expiryType === 'NEXT_WEEKLY' ? 'Next Wkly (+1)' : 'Current Wkly';
      const lots = orderedLegs[0]?.lots || 1;
      contractDisplay = `${strat.symbol} ${legSummary} (${lots}L · ${expiryDesc})`;
      const totalPremium = orderedLegs.reduce((acc, l) => acc + (l.targetPremium || 25), 0);
      initialPrice = totalPremium;
      const lotSize = orderedLegs[0]?.lotSize || 65;
      qty = lots * lotSize;
      side = orderedLegs[0]?.action === 'SELL' ? 'SELL' : 'BUY';
      const adjRule = strat.adjustmentRules?.[0];
      if (adjRule && adjRule.triggerValue) {
        stopLossPrice = adjRule.triggerValue * orderedLegs.length;
      }
    } else if (strat.strategyType === 'ORB_BREAKOUT') {
      const orb = strat.orbConfig;
      contractDisplay = `${strat.symbol} ORB (${orb?.rangeStartTime || '09:15'}-${orb?.rangeEndTime || '09:30'}) Breakout`;
      initialPrice = inst.lastPrice;
      const lots = orb?.lots || 2;
      qty = lots * 65;
    } else if (strat.fnoConfig) {
      const details = resolveFnoContractDetails(strat.symbol, inst.lastPrice, strat.fnoConfig);
      contractDisplay = details.contractDisplay;
      initialPrice = details.initialPrice;
      qty = details.quantity;
      stopLossPrice = Number((initialPrice * (1 - (strat.stopLossPercent || 15) / 100)).toFixed(2));
      targetPrice = Number((initialPrice * (1 + (strat.targetPercent || 30) / 100)).toFixed(2));
    }

    const newBot: PaperBot = {
      id: `bot-${Date.now()}`,
      strategyId: strat.id,
      strategyName: strat.name,
      userId: currentUser.id,
      userName: currentUser.name,
      segment: strat.segment,
      symbol: strat.symbol,
      contractDisplay,
      status: 'active',
      allocatedCapital: capitalINR,
      requiredMargin: marginCheck.requiredMargin,
      executionMode: 'PAPER',
      orderSequenceLog: orderSequenceStrings,
      currentPnl: 0,
      currentPnlPercent: 0,
      tradesCount: 0,
      winCount: 0,
      activePosition: {
        side,
        entryPrice: initialPrice,
        currentPrice: initialPrice,
        quantity: qty,
        stopLoss: stopLossPrice,
        target: targetPrice,
        entryTime: formatToIST(Date.now()),
      },
      createdAt: new Date().toISOString(),
    };

    setAllUsers((prev) =>
      prev.map((u) =>
        u.id === currentUser.id
          ? { ...u, utilizedMargin: u.utilizedMargin + marginCheck.requiredMargin }
          : u
      )
    );
    setPaperBots((prev) => [newBot, ...prev]);
    setLastRiskAlert(null);
    return {
      success: true,
      message: `Bot deployed (${orderSequenceStrings[0] || 'BUY-First verified'}) for ${contractDisplay}!`,
    };
  };

  const deployLiveBot = async (
    strategyId: string,
    conditions: LiveDeployConditions,
    password: string
  ): Promise<{ success: boolean; message: string; requiresAdminBrokerContact?: boolean }> => {
    if (algoEngineHalted) {
      const msg = 'Algo Engine is HALTED due to Emergency Kill Switch. Reset engine before deploying live trades.';
      setLastRiskAlert(msg);
      return { success: false, message: msg };
    }

    const strat = strategies.find((s) => s.id === strategyId);
    if (!strat) return { success: false, message: 'Strategy not found.' };

    if (!(await verifyActionPassword(password))) {
      return { success: false, message: 'Account password verification failed. No deployment was attempted.' };
    }

    const inst = instruments.find((i) => i.symbol === strat.symbol) || instruments[0];
    if (!isLiveFeedActive || !inst || !Number.isFinite(inst.lastPrice) || inst.lastPrice <= 0) {
      return { success: false, message: 'Cannot deploy: a verified live quote for this underlying is not currently available.' };
    }
    const reqMargin = Math.max(
      conditions.capitalAllocated || 0,
      estimateStrategyRequiredMargin(strat, inst.lastPrice, conditions.lots)
    );

    const eligibility = validateLiveDeployEligibility({
      user: currentUser,
      strategy: strat,
      spotPrice: inst.lastPrice,
      algoEngineHalted,
      conditions,
      requirePasswordCheck: false,
    });

    if (!eligibility.allowed) {
      const errMsg = eligibility.reason || 'Live broker deployment blocked by risk governance.';
      setLastRiskAlert(errMsg);
      return {
        success: false,
        message: errMsg,
        requiresAdminBrokerContact: eligibility.code === 'CONTACT_ADMIN_CONNECT_BROKER',
      };
    }

    const orderPlan = buildSequencedOrderPlan(strat, inst.lastPrice);
    const orderSequenceStrings = orderPlan.map(
      (p) => `#${p.sequenceNumber} ${p.action} ${p.label} (${p.quantity} qty)`
    );
    const conn = currentUser.brokerConnection!;

    try {
      const dispatch = await fetch('/api/broker/live-deploy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          broker: conn.broker,
          strategyName: strat.name,
          symbol: strat.symbol,
          legs: strat.multiLegs || [],
          conditions,
        }),
      });
      const dispatchResult = await dispatch.json().catch(() => ({}));
      if (!dispatch.ok || dispatchResult.success !== true) {
        return { success: false, message: dispatchResult.error || 'Broker did not confirm a real order dispatch. No live bot was created.' };
      }
    } catch (error) {
      return { success: false, message: error instanceof Error ? error.message : 'Broker order dispatch could not be verified. No live bot was created.' };
    }

    const orderedLegs = strat.multiLegs && strat.multiLegs.length > 0 ? orderLegsBuyFirst(strat.multiLegs) : [];
    const contractDisplay =
      orderedLegs.length > 0
        ? `${strat.symbol} ${orderedLegs.map((l) => `${l.action} ${l.optionType}`).join(' → ')} [LIVE · ${conn.broker.toUpperCase()}]`
        : `${strat.symbol} [LIVE · ${conn.broker.toUpperCase()}]`;

    const lotSize = inst.lotSize || 65;
    const qty = strat.segment === 'FNO' ? (conditions.lots || 1) * lotSize : conditions.lots || 10;
    const entryPrice = inst.lastPrice;
    const slPrice = Number((entryPrice * (1 - (strat.stopLossPercent || 15) / 100)).toFixed(2));
    const tpPrice = Number((entryPrice * (1 + (strat.targetPercent || 30) / 100)).toFixed(2));

    const liveBot: PaperBot = {
      id: `live-bot-${Date.now()}`,
      strategyId: strat.id,
      strategyName: strat.name,
      userId: currentUser.id,
      userName: currentUser.name,
      segment: strat.segment,
      symbol: strat.symbol,
      contractDisplay,
      status: 'active',
      allocatedCapital: conditions.capitalAllocated,
      requiredMargin: reqMargin,
      executionMode: 'LIVE_BROKER',
      executionBroker: conn.broker,
      liveConditions: conditions,
      orderSequenceLog: orderSequenceStrings,
      currentPnl: 0,
      currentPnlPercent: 0,
      tradesCount: 0,
      winCount: 0,
      activePosition: {
        side: orderedLegs[0]?.action || 'BUY',
        entryPrice,
        currentPrice: entryPrice,
        quantity: qty,
        stopLoss: slPrice,
        target: tpPrice,
        entryTime: formatToIST(Date.now()),
      },
      createdAt: new Date().toISOString(),
    };

    setAllUsers((prev) =>
      prev.map((u) => {
        if (u.id !== currentUser.id || !u.brokerConnection) return u;
        return {
          ...u,
          brokerConnection: {
            ...u.brokerConnection,
            availableLiveMargin: Math.max(0, (u.brokerConnection.availableLiveMargin || 0) - reqMargin),
          },
        };
      })
    );
    setPaperBots((prev) => [liveBot, ...prev]);
    setLastRiskAlert(null);

    return {
      success: true,
      message: `Live deployment armed on ${conn.broker.toUpperCase()} (${conditions.executionStartTime}–${conditions.executionEndTime} IST). Order Sequence: ${orderSequenceStrings.join(' → ')}`,
    };
  };

  const pauseBot = (botId: string) => {
    setPaperBots((prev) => prev.map((b) => (b.id === botId ? { ...b, status: 'paused' } : b)));
  };

  const resumeBot = (botId: string) => {
    if (algoEngineHalted) {
      setLastRiskAlert('Algo Engine is halted by Global Kill Switch. Reset engine before resuming strategies.');
      return;
    }
    setPaperBots((prev) => prev.map((b) => (b.id === botId ? { ...b, status: 'active' } : b)));
  };

  const squareOffBot = (botId: string) => {
    const targetBot = paperBots.find((b) => b.id === botId);
    if (!targetBot) return;

    if (targetBot.activePosition) {
      const charges = calculateIndianCharges({
        segment: targetBot.segment,
        isOptions: targetBot.segment === 'FNO',
        buyPrice: targetBot.activePosition.entryPrice,
        sellPrice: targetBot.activePosition.currentPrice,
        quantity: targetBot.activePosition.quantity,
      });

      const newTrade: ExecutedTrade = {
        id: `tr-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        botId: targetBot.id,
        strategyName: targetBot.strategyName,
        segment: targetBot.segment,
        symbol: targetBot.symbol,
        contractDisplay: targetBot.contractDisplay,
        side: targetBot.activePosition.side,
        entryPrice: targetBot.activePosition.entryPrice,
        exitPrice: targetBot.activePosition.currentPrice,
        quantity: targetBot.activePosition.quantity,
        grossPnl: charges.grossPnl,
        brokerageAndTaxes: charges.totalCharges,
        netPnl: charges.netPnl,
        entryTime: targetBot.activePosition.entryTime,
        exitTime: formatToIST(Date.now()),
        status: 'SQUARED_OFF',
      };

      setTradeHistory((prev) => [newTrade, ...prev]);
    }

    // Release margin back to user
    const releaseAmount = targetBot.requiredMargin || targetBot.allocatedCapital || 0;
    if (releaseAmount > 0) {
      setAllUsers((prev) =>
        prev.map((u) => {
          if (u.id !== targetBot.userId) return u;
          if (targetBot.executionMode === 'LIVE_BROKER' && u.brokerConnection) {
            return {
              ...u,
              brokerConnection: {
                ...u.brokerConnection,
                availableLiveMargin: (u.brokerConnection.availableLiveMargin || 0) + releaseAmount,
              },
            };
          }
          return {
            ...u,
            utilizedMargin: Math.max(0, u.utilizedMargin - releaseAmount),
          };
        })
      );
    }

    setPaperBots((prev) =>
      prev.map((b) =>
        b.id === botId
          ? {
              ...b,
              status: 'stopped',
              tradesCount: targetBot.activePosition ? b.tradesCount + 1 : b.tradesCount,
              activePosition: undefined,
            }
          : b
      )
    );
  };

  // Rule 9: Individual Strategy Killing Switch
  const killSingleBot = (botId: string) => {
    const targetBot = paperBots.find((b) => b.id === botId);
    if (!targetBot) return { success: false, message: 'Strategy bot not found.' };
    squareOffBot(botId);
    setPaperBots((prev) =>
      prev.map((b) =>
        b.id === botId
          ? {
              ...b,
              status: 'stopped',
              killedIndividually: true,
              killedAt: formatToIST(Date.now()),
              activePosition: undefined,
            }
          : b
      )
    );
    return {
      success: true,
      message: `Individual Strategy Kill Switch triggered: Squared off and stopped "${targetBot.strategyName}".`,
    };
  };

  const deleteBot = (botId: string) => {
    const target = paperBots.find((b) => b.id === botId);
    if (target && target.activePosition) {
      squareOffBot(botId);
    }
    setPaperBots((prev) => {
      const next = prev.filter((b) => b.id !== botId);
      return next;
    });
  };

  const updateBot = (botId: string, updates: Partial<PaperBot>) => {
    setPaperBots((prev) => {
      const next = prev.map((b) => {
        if (b.id !== botId) return b;
        const updated = { ...b, ...updates };
        if (updates.activePosition && b.activePosition) {
          updated.activePosition = { ...b.activePosition, ...updates.activePosition };
        }
        return updated;
      });
      return next;
    });
  };

  const deleteStrategy = (strategyId: string) => {
    setStrategies((prev) => {
      const next = prev.filter((s) => s.id !== strategyId);
      return next;
    });
  };

  const updateStrategy = (updated: Strategy) => {
    setStrategies((prev) => {
      const next = prev.map((s) => (s.id === updated.id ? updated : s));
      return next;
    });
  };

  const killAllBots = () => {
    paperBots.forEach((bot) => {
      if (bot.activePosition) {
        squareOffBot(bot.id);
      }
    });
    setPaperBots((prev) => prev.map((b) => ({ ...b, status: 'stopped', activePosition: undefined })));
  };

  // Rule 6: Emergency Kill Switch (Squares off all trades, stops engine, disconnects broker — requires password)
  const executeGlobalKillSwitch = async (password: string) => {
    const passValid = await verifyActionPassword(password);
    if (!passValid) {
      return {
        success: false,
        message: 'Incorrect confirmation password. Kill switch verification failed.',
        squaredOffCount: 0,
      };
    }

    const activeCount = paperBots.filter((b) => b.status === 'active' || b.activePosition).length;
    killAllBots();
    setAlgoEngineHalted(true);

    // Disconnect broker for current user cleanly
    setAllUsers((prev) =>
      prev.map((u) => {
        if (u.id !== currentUser.id) return u;
        return {
          ...u,
          brokerConnection: {
            ...(u.brokerConnection || DEFAULT_BROKER_CONNECTION),
            isConnected: false,
          },
        };
      })
    );

    try {
      await fetch('/api/broker/kill-switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: currentUser.id, killedBotsCount: activeCount }),
      });
    } catch {
      // continue cleanly
    }

    const msg = `Local algo engine halted and ${activeCount} local bot state(s) stopped. No real broker positions were squared off; this server has no connected order adapter.`;
    setLastRiskAlert(msg);
    return { success: true, message: msg, squaredOffCount: activeCount };
  };

  const resumeAlgoEngine = () => {
    setAlgoEngineHalted(false);
    setLastRiskAlert(null);
  };

  const publishSuggestion = (suggestion: AISuggestion) => {
    setAiSuggestions((prev) => [suggestion, ...prev]);
  };

  const runBacktest = (
    strategy: Strategy,
    periodMonths: number = 6,
    customCandles?: Candle[]
  ): BacktestMetrics => {
    const candles = resolveStrategyCandles(strategy, periodMonths, customCandles);
    const availableCap = Math.max(0, currentUser.virtualBalance - currentUser.utilizedMargin);
    return executeHistoricalBacktest(candles, strategy, {
      initialCapital: availableCap > 0 ? availableCap : 100000,
      slippagePercent: currentUser.settings?.defaultSlippagePercent ?? 0.05,
      squareOffOnSlJump: currentUser.settings?.squareOffOnSlJump ?? true,
    });
  };

  const resolveStrategyCandles = (
    strategy: Strategy,
    periodMonths: number,
    customCandles?: Candle[]
  ): Candle[] => {
    if (customCandles && customCandles.length > 0) {
      return customCandles;
    }
    const range = periodMonths >= 36 ? '5y' : periodMonths >= 12 ? '1y' : periodMonths >= 6 ? '6mo' : '3mo';
    const sym = strategy?.symbol || 'NIFTY';
    return [];
  };

  const runTickSimulation = (
    strategy: Strategy,
    periodMonths: number = 6,
    customCandles?: Candle[],
    dateFilter?: { startDate?: string; endDate?: string },
    optionCandlesByLeg?: Record<string, Candle[]>
  ): SimulationResult => {
    const candles = resolveStrategyCandles(strategy, periodMonths, customCandles);
    const availableCap = Math.max(0, currentUser.virtualBalance - currentUser.utilizedMargin);
    return generateSimulationTimeline(strategy, candles, {
      initialCapital: availableCap > 0 ? availableCap : 100000,
      slippagePercent: currentUser.settings?.defaultSlippagePercent ?? 0.05,
      startDate: dateFilter?.startDate,
      endDate: dateFilter?.endDate,
      squareOffOnSlJump: currentUser.settings?.squareOffOnSlJump ?? true,
      optionCandlesByLeg,
      requireRealFnoData: strategy.segment === 'FNO' && (strategy.multiLegs?.length || 0) > 0,
    });
  };

  return (
    <TradingContext.Provider
      value={{
        currentUser,
        allUsers,
        isAuthenticated,
        isAuthModalOpen,
        setIsAuthModalOpen,
        login,
        logout,
        verifyActionPassword,
        changeAccountPassword,
        activeSegment,
        setActiveSegment,
        instruments,
        strategies,
        paperBots,
        tradeHistory,
        aiSuggestions,
        isUpgradeModalOpen,
        setIsUpgradeModalOpen,
        dataBroker,
        setDataBroker,
        activeQuoteSource,
        fyersStatus,
        kotakStatus,
        fyersSessionHealth,
        fyersReloginReason,
        isCheckingFyersSession,
        checkFyersTokenValidity,
        dismissFyersReloginBanner,
        refreshBrokerStatuses,
        dataSourceMode,
        liveFeedError,
        setDataSourceMode: () => setDataSourceMode('live'),
        isLiveFeedActive,
        liveFeedLatency,
        isDataManagerOpen,
        setIsDataManagerOpen,
        refreshLiveQuotes,
        fetchHistoricalData,
        fetchHistoricalDataWithMeta,
        algoEngineHalted,
        isKillSwitchModalOpen,
        setIsKillSwitchModalOpen,
        lastRiskAlert,
        clearRiskAlert,
        updateUserProfile,
        updateUserSettings,
        toggleBrokerConnection,
        requestAdminBrokerConnection,
        deployLiveBot,
        killSingleBot,
        executeGlobalKillSwitch,
        resumeAlgoEngine,
        switchUserRole,
        setUserTier,
        addStrategy,
        deployBot,
        pauseBot,
        resumeBot,
        squareOffBot,
        deleteBot,
        updateBot,
        deleteStrategy,
        updateStrategy,
        killAllBots,
        publishSuggestion,
        runBacktest,
        runTickSimulation,
        selectedInstrument,
        setSelectedInstrument,
      }}
    >
      {children}
    </TradingContext.Provider>
  );
};

export const useTrading = () => {
  const context = useContext(TradingContext);
  if (!context) {
    throw new Error('useTrading must be used within a TradingProvider');
  }
  return context;
};
