import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';

export type ExportJobStatus = 'queued' | 'running' | 'complete' | 'downloading' | 'failed' | 'downloaded';
export type ExportJob = {
  id: string; ownerId: string; status: ExportJobStatus; phase: string; progress: number; total: number;
  startedAt: number; updatedAt: number; estimatedRemainingMs: number | null; outputPath: string | null;
  error: string | null; params: Record<string, unknown>;
};

function openDb() {
  const dir = path.resolve(process.cwd(), 'data'); fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'admin_export_jobs.sqlite'));
  db.exec(`CREATE TABLE IF NOT EXISTS admin_export_jobs (
    id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, status TEXT NOT NULL, phase TEXT NOT NULL,
    progress INTEGER NOT NULL, total INTEGER NOT NULL, started_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    estimated_remaining_ms INTEGER, output_path TEXT, error TEXT, params_json TEXT NOT NULL)`);
  return db;
}

function mapRow(row: any): ExportJob {
  return { id: row.id, ownerId: row.owner_id, status: row.status, phase: row.phase, progress: row.progress,
    total: row.total, startedAt: row.started_at, updatedAt: row.updated_at,
    estimatedRemainingMs: row.estimated_remaining_ms, outputPath: row.output_path, error: row.error,
    params: JSON.parse(row.params_json) };
}

export function createExportJob(ownerId: string, params: Record<string, unknown>) {
  const db = openDb(); const now = Date.now(); const id = `exp_${randomBytes(16).toString('hex')}`;
  try {
    db.prepare(`INSERT INTO admin_export_jobs(id,owner_id,status,phase,progress,total,started_at,updated_at,estimated_remaining_ms,output_path,error,params_json)
      VALUES(?,?,'queued','Queued',0,0,?,?,NULL,NULL,NULL,?)`).run(id, ownerId, now, now, JSON.stringify(params));
    return getExportJob(id, ownerId)!;
  } finally { db.close(); }
}

export function getExportJob(id: string, ownerId: string): ExportJob | null {
  const db = openDb();
  try { const row = db.prepare('SELECT * FROM admin_export_jobs WHERE id=? AND owner_id=?').get(id, ownerId); return row ? mapRow(row) : null; }
  finally { db.close(); }
}

export function updateExportJob(id: string, ownerId: string, patch: Partial<Omit<ExportJob, 'id' | 'ownerId' | 'params'>>): void {
  const columns: Record<string, string> = { status:'status', phase:'phase', progress:'progress', total:'total', startedAt:'started_at', updatedAt:'updated_at', estimatedRemainingMs:'estimated_remaining_ms', outputPath:'output_path', error:'error' };
  const entries = Object.entries(patch).filter(([key]) => columns[key]);
  if (!entries.length) return;
  const db = openDb();
  try { db.prepare(`UPDATE admin_export_jobs SET ${entries.map(([key]) => `${columns[key]}=?`).join(',')} WHERE id=? AND owner_id=?`).run(...entries.map(([,value]) => value ?? null), id, ownerId); }
  finally { db.close(); }
}

export function listRecoverableExportJobs(): ExportJob[] {
  const db = openDb();
  try { return (db.prepare("SELECT * FROM admin_export_jobs WHERE status IN ('queued','running') ORDER BY started_at").all() as any[]).map(mapRow); }
  finally { db.close(); }
}
