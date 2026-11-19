import React, { useState, useMemo } from 'react';
import { useTrading } from '../context/TradingContext';
import { LiveDeployConditions, Strategy } from '../types/trading';
import {
  buildSequencedOrderPlan,
  estimateStrategyRequiredMargin,
  validateTradeMargin,
} from '../core/executionGuards';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  CheckCircle2,
  Clock,
  Lock,
  Plug,
  ShieldCheck,
  X,
  Zap,
} from 'lucide-react';
import { Rupee } from './Currency';

interface LiveDeployModalProps {
  strategy: Strategy | null;
  onClose: () => void;
  onNavigateToSettings: () => void;
  onDeployedSuccess: () => void;
}

export const LiveDeployModal: React.FC<LiveDeployModalProps> = ({
  strategy,
  onClose,
  onNavigateToSettings,
  onDeployedSuccess,
}) => {
  const {
    currentUser,
    instruments,
    deployLiveBot,
    requestAdminBrokerConnection,
    toggleBrokerConnection,
  } = useTrading();

  const conn = currentUser.brokerConnection;
  const userSettings = currentUser.settings;

  const [execStartTime, setExecStartTime] = useState('09:15');
  const [execEndTime, setExecEndTime] = useState(strategy?.autoSquareOffTime || '15:15');
  const [productType, setProductType] = useState<'MIS' | 'NRML' | 'CNC'>(
    strategy?.productType || userSettings?.defaultProductType || 'MIS'
  );
  const [orderType, setOrderType] = useState<'MARKET' | 'LIMIT'>('MARKET');
  const [lots, setLots] = useState<number>(
    strategy?.multiLegs?.[0]?.lots || strategy?.fnoConfig?.numLots || 1
  );
  const [capitalAllocatedINR, setCapitalAllocatedINR] = useState<number>(100000);
  const [maxDailyLossINR, setMaxDailyLossINR] = useState<number>(
    userSettings?.maxDailyLossINR || 25000
  );
  const [password, setPassword] = useState('');
  const [statusMessage, setStatusMessage] = useState<{
    type: 'error' | 'info' | 'success';
    text: string;
  } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const inst = useMemo(
    () => instruments.find((i) => i.symbol === strategy?.symbol) || instruments[0],
    [instruments, strategy?.symbol]
  );

  const requiredMarginINR = useMemo(() => {
    if (!strategy) return 0;
    return Math.max(
      capitalAllocatedINR,
      estimateStrategyRequiredMargin(strategy, inst.lastPrice, lots)
    );
  }, [strategy, inst.lastPrice, capitalAllocatedINR, lots]);

  const orderSequence = useMemo(() => {
    if (!strategy) return [];
    return buildSequencedOrderPlan(strategy, inst.lastPrice);
  }, [strategy, inst.lastPrice]);

  if (!strategy) return null;

  const hasCredentials = Boolean(conn?.apiKey && conn?.clientId);
  const isAdminApproved = Boolean(conn?.adminApproved || currentUser.role === 'admin');
  const isBrokerOn = Boolean(conn?.isConnected);
  const liveRoutingAvailable = false;
  const availableLiveMargin = conn?.availableLiveMargin || 0;

  const marginCheck = validateTradeMargin({
    tradeKind: 'REAL_BROKER',
    availableMargin: availableLiveMargin,
    requiredMargin: requiredMarginINR,
    symbol: strategy.symbol,
  });

  const handleRequestAdmin = async () => {
    const res = await requestAdminBrokerConnection(conn?.broker);
    setStatusMessage({ type: 'info', text: res.message });
  };

  const handleDeployLive = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMessage(null);
    setIsSubmitting(true);
    try {
      const conditions: LiveDeployConditions = {
        broker: conn?.broker || 'fyers',
        executionStartTime: execStartTime,
        executionEndTime: execEndTime,
        productType,
        orderType,
        lots,
        capitalAllocated: capitalAllocatedINR,
        maxDailyLoss: maxDailyLossINR,
        squareOffOnSlJump: userSettings?.squareOffOnSlJump ?? true,
        buyFirstEnforced: true,
        deployedAt: new Date().toISOString(),
      };
      const res = await deployLiveBot(strategy.id, conditions, password);
      if (!res.success) {
        setStatusMessage({ type: 'error', text: res.message });
      } else {
        setStatusMessage({ type: 'success', text: res.message });
        setTimeout(() => {
          onDeployedSuccess();
          onClose();
        }, 700);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="live-deploy-title"
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
    >
      <div className="bg-[#0C111E] border border-slate-700/80 rounded-2xl w-full max-w-2xl p-6 shadow-2xl relative my-8">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Live Broker Deploy Modal"
          className="absolute top-4 right-4 text-slate-400 hover:text-white p-1.5 rounded-lg bg-slate-800/80"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Modal Header */}
        <div className="flex items-start gap-3 mb-5 pb-4 border-b border-slate-800">
          <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/40 flex items-center justify-center shrink-0">
            <Zap className="w-5 h-5 text-amber-400" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="live-deploy-title" className="text-base font-bold text-white">
                Live Deployment Unavailable
              </h2>
              <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-amber-950/80 text-amber-300 border border-amber-500/40">
                Quant Elite Feature
              </span>
            </div>

            <div role="status" className="rounded-lg border border-amber-800 bg-amber-950/40 p-3 text-xs leading-5 text-amber-200">
              This server has no personal broker order adapter. It cannot place live orders; use the paper trading workspace instead.
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Strategy: <strong className="text-slate-200">{strategy.name}</strong> · {strategy.symbol} ({strategy.segment})
            </p>
          </div>
        </div>

        {/* Gate 1: Quant Elite Package Required */}
        {!liveRoutingAvailable ? (
          <div className="bg-amber-950/25 border border-amber-500/40 rounded-xl p-5 space-y-4">
            <div className="flex items-start gap-3">
              <Lock className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-bold text-white">
                  Real-money order routing is unavailable
                </h3>
                <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                  This project has no verified personal broker adapter. You can continue with virtual trading; no order will be sent from this screen. An admin review request does not connect your broker or authorize trading.
                </p>
              </div>
            </div>
            {statusMessage && <div role="status" className="rounded-lg border border-slate-700 bg-slate-950/70 p-3 text-xs text-slate-200">{statusMessage.text}</div>}
            <div className="flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-300"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => void handleRequestAdmin()}
                className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold flex items-center gap-1.5"
              >
                <Bell className="w-3.5 h-3.5" />
                <span>Request admin review</span>
              </button>
            </div>
          </div>
        ) : !hasCredentials || !isAdminApproved ? (
          /* Gate 2: Must Contact Admin & Connect Broker First */
          <div className="space-y-4">
            <div className="bg-amber-950/35 border border-amber-500/50 rounded-xl p-5 space-y-3">
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1.5">
                  <h3 className="text-sm font-bold text-amber-200">
                    Contact Admin &amp; Connect Broker First
                  </h3>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    Before deploying <strong className="text-white">{strategy.name}</strong> into live trading, you must register your personal broker API credentials in <strong className="text-indigo-300">/settings</strong> and have the <strong className="text-amber-300">Administrator</strong> verify and activate your broker link.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 text-xs">
                <div className="p-2.5 rounded-lg bg-[#090D16] border border-slate-800 flex items-center justify-between">
                  <span className="text-slate-400">API Credentials:</span>
                  <span className={hasCredentials ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                    {hasCredentials ? `Saved (${conn?.broker.toUpperCase()})` : 'Not Entered'}
                  </span>
                </div>
                <div className="p-2.5 rounded-lg bg-[#090D16] border border-slate-800 flex items-center justify-between">
                  <span className="text-slate-400">Admin Broker Link:</span>
                  <span className={isAdminApproved ? 'text-emerald-400 font-semibold' : 'text-amber-400 font-semibold'}>
                    {conn?.adminConnectionRequested ? 'Pending Admin Approval' : 'Awaiting Connection'}
                  </span>
                </div>
              </div>
            </div>

            {statusMessage && (
              <div className="p-3 rounded-lg bg-indigo-950/70 border border-indigo-700/60 text-xs text-indigo-200">
                {statusMessage.text}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={handleRequestAdmin}
                className="px-4 py-2 rounded-lg bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/40 text-amber-300 text-xs font-bold flex items-center gap-1.5"
              >
                <Bell className="w-3.5 h-3.5" />
                <span>
                  {conn?.adminConnectionRequested
                    ? 'Admin Notification Sent'
                    : 'Notify Admin to Connect Broker'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onNavigateToSettings();
                }}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5"
              >
                <Plug className="w-3.5 h-3.5" />
                <span>Configure Broker in /settings</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ) : (
          /* Gate 3: Connected & Approved -> Collect Conditions + Password */
          <form onSubmit={handleDeployLive} className="space-y-4">
            {/* Broker Connection OFF warning */}
            {!isBrokerOn && (
              <div className="p-3.5 rounded-xl bg-rose-950/40 border border-rose-600/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div className="text-rose-200">
                  <strong>Broker Connection is currently OFF.</strong> No real orders will be sent until you turn Connection with Broker ON.
                </div>
                <button
                  type="button"
                  onClick={() => toggleBrokerConnection(true)}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold whitespace-nowrap shrink-0"
                >
                  Switch Broker ON Now
                </button>
              </div>
            )}

            {/* Safety Enforcement Readout */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-[#090D16] border border-slate-800 space-y-1">
                <div className="text-[11px] font-semibold text-slate-400 uppercase">
                  Order Sequence (Rule 8: Buy First)
                </div>
                <div className="font-mono text-emerald-300 font-semibold">
                  {orderSequence.map((leg) => `#${leg.sequenceNumber} ${leg.action} ${leg.label}`).join(' → ')}
                </div>
              </div>

              <div className="p-3 rounded-xl bg-[#090D16] border border-slate-800 space-y-1">
                <div className="text-[11px] font-semibold text-slate-400 uppercase">
                  Live Broker Margin Check (Rule 7)
                </div>
                <div className="font-mono tabular-nums flex items-center justify-between">
                  <span className="text-slate-300">
                    Avail: <Rupee amount={availableLiveMargin} />
                  </span>
                  <span className={marginCheck.allowed ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                    Req: <Rupee amount={requiredMarginINR} />
                  </span>
                </div>
              </div>
            </div>

            {!marginCheck.allowed && (
              <div className="p-3 rounded-lg bg-rose-950/60 border border-rose-700 text-xs text-rose-200 font-medium">
                {marginCheck.reason}
              </div>
            )}

            {/* Execution Conditions */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="live-start-time" className="block text-[11px] font-semibold text-slate-400 mb-1">
                  <Clock className="w-3 h-3 inline mr-1" />
                  Execution Start (IST)
                </label>
                <input
                  id="live-start-time"
                  type="time"
                  value={execStartTime}
                  onChange={(e) => setExecStartTime(e.target.value)}
                  className="w-full bg-[#090D16] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                />
              </div>

              <div>
                <label htmlFor="live-end-time" className="block text-[11px] font-semibold text-slate-400 mb-1">
                  <Clock className="w-3 h-3 inline mr-1" />
                  Execution Square-Off (IST)
                </label>
                <input
                  id="live-end-time"
                  type="time"
                  value={execEndTime}
                  onChange={(e) => setExecEndTime(e.target.value)}
                  className="w-full bg-[#090D16] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                />
              </div>

              <div>
                <label htmlFor="live-product-type" className="block text-[11px] font-semibold text-slate-400 mb-1">
                  Product Type
                </label>
                <select
                  id="live-product-type"
                  value={productType}
                  onChange={(e) => setProductType(e.target.value as any)}
                  className="w-full bg-[#090D16] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                >
                  <option value="MIS">MIS (Intraday)</option>
                  <option value="NRML">NRML (F&amp;O Overnight)</option>
                  <option value="CNC">CNC (Equity Delivery)</option>
                </select>
              </div>

              <div>
                <label htmlFor="live-order-type" className="block text-[11px] font-semibold text-slate-400 mb-1">
                  Order Execution Type
                </label>
                <select
                  id="live-order-type"
                  value={orderType}
                  onChange={(e) => setOrderType(e.target.value as any)}
                  className="w-full bg-[#090D16] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                >
                  <option value="MARKET">MARKET Order</option>
                  <option value="LIMIT">LIMIT Order</option>
                </select>
              </div>

              <div>
                <label htmlFor="live-lots" className="block text-[11px] font-semibold text-slate-400 mb-1">
                  Lots / Units Multiplier
                </label>
                <input
                  id="live-lots"
                  type="number"
                  min={1}
                  value={lots}
                  onChange={(e) => setLots(Math.max(1, Number(e.target.value) || 1))}
                  className="w-full bg-[#090D16] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white tabular-nums"
                />
              </div>

              <div>
                <label htmlFor="live-max-loss" className="block text-[11px] font-semibold text-slate-400 mb-1">
                  Max Daily Loss Limit (INR)
                </label>
                <input
                  id="live-max-loss"
                  type="number"
                  min={1000}
                  step={500}
                  value={maxDailyLossINR}
                  onChange={(e) => setMaxDailyLossINR(Math.max(500, Number(e.target.value) || 5000))}
                  className="w-full bg-[#090D16] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-rose-300 tabular-nums"
                />
              </div>
            </div>

            <div>
              <label htmlFor="live-capital" className="block text-[11px] font-semibold text-slate-400 mb-1">
                Capital Allocated to Live Broker Strategy (INR)
              </label>
              <input
                id="live-capital"
                type="number"
                min={10000}
                step={10000}
                value={capitalAllocatedINR}
                onChange={(e) => setCapitalAllocatedINR(Math.max(1000, Number(e.target.value) || 50000))}
                className="w-full bg-[#090D16] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white tabular-nums"
              />
            </div>

            {/* Password Verification (Required) */}
            <div className="pt-2 border-t border-slate-800">
              <label htmlFor="live-deploy-password" className="block text-xs font-semibold text-slate-300 mb-1.5">
                Confirm Execution Password to Place Live Strategy in {conn?.broker.toUpperCase()}
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="live-deploy-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your account password"
                  className="w-full bg-[#070A12] border border-slate-700 focus:border-emerald-500 rounded-xl pl-9 pr-3 py-2.5 text-xs text-white focus:outline-none"
                />
              </div>
              <p className="text-[11px] text-slate-400 mt-1 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                <span>
                  SL Jump Policy: <strong>{userSettings?.squareOffOnSlJump ? 'Market Square-Off Enabled' : 'Hold Limit Order'}</strong>
                </span>
              </p>
            </div>

            {statusMessage && (
              <div
                className={`p-3 rounded-lg text-xs font-medium border ${
                  statusMessage.type === 'error'
                    ? 'bg-rose-950/70 border-rose-700 text-rose-200'
                    : statusMessage.type === 'success'
                    ? 'bg-emerald-950/70 border-emerald-700 text-emerald-200'
                    : 'bg-indigo-950/70 border-indigo-700 text-indigo-200'
                }`}
              >
                {statusMessage.text}
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled
                className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white text-xs font-extrabold flex items-center gap-1.5 transition-colors"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Live orders unavailable</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
