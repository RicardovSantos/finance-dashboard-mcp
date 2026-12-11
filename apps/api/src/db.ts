import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

export type Db = DatabaseSync;

export function openDb(file?: string): Db {
  let target = file;
  if (!target) {
    fs.mkdirSync(config.dataDir, { recursive: true });
    target = path.join(config.dataDir, 'fincontrol.db');
  }
  const db = new DatabaseSync(target);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      item_id TEXT,
      type TEXT NOT NULL,
      subtype TEXT,
      name TEXT NOT NULL,
      number TEXT,
      balance REAL,
      currency TEXT,
      credit_limit REAL,
      available_credit REAL,
      due_date TEXT,
      close_date TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS transactions (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      date TEXT NOT NULL,
      description TEXT NOT NULL,
      merchant TEXT,
      value REAL NOT NULL,
      direction TEXT NOT NULL,
      category TEXT,
      kind TEXT NOT NULL DEFAULT 'normal',
      status TEXT,
      currency TEXT,
      installment_number INTEGER,
      total_installments INTEGER,
      purchase_date TEXT,
      bill_month TEXT,
      synced_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(date);
    CREATE INDEX IF NOT EXISTS idx_tx_account ON transactions(account_id, date);
    CREATE TABLE IF NOT EXISTS debts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      creditor TEXT,
      total REAL NOT NULL DEFAULT 0,
      remaining REAL NOT NULL DEFAULT 0,
      monthly_payment REAL NOT NULL DEFAULT 0,
      due_day INTEGER,
      interest_rate REAL,
      notes TEXT,
      archived INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS budget_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      amount REAL NOT NULL,
      start_month TEXT NOT NULL,
      installments INTEGER,
      due_day INTEGER,
      match_text TEXT,
      notes TEXT,
      archived INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS budget_status (
      month TEXT NOT NULL,
      ref TEXT NOT NULL,
      status TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (month, ref)
    );
    CREATE TABLE IF NOT EXISTS card_splits (
      group_key TEXT PRIMARY KEY,
      person TEXT NOT NULL,
      share_percent REAL,
      share_amount REAL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
  return db;
}

export function getMeta<T>(db: Db, key: string): T | null {
  const row = db.prepare('SELECT value FROM meta WHERE key=?').get(key) as { value: string } | undefined;
  return row ? (JSON.parse(row.value) as T) : null;
}

export function setMeta(db: Db, key: string, value: unknown): void {
  db.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(
    key,
    JSON.stringify(value),
  );
}

export function all<T = Record<string, unknown>>(db: Db, sql: string, ...params: (string | number | null)[]): T[] {
  return db.prepare(sql).all(...params) as T[];
}

export function one<T = Record<string, unknown>>(db: Db, sql: string, ...params: (string | number | null)[]): T | undefined {
  return db.prepare(sql).get(...params) as T | undefined;
}
