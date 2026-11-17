import React, { useState } from 'react';
import { useTrading } from '../context/TradingContext';
import { ExecutionBrokerProvider } from '../types/trading';
import { SUPPORTED_EXECUTION_BROKERS } from '../core/executionGuards';
import {
  AlertOctagon,
  Bell,
  CheckCircle2,
  Crown,
  Lock,
  Power,
  ShieldCheck,
  Sliders,
  User,
} from 'lucide-react';
import { Rupee } from './Currency';

interface SettingsViewProps {
  onNavigateToProfile: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({ onNavigateToProfile }) => {
  const {
    currentUser,
    updateUserSettings,
    requestAdminBrokerConnection,
    setIsKillSwitchModalOpen,
    algoEngineHalted,
    resumeAlgoEngine,
  } = useTrading();

  const settings = currentUser.settings || {
    squareOffOnSlJump: true,
    enforceBuyFirstOrder: true,
    defaultProductType: 'MIS' as const,
    maxDailyLossINR: 25000,
    emailAlertsEnabled: true,
    telegramAlertsEnabled: false,
    defaultSlippagePercent: 0.05,
    autoSquareOffTime: '15:15',
    requirePasswordOnKillSwitch: true,
    tradeNotifications: true,
  };
  const conn = currentUser.brokerConnection;

  const [broker, setBroker] = useState<ExecutionBrokerProvider>(conn?.broker || 'zerodha');
  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(
    null
  );

  const showNotice = (type: 'success' | 'error' | 'info', text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 4000);
  };

  return (
    <div className="space-y-6 pb-10">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-[#0C111E] border border-slate-800 rounded-xl p-5">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-indigo-600/20 border border-indigo-500/40 flex items-center justify-center shrink-0">
            <Sliders className="w-5 h-5 text-indigo-400" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-white tracking-tight">
              Risk Governance, Execution &amp; Broker Settings
            </h1>
            <p className="text-xs text-slate-400">
              Configure virtual-trading risk controls, request personal broker setup, and manage account safeguards.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onNavigateToProfile}
          className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200 flex items-center gap-1.5 self-start sm:self-auto"
        >
          <User className="w-3.5 h-3.5 text-indigo-400" />
          <span>Open /profile</span>
        </button>
      </div>

      {toast && (
        <div
          className={`p-3 rounded-xl border text-xs flex items-center gap-2 ${
            toast.type === 'success'
              ? 'bg-emerald-950/70 border-emerald-700 text-emerald-200'
              : toast.type === 'error'
              ? 'bg-rose-950/70 border-rose-700 text-rose-200'
              : 'bg-indigo-950/70 border-indigo-700 text-indigo-200'
          }`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{toast.text}</span>
        </div>
      )}

      {/* Engine Halted Banner */}
      {algoEngineHalted && (
        <div className="p-4 rounded-xl bg-rose-950/50 border border-rose-600 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-rose-100">
            <AlertOctagon className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
            <div>
              <strong>Algo Execution Engine is HALTED</strong>
              <p className="text-rose-200/80 mt-0.5">
                Emergency stop is active. Local virtual bots are halted; no broker positions were changed.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              resumeAlgoEngine();
              showNotice('info', 'Virtual trading engine reset to Ready.');
            }}
            className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold whitespace-nowrap shrink-0"
          >
            Reset / Resume Engine
          </button>
        </div>
      )}

      {/* 1. Risk & SL Jump Protection Toggle (EXACT REQUIRED DESCRIPTION) */}
      <div className="bg-[#0F172A] border border-slate-800 rounded-xl p-5 space-y-5">
        <div className="pb-3 border-b border-slate-800">
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <span>Stop-Loss Gap &amp; Execution Safeguards</span>
          </h2>
        </div>

        {/* Rule 2: SL Order Jumped Toggle */}
        <div className="p-4 rounded-xl bg-[#090D16] border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="text-sm font-bold text-white">
              Stop-Loss Order Jump Market Protection
            </div>
            <p className="text-xs text-slate-300">
              If SL order is jumped, then do you want to square off at the market or not?
            </p>
            <div className="text-[11px] font-mono text-slate-400 pt-1">
              Active Behavior:{' '}
              <span className={settings.squareOffOnSlJump ? 'text-emerald-400 font-bold' : 'text-amber-300 font-bold'}>
                {settings.squareOffOnSlJump
                  ? 'YES — Square off immediately at Market LTP when price gaps past SL'
                  : 'NO — Hold Limit SL order and wait for price recovery'}
              </span>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={settings.squareOffOnSlJump}
            aria-label="If SL order is jumped, then do you want to square off at the market or not?"
            onClick={() => {
              const next = !settings.squareOffOnSlJump;
              updateUserSettings({ squareOffOnSlJump: next });
              showNotice(
                'info',
                next
                  ? 'SL Jump Market Square-Off enabled across backtests, virtual bots, and live trades.'
                  : 'SL Jump Market Square-Off disabled: limit SL will wait if gapped.'
              );
            }}
            className={`px-4 py-2 rounded-lg text-xs font-extrabold transition-colors whitespace-nowrap shrink-0 border ${
              settings.squareOffOnSlJump
                ? 'bg-emerald-600 border-emerald-500 text-white'
                : 'bg-slate-800 border-slate-700 text-slate-300'
            }`}
          >
            {settings.squareOffOnSlJump ? 'YES · MARKET EXIT ON' : 'NO · HOLD LIMIT SL'}
          </button>
        </div>

        {/* Enforced Platform Rules: Rule 8 (Buy First) & Rule 7 (Insufficient Margin) */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="p-4 rounded-xl bg-[#090D16] border border-slate-800 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="font-bold text-white">Buy-First Execution Sequence</span>
              <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-emerald-950 text-emerald-400 border border-emerald-700/60">
                ALWAYS ENFORCED
              </span>
            </div>
            <p className="text-slate-400 leading-relaxed">
              Always executes <strong className="text-emerald-300">BUY</strong> orders first and <strong className="text-rose-300">SELL</strong> orders after in every multi-leg basket, hedge, and adjustment cycle.
            </p>
          </div>

          <div className="p-4 rounded-xl bg-[#090D16] border border-slate-800 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="font-bold text-white">Insufficient Margin Guardrail</span>
              <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-emerald-950 text-emerald-400 border border-emerald-700/60">
                ALWAYS ENFORCED
              </span>
            </div>
            <p className="text-slate-400 leading-relaxed">
              Automatically rejects order entry when available margin is insufficient—applies identically to both Virtual Paper and Real Broker live trades.
            </p>
          </div>
        </div>

        {/* General Default Preferences */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
          <div>
            <label htmlFor="settings-product-type" className="block text-[11px] font-semibold text-slate-400 mb-1">
              Default Product Mode
            </label>
            <select
              id="settings-product-type"
              value={settings.defaultProductType}
              onChange={(e) => updateUserSettings({ defaultProductType: e.target.value as any })}
              className="w-full bg-[#090D16] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
            >
              <option value="MIS">MIS (Intraday Auto Square-Off)</option>
              <option value="NRML">NRML (F&amp;O Carry-Forward)</option>
              <option value="CNC">CNC (Equity Delivery)</option>
            </select>
          </div>

          <div>
            <label htmlFor="settings-max-loss" className="block text-[11px] font-semibold text-slate-400 mb-1">
              Max Daily Loss Cap (INR)
            </label>
            <input
              id="settings-max-loss"
              type="number"
              min={1000}
              step={1000}
              value={settings.maxDailyLossINR}
              onChange={(e) => updateUserSettings({ maxDailyLossINR: Math.max(1000, Number(e.target.value) || 5000) })}
              className="w-full bg-[#090D16] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white tabular-nums"
            />
          </div>

          <div>
            <label htmlFor="settings-slippage" className="block text-[11px] font-semibold text-slate-400 mb-1">
              Simulation Slippage (%)
            </label>
            <input
              id="settings-slippage"
              type="number"
              min={0}
              max={1}
              step={0.01}
              value={settings.defaultSlippagePercent}
              onChange={(e) => updateUserSettings({ defaultSlippagePercent: Math.max(0, Number(e.target.value) || 0.05) })}
              className="w-full bg-[#090D16] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white tabular-nums"
            />
          </div>
        </div>
      </div>

      {/* Personal broker link request */}
      <section className="rounded-xl border border-slate-800 bg-[#0F172A] p-5 space-y-4" aria-labelledby="broker-link-title">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 rounded-lg border border-indigo-500/30 bg-indigo-500/10 p-2 text-indigo-300"><ShieldCheck className="h-5 w-5" aria-hidden="true" /></div>
          <div>
            <h2 id="broker-link-title" className="text-sm font-bold text-white">Link your personal broker account</h2>
            <p className="mt-1 max-w-3xl text-sm leading-6 text-slate-300">Choose your broker and request a secure setup with Admin Support. Do not paste API keys, passwords, OTPs, or access tokens into this page. Your broker account must be linked and verified before any real-money order can be enabled.</p>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-[minmax(0,20rem)_auto] sm:items-end">
          <div>
            <label htmlFor="exec-broker-select" className="mb-1.5 block text-xs font-semibold text-slate-300">Broker</label>
            <select id="exec-broker-select" value={broker} onChange={(e) => setBroker(e.target.value as ExecutionBrokerProvider)} className="min-h-11 w-full rounded-lg border border-slate-700 bg-[#090D16] px-3 py-2 text-sm text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400">
              {SUPPORTED_EXECUTION_BROKERS.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </div>
          <button type="button" onClick={async () => {
            const result = await requestAdminBrokerConnection(broker);
            showNotice('info', result.message);
          }} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-indigo-400/40 bg-indigo-500/15 px-4 py-2 text-sm font-semibold text-indigo-200 transition-colors hover:bg-indigo-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300">
            <Bell className="h-4 w-4" aria-hidden="true" />
            {conn?.adminConnectionRequested ? 'Link request pending' : 'Request secure broker setup'}
          </button>
        </div>
        <div role="status" className="rounded-lg border border-amber-700/50 bg-amber-950/20 px-3 py-2.5 text-sm text-amber-100">
          {conn?.isConnected ? 'A personal broker connection is reported as active.' : 'Virtual trading only ? live broker order routing is currently unavailable.'}
        </div>
      </section>

      {/* 3. Rule 6: Global Emergency Kill Switch */}
      <div className="bg-[#0F172A] border border-rose-900/60 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-rose-950 border border-rose-600/60 flex items-center justify-center shrink-0">
            <AlertOctagon className="w-5 h-5 text-rose-400" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-white">
              Emergency Kill Switch (Global Circuit Breaker)
            </h2>
            <p className="text-xs text-slate-300 mt-0.5 max-w-2xl">
              In case of malfunction or abnormal market volatility, halt this browser session?s paper engine and stop local virtual bots. This does not close positions at a broker. Password confirmation is required.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setIsKillSwitchModalOpen(true)}
          className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-extrabold whitespace-nowrap shrink-0 flex items-center gap-2 shadow-lg"
        >
          <AlertOctagon className="w-4 h-4" />
          <span>Emergency Kill Switch</span>
        </button>
      </div>
    </div>
  );
};
