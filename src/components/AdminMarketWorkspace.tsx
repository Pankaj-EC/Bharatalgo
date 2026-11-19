import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownToLine, CalendarDays, Check, ChevronDown, Database, FileArchive, Search, SlidersHorizontal, Upload } from 'lucide-react';
import { INSTRUMENT_REGISTRY } from '../core/calculations';
import { BacktestView } from './BacktestView';

type MarketGroup = 'INDEX' | 'EQUITY';
type DatasetKind = 'option' | 'index' | 'spot';
type Props = { mode: 'download' | 'backtest' };
const indexSymbols = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX'];
const offsets = (below: number, above: number) => ['ATM', ...Array.from({ length: above }, (_, i) => `ATM+${i + 1}`), ...Array.from({ length: below }, (_, i) => `ATM-${i + 1}`)];
const formatEta = (milliseconds: number) => {
  const seconds = Math.max(1, Math.ceil(milliseconds / 1000));
  return seconds < 60 ? `${seconds} sec` : `${Math.floor(seconds / 60)} min ${seconds % 60} sec`;
};

export const AdminMarketWorkspace: React.FC<Props> = ({ mode }) => {
  const [marketGroup, setMarketGroup] = useState<MarketGroup>('INDEX');
  const [kind, setKind] = useState<DatasetKind>('option');
  const [symbol, setSymbol] = useState('NIFTY');
  const [interval, setInterval] = useState('1m');
  const [startDate, setStartDate] = useState('2017-01-01');
  const [endDate, setEndDate] = useState(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }));
  const [optionTypes, setOptionTypes] = useState<Array<'CE' | 'PE'>>(['CE']);
  const [expiryType, setExpiryType] = useState<'CURRENT_WEEKLY' | 'CURRENT_MONTHLY'>('CURRENT_WEEKLY');
  const [strikes, setStrikes] = useState<string[]>(() => offsets(30, 30));
  const [historyBelow, setHistoryBelow] = useState(30);
  const [historyAbove, setHistoryAbove] = useState(30);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [chainExpiry, setChainExpiry] = useState('');
  const [captureSymbol, setCaptureSymbol] = useState('NIFTY');
  const [chainExpiries, setChainExpiries] = useState<string[]>([]);
  const [captureInterval, setCaptureInterval] = useState<1 | 5>(1);
  const [collector, setCollector] = useState<any>(null);
  const [snapshotFrom, setSnapshotFrom] = useState(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Calcutta' }));
  const [snapshotTo, setSnapshotTo] = useState(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Calcutta' }));
  const [snapshotBusy, setSnapshotBusy] = useState(false);
  const [collectorBelow, setCollectorBelow] = useState(30);
  const [collectorAbove, setCollectorAbove] = useState(30);
  const collectorPrefsLoaded = useRef(false);
  const [exportJobId, setExportJobId] = useState(() => { try { return localStorage.getItem('algotrade:admin-option-export-job') || ''; } catch { return ''; } });
  const [exportJob, setExportJob] = useState<any>(null);
  const [archiveImportId, setArchiveImportId] = useState(() => { try { return localStorage.getItem('algotrade:historical-option-import-job') || ''; } catch { return ''; } });
  const [archiveImport, setArchiveImport] = useState<any>(null);
  const [archiveStatus, setArchiveStatus] = useState<any>(null);
  const [archiveUploadProgress, setArchiveUploadProgress] = useState(0);
  const [archiveUploading, setArchiveUploading] = useState(false);
  const archiveFileRef = useRef<HTMLInputElement>(null);
  const maxOffsets = offsets(historyBelow, historyAbove);
  const availableSymbols = useMemo(() => Object.values(INSTRUMENT_REGISTRY).filter(x => marketGroup === 'INDEX' ? indexSymbols.includes(x.symbol) : x.segment === 'EQUITY'), [marketGroup]);
  const selectedCount = optionTypes.length * strikes.length;

  const chooseGroup = (group: MarketGroup) => {
    setMarketGroup(group);
    if (group === 'EQUITY') { setKind('spot'); setSymbol('RELIANCE'); }
    else { setKind('option'); setSymbol('NIFTY'); }
    setOptionTypes(['CE']); setStrikes(offsets(historyBelow, historyAbove));
  };
  const toggleType = (type: 'CE' | 'PE') => setOptionTypes(current => current.includes(type) ? current.filter(x => x !== type) : [...current, type]);
  const toggleStrike = (strike: string) => setStrikes(current => current.includes(strike) ? current.filter(x => x !== strike) : [...current, strike]);

  useEffect(() => { setStrikes(current => current.filter(value => maxOffsets.includes(value))); }, [historyBelow, historyAbove]);

  const refreshCollector = async () => {
    const response = await fetch('/api/admin/option-snapshot-collector', { credentials: 'same-origin' });
    if (response.ok) {
      const data = await response.json();
      setCollector(data);
      if (!collectorPrefsLoaded.current) {
        setCollectorBelow(data.offsetBelow ?? 30); setCollectorAbove(data.offsetAbove ?? 30);
        setCaptureSymbol(data.symbol || 'NIFTY');
        setChainExpiry(data.expiry || '');
        void refreshExpiries(data.symbol || 'NIFTY');
        collectorPrefsLoaded.current = true;
      }
    }
  };
  const refreshExpiries = async (selectedSymbol: string) => {
    try {
      const response = await fetch(`/api/market/options-expiries?symbol=${encodeURIComponent(selectedSymbol)}`);
      const data = await response.json();
      if (response.ok && Array.isArray(data.expiries)) {
        setChainExpiries(data.expiries);
        setChainExpiry(current => data.expiries.includes(current) ? current : data.expiries[0] || '');
      }
    } catch { /* the collector panel reports its availability when started */ }
  };
  useEffect(() => { void refreshCollector(); }, []);
  const refreshArchiveStatus = async () => {
    try {
      const response = await fetch('/api/admin/market-data/historical-option-archive', { credentials: 'same-origin' });
      if (response.ok) setArchiveStatus(await response.json());
    } catch { /* archive status is retried */ }
  };
  useEffect(() => { void refreshArchiveStatus(); }, []);
  useEffect(() => {
    if (!archiveImportId) return;
    let cancelled = false;
    const refresh = async () => {
      try {
        const response = await fetch(`/api/admin/market-data/historical-option-imports/${encodeURIComponent(archiveImportId)}`, { credentials: 'same-origin' });
        const data = await response.json();
        if (!cancelled && response.ok) {
          setArchiveImport(data);
          if (data.status === 'complete' || data.status === 'failed') void refreshArchiveStatus();
        }
      } catch { /* retry import status */ }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 1200);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [archiveImportId]);
  useEffect(() => {
    const id = window.setInterval(() => void refreshCollector(), 15_000);
    return () => window.clearInterval(id);
  }, []);
  useEffect(() => {
    if (!exportJobId) return;
    let cancelled = false;
    const refresh = async () => {
      try {
        const response = await fetch(`/api/admin/market-data/export-jobs/${encodeURIComponent(exportJobId)}`, { credentials: 'same-origin' });
        const data = await response.json();
        if (!cancelled && response.ok) {
          setExportJob(data);
          if (data.status === 'downloaded') {
            try { localStorage.removeItem('algotrade:admin-option-export-job'); } catch {}
            setExportJobId('');
          }
        }
      } catch { /* status will be retried */ }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 1200);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [exportJobId]);
  const controlCollector = async (action: 'start' | 'stop') => {
    setSnapshotBusy(true);
    try {
      const response = await fetch('/api/admin/option-snapshot-collector', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, symbol: captureSymbol, expiry: chainExpiry, intervalMinutes: captureInterval, offsetBelow: collectorBelow, offsetAbove: collectorAbove }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not update snapshot collector.');
      setCollector(data); setMessage(action === 'start' ? 'Live option-chain capture started. It runs during NSE market hours while this server stays online.' : 'Snapshot capture stopped.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not update snapshot collector.'); }
    finally { setSnapshotBusy(false); }
  };
  const downloadSnapshots = async () => {
    setSnapshotBusy(true);
    setExportJob(null);
    try {
      const response = await fetch('/api/admin/market-data/export-jobs', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol: captureSymbol, startDate: snapshotFrom, endDate: snapshotTo, optionTypes: ['CE','PE'], strikeSelection: offsets(collectorBelow, collectorAbove) }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not start snapshot export.');
      setExportJobId(data.id); setExportJob(data);
      try { localStorage.setItem('algotrade:admin-option-export-job', data.id); } catch {}
      setMessage('Snapshot archive started. Progress is saved on the server and survives page reloads.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Snapshot export failed.'); }
    finally { setSnapshotBusy(false); }
  };

  const importHistoricalArchive = (file?: File) => {
    if (!file) return;
    const extension = file.name.toLowerCase().split('.').pop();
    if (!['zip', 'txt'].includes(extension || '')) { setMessage('Choose a .zip archive or a .txt option-history file.'); return; }
    if (file.size > 50 * 1024 * 1024) { setMessage('The source file must be 50 MB or smaller.'); return; }
    setArchiveUploading(true); setArchiveUploadProgress(0); setMessage('Uploading the historical option archive…');
    const request = new XMLHttpRequest();
    request.open('POST', '/api/admin/market-data/historical-option-imports');
    request.withCredentials = true;
    request.setRequestHeader('Content-Type', extension === 'zip' ? 'application/zip' : 'text/plain');
    request.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
    request.upload.onprogress = event => { if (event.lengthComputable) setArchiveUploadProgress(Math.round(event.loaded * 100 / event.total)); };
    request.onerror = () => { setArchiveUploading(false); setMessage('Upload failed. Check the connection and retry.'); };
    request.onload = () => {
      setArchiveUploading(false);
      let result: any = {};
      try { result = JSON.parse(request.responseText); } catch { /* response may not be JSON */ }
      if (request.status < 200 || request.status >= 300) { setMessage(result.error || `Could not upload archive (${request.status}).`); return; }
      setArchiveImportId(result.id); setArchiveImport(result);
      try { localStorage.setItem('algotrade:historical-option-import-job', result.id); } catch { /* server keeps import state */ }
      setMessage('Upload saved on the server. Historical rows are being matched to cached NIFTY spot bars; you can reload this page while it runs.');
    };
    request.send(file);
  };

  const download = async () => {
    if (startDate > endDate) { setMessage('Choose a start date on or before the end date.'); return; }
    if (kind === 'option' && (!optionTypes.length || !strikes.length)) { setMessage('Select at least one option side and strike.'); return; }
    if (selectedCount > 402) { setMessage('Select no more than 402 option side and strike combinations.'); return; }
    if (kind === 'option' && marketGroup === 'INDEX') {
      setBusy(true); setExportJob(null); setMessage('Starting a server-side archive job. It will keep running if you reload this page.');
      try {
        const response = await fetch('/api/admin/market-data/export-jobs', {
          method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ symbol: symbol.trim().toUpperCase(), startDate, endDate, optionTypes, strikeSelection: strikes }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || `Could not start archive (${response.status}).`);
        setExportJobId(data.id); setExportJob(data);
        try { localStorage.setItem('algotrade:admin-option-export-job', data.id); } catch { /* server retains job by account */ }
        setMessage('Archive job started. Progress is saved on the server and will resume on this page after a reload.');
      } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not start historical archive.'); }
      finally { setBusy(false); }
      return;
    }
    setBusy(true);
    setMessage(kind === 'option' ? `Fetching ${selectedCount} option series. The server will package CSVs by financial year and month; long minute histories can take time.` : 'Fetching history and packaging month-wise CSVs by financial year…');
    try {
      const params = new URLSearchParams({ kind, symbol: symbol.trim().toUpperCase(), interval, startDate, endDate });
      if (kind === 'option') {
        params.set('expiryType', expiryType);
        optionTypes.forEach(value => params.append('optionType', value));
        strikes.forEach(value => params.append('strikeSelection', value));
      }
      const response = await fetch(`/api/admin/market-data/export.zip?${params}`, { credentials: 'same-origin' });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.error || `Download failed (${response.status}).`);
      }
      const blob = await response.blob();
      const href = URL.createObjectURL(blob);
      const anchor = document.createElement('a'); anchor.href = href;
      anchor.download = `${symbol}_${kind}_${startDate}_${endDate}.zip`;
      document.body.appendChild(anchor); anchor.click(); anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(href), 1000);
      setMessage(`Archive ready · ${selectedCount} option combination${selectedCount === 1 ? '' : 's'} · ${(blob.size / 1024 / 1024).toFixed(1)} MB. Source bars are cached on the server.`);
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Historical download failed.'); }
    finally { setBusy(false); }
  };

  const downloadReadyArchive = async () => {
    if (!exportJobId) return;
    try {
      const anchor = document.createElement('a');
      anchor.href = `/api/admin/market-data/export-jobs/${encodeURIComponent(exportJobId)}/download`;
      anchor.download = `${exportJob?.params?.symbol || symbol}_historical_options_${exportJob?.params?.startDate || startDate}_${exportJob?.params?.endDate || endDate}.zip`;
      document.body.appendChild(anchor); anchor.click(); anchor.remove();
      setExportJob((current: any) => ({ ...current, status: 'downloading', phase: 'Download started' }));
      setMessage('Browser download started. The server keeps the archive until transfer completes.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Archive download failed.'); }
  };

  if (mode === 'backtest') return <BacktestView isAdmin />;

  return <main className="mx-auto max-w-7xl space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div><p className="text-xs font-bold uppercase tracking-[.18em] text-emerald-300">Research data desk</p><h1 className="mt-1 text-2xl font-bold text-white">Historical data downloads</h1><p className="mt-1 max-w-3xl text-sm text-slate-400">Build analysis-ready, month-partitioned archives. Imported contract files include OHLCV and matched spot; live snapshots include chain metrics. Server caches remain available for backtests.</p></div>
      <div className="flex rounded-xl border border-slate-700 bg-slate-900 p-1" role="group" aria-label="Market segment">
        {(['INDEX', 'EQUITY'] as MarketGroup[]).map(group => <button key={group} type="button" onClick={() => chooseGroup(group)} aria-pressed={marketGroup === group} className={`rounded-lg px-5 py-2 text-sm font-bold transition ${marketGroup === group ? 'bg-emerald-500 text-slate-950' : 'text-slate-300 hover:bg-slate-800'}`}>{group === 'INDEX' ? 'Index' : 'Equity'}</button>)}
      </div>
    </header>

    <section className="rounded-2xl border border-indigo-800/60 bg-indigo-950/20 p-5 lg:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[.16em] text-indigo-300">Live data capture</p><h2 className="mt-1 text-lg font-bold text-white">Configure strike coverage</h2><p className="mt-1 max-w-3xl text-sm leading-5 text-slate-300">Set the number of strikes to record above and below ATM independently. Dhan supplies live snapshots, so history starts when collection starts. Capture runs during NSE market hours while the server is online.</p></div><span className={`rounded-full border px-3 py-1 text-xs font-semibold ${collector?.running ? 'border-emerald-700 bg-emerald-950/40 text-emerald-300' : 'border-slate-700 bg-slate-900 text-slate-400'}`}>{collector?.running ? 'Collector running' : 'Collector stopped'}</span></div>
      <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-7">
        <label className="text-xs font-semibold text-slate-400">Index<select value={captureSymbol} onChange={e => { setCaptureSymbol(e.target.value); setChainExpiry(''); void refreshExpiries(e.target.value); }} className="mt-1 block h-10 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-white">{indexSymbols.map(v => <option key={v}>{v}</option>)}</select></label>
        <label className="text-xs font-semibold text-slate-400">Expiry<select value={chainExpiry} onChange={e => setChainExpiry(e.target.value)} className="mt-1 block h-10 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-white">{chainExpiries.map(v => <option key={v}>{v}</option>)}</select></label>
        <label className="text-xs font-semibold text-slate-400">Strikes below ATM<input type="number" min={0} max={100} value={collectorBelow} onChange={e => setCollectorBelow(Math.max(0, Math.min(100, Number(e.target.value) || 0)))} className="mt-1 block h-10 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-white"/></label>
        <label className="text-xs font-semibold text-slate-400">Strikes above ATM<input type="number" min={0} max={100} value={collectorAbove} onChange={e => setCollectorAbove(Math.max(0, Math.min(100, Number(e.target.value) || 0)))} className="mt-1 block h-10 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-white"/></label>
        <label className="text-xs font-semibold text-slate-400">Capture frequency<select value={captureInterval} onChange={e => setCaptureInterval(Number(e.target.value) as 1 | 5)} className="mt-1 block h-10 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-white"><option value={1}>Every minute</option><option value={5}>Every 5 minutes</option></select></label>
        <div className="flex items-end gap-2"><button disabled={snapshotBusy || collector?.running || !chainExpiry || collectorBelow + collectorAbove === 0} onClick={() => void controlCollector('start')} className="h-10 flex-1 rounded-lg bg-emerald-500 px-3 text-sm font-bold text-slate-950 disabled:opacity-50">Start capture</button><button disabled={snapshotBusy || !collector?.running} onClick={() => void controlCollector('stop')} className="h-10 rounded-lg border border-slate-700 px-3 text-sm font-semibold text-slate-200 disabled:opacity-50">Stop</button></div>
        <div className="text-xs leading-5 text-slate-400">Stored captures: <strong className="text-white">{collector?.stored?.captures ?? 0}</strong><br/>Rows: {collector?.stored?.rows ?? 0}<br/>Last: {collector?.lastCapture ? new Date(collector.lastCapture).toLocaleString() : '—'}</div>
      </div>
      {collector?.lastError && <p role="alert" className="mt-3 text-xs text-rose-300">Latest capture error: {collector.lastError}</p>}
      <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-indigo-900/60 pt-4"><label className="text-xs font-semibold text-slate-400">From<input type="date" value={snapshotFrom} onChange={e => setSnapshotFrom(e.target.value)} className="mt-1 block h-10 rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-white"/></label><label className="text-xs font-semibold text-slate-400">To<input type="date" value={snapshotTo} onChange={e => setSnapshotTo(e.target.value)} className="mt-1 block h-10 rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-white"/></label><button disabled={snapshotBusy || snapshotFrom > snapshotTo} onClick={() => void downloadSnapshots()} className="inline-flex h-10 items-center gap-2 rounded-lg bg-indigo-500 px-4 text-sm font-bold text-white disabled:opacity-50"><ArrowDownToLine className="h-4 w-4"/>Prepare snapshot archive</button><p className="text-xs text-slate-400">Pre-capture dates have no chain data. This archive uses the configured strike range and both CE and PE.</p></div>
    </section>

    <section className="rounded-2xl border border-emerald-900/60 bg-emerald-950/15 p-5 lg:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-3xl"><p className="text-xs font-bold uppercase tracking-[.16em] text-emerald-300">Historical option source</p><h2 className="mt-1 text-lg font-bold text-white">Import contract OHLCV history</h2><p className="mt-1 text-sm leading-5 text-slate-300">Upload the nested monthly ZIP or a contract TXT file. The importer matches each option minute to cached NIFTY spot data and calculates its ATM offset. Option bars without matching spot minutes are retained, but cannot be included in ATM-offset downloads until matching spot history is available.</p></div>
        <input ref={archiveFileRef} type="file" accept=".zip,.txt,application/zip,text/plain" className="hidden" onChange={event => { const file = event.target.files?.[0]; if (file) importHistoricalArchive(file); event.target.value = ''; }}/>
        <button type="button" disabled={archiveUploading || ['queued','running'].includes(archiveImport?.status)} onClick={() => archiveFileRef.current?.click()} className="inline-flex h-10 items-center gap-2 rounded-lg bg-emerald-500 px-4 text-sm font-bold text-slate-950 disabled:opacity-50"><Upload className="h-4 w-4"/>{archiveUploading ? 'Uploading…' : 'Import ZIP or TXT'}</button>
      </div>
      <div className="mt-4 grid gap-4 border-t border-emerald-900/50 pt-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex items-start gap-2 text-sm text-slate-300"><Database className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300"/><div>Imported NIFTY bars: <strong className="text-white">{Number(archiveStatus?.rows || 0).toLocaleString()}</strong> · ATM mapped: <strong className="text-white">{Number(archiveStatus?.mappedRows || 0).toLocaleString()}</strong>{archiveStatus?.firstDate && <span> · raw dates {archiveStatus.firstDate} to {archiveStatus.lastDate}</span>}<p className="mt-1 text-xs text-slate-400">{archiveStatus?.mappedFirstDate ? `ATM coverage ${archiveStatus.mappedFirstDate} to ${archiveStatus.mappedLastDate} · observed offsets ATM${archiveStatus.minMappedOffset > 0 ? '+' : ''}${archiveStatus.minMappedOffset} to ATM${archiveStatus.maxMappedOffset > 0 ? '+' : ''}${archiveStatus.maxMappedOffset}. ` : ''}ATM is calculated from the nearest 50-point strike to the matching one-minute NIFTY spot close.</p></div></div>
        {(archiveUploading || archiveImport) && <div className="space-y-2" aria-live="polite">
          <div className="flex justify-between gap-3 text-xs"><span className="font-semibold text-slate-200">{archiveUploading ? 'Uploading source file' : `${archiveImport.fileName || 'Historical source'} · ${archiveImport.phase || archiveImport.status}`}</span><span className="text-slate-400">{archiveUploading ? `${archiveUploadProgress}%` : archiveImport.total ? `${Math.round(archiveImport.progress * 100 / archiveImport.total)}%` : archiveImport.status}</span></div>
          <div role="progressbar" aria-label="Historical option import progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={archiveUploading ? archiveUploadProgress : archiveImport.total ? Math.round(archiveImport.progress * 100 / archiveImport.total) : 0} className="h-2 overflow-hidden rounded-full bg-slate-800"><div className="h-full rounded-full bg-emerald-400 transition-all" style={{ width: `${archiveUploading ? Math.max(2, archiveUploadProgress) : archiveImport.total ? Math.max(2, archiveImport.progress * 100 / archiveImport.total) : archiveImport.status === 'complete' ? 100 : 6}%` }}/></div>
          {archiveImport?.rowsImported != null && <p className="text-[11px] text-slate-400">{Number(archiveImport.rowsImported).toLocaleString()} rows imported · {Number(archiveImport.rowsMapped || 0).toLocaleString()} ATM mapped · {Number(archiveImport.rowsSkipped || 0).toLocaleString()} malformed skipped</p>}
          {archiveImport?.error && <p role="alert" className="text-xs text-rose-300">{archiveImport.error}</p>}
        </div>}
      </div>
      <p className="mt-3 text-[11px] leading-4 text-slate-500">Import runs on the server and continues after reload. Source file limit: 50 MB. The uploaded archive is retained on the server for restart recovery.</p>
    </section>

    <section className="overflow-hidden rounded-2xl border border-slate-800 bg-[#0F172A] shadow-xl">
      <div className="grid gap-6 p-5 lg:grid-cols-[minmax(0,1fr)_300px] lg:p-7">
        <div className="space-y-6">
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            <label className="text-xs font-semibold text-slate-400">Dataset<select value={kind} onChange={e => setKind(e.target.value as DatasetKind)} className="mt-1.5 block h-11 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-white">{marketGroup === 'INDEX' ? <><option value="option">Index options</option><option value="index">Index spot OHLCV</option></> : <><option value="spot">Equity spot OHLCV</option><option value="option">Equity options</option></>}</select></label>
            <label className="text-xs font-semibold text-slate-400">Search instrument<div className="relative mt-1.5"><Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-500"/><input list="admin-instrument-list" value={symbol} onChange={e => setSymbol(e.target.value.toUpperCase())} placeholder="Search symbol or company" className="h-11 w-full rounded-lg border border-slate-700 bg-slate-950 pl-9 pr-3 text-sm text-white placeholder:text-slate-600"/><datalist id="admin-instrument-list">{availableSymbols.map(item => <option key={item.symbol} value={item.symbol}>{item.name}</option>)}</datalist></div></label>
            <label className="text-xs font-semibold text-slate-400">Candle interval<select value={interval} onChange={e => setInterval(e.target.value)} className="mt-1.5 block h-11 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-white">{(kind === 'option' ? ['1m','5m','15m','30m','1h'] : ['1m','5m','15m','30m','1h','4h','1d','1w']).map(v => <option key={v}>{v}</option>)}</select></label>
            <label className="text-xs font-semibold text-slate-400">From<input type="date" value={startDate} onChange={e => setStartDate(e.target.value)} className="mt-1.5 block h-11 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-white" /></label>
            <label className="text-xs font-semibold text-slate-400">To<input type="date" value={endDate} onChange={e => setEndDate(e.target.value)} className="mt-1.5 block h-11 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-white" /></label>
            {kind === 'option' && marketGroup === 'EQUITY' && <label className="text-xs font-semibold text-slate-400">Expiry cycle<select value={expiryType} onChange={e => setExpiryType(e.target.value as typeof expiryType)} className="mt-1.5 block h-11 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-white"><option value="CURRENT_WEEKLY">Rolling weekly</option><option value="CURRENT_MONTHLY">Rolling monthly</option></select></label>}
          </div>

          {kind === 'option' && <div className="grid gap-5 border-t border-slate-800 pt-5 md:grid-cols-2">
            <fieldset><legend className="mb-2 text-xs font-semibold text-slate-300">Option side <span className="font-normal text-slate-500">Select CE, PE or both</span></legend><div className="flex gap-2">{(['CE','PE'] as const).map(type => <label key={type} className={`flex min-h-11 flex-1 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm font-semibold ${optionTypes.includes(type) ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-200' : 'border-slate-700 bg-slate-950 text-slate-400'}`}><input type="checkbox" checked={optionTypes.includes(type)} onChange={() => toggleType(type)} className="accent-emerald-400"/>{type === 'CE' ? 'Call (CE)' : 'Put (PE)'}</label>)}</div></fieldset>
            <fieldset className="space-y-3"><div className="flex items-center justify-between gap-2"><legend className="text-xs font-semibold text-slate-300">Historical strike offsets</legend><label className="flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-indigo-200"><input type="checkbox" checked={strikes.length === maxOffsets.length} onChange={e => setStrikes(e.target.checked ? maxOffsets : [])} className="accent-indigo-400"/>Select all</label></div><div className="grid grid-cols-2 gap-3"><label className="text-xs text-slate-400">Offsets below ATM<input type="number" min={0} max={100} value={historyBelow} onChange={e => setHistoryBelow(Math.max(0, Math.min(100, Number(e.target.value) || 0)))} className="mt-1 block h-9 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 text-white"/></label><label className="text-xs text-slate-400">Offsets above ATM<input type="number" min={0} max={100} value={historyAbove} onChange={e => setHistoryAbove(Math.max(0, Math.min(100, Number(e.target.value) || 0)))} className="mt-1 block h-9 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 text-white"/></label></div><div className="grid max-h-64 grid-cols-3 gap-2 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950 p-2 sm:grid-cols-4">{maxOffsets.map(strike => <label key={strike} className={`flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-xs ${strikes.includes(strike) ? 'bg-indigo-500/15 text-indigo-200' : 'text-slate-400 hover:bg-slate-900'}`}><input type="checkbox" checked={strikes.includes(strike)} onChange={() => toggleStrike(strike)} className="accent-indigo-400"/>{strike}</label>)}</div><p className="text-[11px] text-slate-500">Select ATM-relative offsets available from imported OHLCV files or live snapshots. Upper and lower ranges are configurable independently.</p></fieldset>
          </div>}
        </div>

        <aside className="space-y-4 rounded-xl border border-slate-800 bg-slate-950/70 p-4">
          <div className="flex items-center gap-2 text-sm font-bold text-white"><FileArchive className="h-4 w-4 text-emerald-300"/>Archive layout</div>
          <div className="rounded-lg border border-slate-800 bg-[#0B1220] p-3 font-mono text-[11px] leading-5 text-slate-400">{symbol || 'SYMBOL'}.zip<br/>└─ FY2017-18/<br/>&nbsp;&nbsp;└─ 2017-04-April/<br/>&nbsp;&nbsp;&nbsp;&nbsp;└─ CE_ATM.csv</div>
          <p className="text-xs leading-5 text-slate-400">Financial years run April through March. Captured option snapshots are grouped by month, option side, and selected ATM offset.</p>
          {kind === 'option' && marketGroup === 'INDEX' && <p className="rounded-lg border border-amber-900/70 bg-amber-950/20 p-3 text-[11px] leading-4 text-amber-200">Index option archives combine imported historical OHLCV files and live snapshots. Dhan does not backfill old option-chain snapshots; legacy contract rows need matching NIFTY spot candles to calculate ATM offsets.</p>}
          <div className="border-t border-slate-800 pt-3 text-xs text-slate-400"><SlidersHorizontal className="mr-1 inline h-3.5 w-3.5"/>Selected series <strong className="text-white">{kind === 'option' ? selectedCount : 1}</strong></div>
          <button type="button" onClick={() => void download()} disabled={busy || !symbol.trim()} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 text-sm font-bold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-wait disabled:opacity-60">{busy ? <><span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-950/30 border-t-slate-950"/>Starting archive…</> : <><ArrowDownToLine className="h-4 w-4"/>{kind === 'option' && marketGroup === 'INDEX' ? 'Prepare historical archive' : 'Download ZIP'}</>}</button>
          {exportJob && <div className="space-y-2 rounded-lg border border-slate-800 bg-[#0B1220] p-3" aria-live="polite">
            <div className="flex items-center justify-between gap-3 text-xs"><span className="font-semibold text-slate-200">{exportJob.phase || exportJob.status}</span><span className="tabular-nums text-slate-400">{exportJob.total ? `${Math.round(exportJob.progress * 100 / exportJob.total)}%` : exportJob.status === 'queued' ? 'Queued' : 'Preparing'}</span></div>
            <div role="progressbar" aria-label="Historical archive progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={exportJob.total ? Math.round(exportJob.progress * 100 / exportJob.total) : 0} className="h-2 overflow-hidden rounded-full bg-slate-800"><div className="h-full rounded-full bg-emerald-400 transition-all duration-500" style={{ width: `${exportJob.total ? Math.max(2, Math.min(100, exportJob.progress * 100 / exportJob.total)) : exportJob.status === 'queued' ? 3 : 8}%` }}/></div>
            {exportJob.status === 'running' && <p className="text-[11px] text-slate-400">{exportJob.progress.toLocaleString()} / {exportJob.total.toLocaleString()} records · {exportJob.estimatedRemainingMs == null ? 'Estimating time…' : `about ${formatEta(exportJob.estimatedRemainingMs)} remaining`}</p>}
            {exportJob.status === 'queued' && <p className="text-[11px] text-slate-400">The server is preparing this job. It continues if you reload or leave this page.</p>}
            {exportJob.status === 'downloading' && <p className="text-[11px] text-slate-400">The browser is receiving the file. The server will keep it available if transfer needs to be retried.</p>}
            {exportJob.status === 'complete' && <button type="button" onClick={() => void downloadReadyArchive()} disabled={busy} className="min-h-9 w-full rounded-lg bg-indigo-500 px-3 text-xs font-bold text-white disabled:opacity-50">Download completed archive</button>}
            {exportJob.status === 'failed' && <p role="alert" className="text-[11px] text-rose-300">{exportJob.error}</p>}
          </div>}
          <p role="status" aria-live="polite" className="min-h-8 text-xs leading-5 text-slate-400">{message}</p>
        </aside>
      </div>
    </section>
  </main>;
};
