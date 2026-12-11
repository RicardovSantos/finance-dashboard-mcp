import { useCallback, useEffect, useState } from 'react';

export interface Category { category: string; total: number; count: number; percent: number }
export interface Merchant { name: string; total: number; count: number }
export interface SyncInfo {
  configured: boolean;
  last: null | {
    at: string; ok: boolean; error: string | null; accounts: number; transactions: number;
    inserted: number; updated: number; diagnostics: Record<string, number>;
    items: { id: string; status?: string; lastUpdatedAt: string | null; consentExpiresAt: string | null }[];
  };
}
export interface Overview {
  month: string; today: string;
  income: number; expenses: number; balance: number; upcoming: number; projectedExpenses: number;
  averagePerDay: number; investments: number; transactionCount: number;
  previous: { income: number; expenses: number };
  expensesDeltaPercent: number | null;
  categories: Category[]; topMerchants: Merchant[];
  series: { month: string; income: number; expenses: number; balance: number }[];
  accounts: { bankBalance: number; creditUsed: number; accounts: { id: string; name: string; type: string; balance: number | null }[] };
  coverage: { firstDate: string | null; lastDate: string | null; transactionCount: number };
  sync: SyncInfo;
}
export interface Tx {
  id: string; date: string; description: string; merchant: string | null; value: number;
  direction: 'in' | 'out'; category: string | null; categoryLabel: string; kind: string; status: string | null;
  installment_number: number | null; total_installments: number | null; account: string | null; account_type: string | null;
}
export interface TxPage { total: number; sumOut: number; sumIn: number; items: Tx[] }
export interface Card {
  id: string; name: string; number: string | null; limit: number | null; available: number | null; used: number | null;
  usedPercent: number | null; dueDate: string | null; closeDate: string | null;
  bills: { month: string; total: number; count: number; status: 'futura' | 'atual' | 'anterior' }[];
}
export interface Installments {
  items: { description: string; installmentValue: number; totalInstallments: number; paidInstallments: number;
    remainingInstallments: number; remainingAmount: number; nextDate: string | null }[];
  totalRemaining: number; monthlyCommitment: number;
}
export interface Recurring { items: { name: string; averageValue: number; monthsSeen: number; lastDate: string }[]; monthlyTotal: number }
export interface Debt {
  id: number; name: string; creditor: string | null; total: number; remaining: number;
  monthly_payment: number; due_day: number | null; interest_rate: number | null; notes: string | null;
}
export interface Debts { items: Debt[]; totalRemaining: number; monthlyPayments: number }
export interface BudgetMatched { date: string; description: string; value: number }
export interface BudgetLine {
  id: number; name: string; amount: number; dueDay: number | null; matchText: string | null; notes: string | null;
  paid: boolean; paidSource: 'manual' | 'auto' | null; matched: BudgetMatched | null;
}
export interface BudgetDebtLine extends BudgetLine { installment: number | null; totalInstallments: number | null; remainingAfter: number }
export interface BudgetCardItem {
  id: string | null; groupKey: string; date: string; description: string; value: number;
  installmentNumber: number | null; totalInstallments: number | null; projected: boolean;
  split: { person: string; sharePercent: number | null; shareAmount: number | null } | null; owed: number;
}
export interface Budget {
  month: string; today: string;
  income: { items: BudgetLine[]; total: number };
  fixed: { items: BudgetLine[]; total: number };
  debts: { items: BudgetDebtLine[]; total: number };
  card: {
    billMonth: string; total: number; othersOwe: number; personal: number; paid: boolean;
    paidSource: 'manual' | 'auto' | null; dueDate: string | null; items: BudgetCardItem[];
  };
  reimbursements: { person: string; amount: number; paid: boolean; paidSource: 'manual' | 'auto' | null; items: string[] }[];
  totals: {
    income: number; reimbursements: number; outflow: number; net: number; personalSpend: number;
    paidOut: number; pendingOut: number; receivedIn: number; pendingIn: number;
  };
  owed: { card: number; debts: number; total: number };
  projection: {
    month: string; income: number; card: number; cardRecurringEstimate: number; fixed: number; debts: number;
    reimbursements: number; net: number;
  }[];
  bankBalance: number | null;
}
export type BudgetKind = 'income' | 'fixed' | 'debt';
export interface BudgetItem {
  id: number; kind: BudgetKind; name: string; amount: number; start_month: string; installments: number | null;
  due_day: number | null; match_text: string | null; notes: string | null; archived?: number; created_at?: string;
}
export interface Settings { pluggyConfigured: boolean; mcpEnabled: boolean; syncIntervalHours: number }

let onUnauthorized: () => void = () => undefined;
export const setUnauthorizedHandler = (fn: () => void) => (onUnauthorized = fn);

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: init?.method ?? 'GET',
    headers: init?.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/login') onUnauthorized();
  if (!res.ok) throw new ApiError((data as { error?: string }).error ?? `Erro ${res.status}`, res.status);
  return data as T;
}

/** Carrega um endpoint; `reload` refaz a chamada. Mantém o dado anterior enquanto recarrega. */
export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (path === null) return;
    let alive = true;
    setLoading(true);
    api<T>(path)
      .then((d) => alive && (setData(d), setError(null)))
      .catch((e: Error) => alive && setError(e.message))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [path, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, loading, reload };
}
