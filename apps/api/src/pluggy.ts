import { config } from './config.js';

/** Erro seguro para log/UI: carrega só o status HTTP e a rota, nunca o corpo da resposta. */
export class PluggyError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

export interface PluggyAccount {
  id: string;
  type: string;
  subtype?: string;
  name?: string;
  marketingName?: string;
  number?: string;
  balance?: number;
  currencyCode?: string;
  creditData?: {
    creditLimit?: number;
    availableCreditLimit?: number;
    balanceCloseDate?: string;
    balanceDueDate?: string;
  } | null;
}

export interface PluggyTransaction {
  id: string;
  accountId: string;
  date: string;
  description: string;
  descriptionRaw?: string | null;
  amount: number;
  amountInAccountCurrency?: number | null;
  currencyCode?: string;
  type: 'DEBIT' | 'CREDIT';
  status?: string;
  category?: string | null;
  merchant?: { name?: string; businessName?: string } | null;
  creditCardMetadata?: {
    installmentNumber?: number;
    totalInstallments?: number;
    purchaseDate?: string;
    billId?: string;
    billForecastDate?: string;
    billPostDate?: string;
  } | null;
}

export interface PluggyItemInfo {
  id: string;
  status?: string;
  executionStatus?: string;
  lastUpdatedAt?: string | null;
  consentExpiresAt?: string | null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class PluggyClient {
  private apiKey: string | null = null;
  private apiKeyAt = 0;

  private async raw(path: string, init: RequestInit, attempt = 0): Promise<unknown> {
    const route = path.split('?')[0];
    let response: Response;
    try {
      response = await fetch(config.pluggy.baseUrl + path, { ...init, signal: AbortSignal.timeout(25_000) });
    } catch {
      if (attempt < 2) {
        await sleep(1000 * (attempt + 1));
        return this.raw(path, init, attempt + 1);
      }
      throw new PluggyError(`Sem resposta da Pluggy em ${route}`);
    }
    if ((response.status === 429 || response.status >= 500) && attempt < 2) {
      await sleep(1500 * (attempt + 1));
      return this.raw(path, init, attempt + 1);
    }
    if (!response.ok) throw new PluggyError(`Pluggy respondeu HTTP ${response.status} em ${route}`, response.status);
    return response.json();
  }

  private async auth(): Promise<string> {
    // a apiKey da Pluggy vale 2h; renovamos com folga
    if (this.apiKey && Date.now() - this.apiKeyAt < 90 * 60_000) return this.apiKey;
    const { clientId, clientSecret } = config.pluggy;
    const body = (await this.raw('/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId, clientSecret }),
    })) as { apiKey?: string };
    if (!body.apiKey) throw new PluggyError('Autenticação da Pluggy sem apiKey');
    this.apiKey = body.apiKey;
    this.apiKeyAt = Date.now();
    return this.apiKey;
  }

  private async get<T>(path: string): Promise<T> {
    try {
      return (await this.raw(path, { headers: { 'X-API-KEY': await this.auth() } })) as T;
    } catch (err) {
      if (err instanceof PluggyError && err.status === 403 && this.apiKey) {
        // apiKey expirada: renova uma vez
        this.apiKey = null;
        return (await this.raw(path, { headers: { 'X-API-KEY': await this.auth() } })) as T;
      }
      throw err;
    }
  }

  async item(itemId: string): Promise<PluggyItemInfo> {
    return this.get<PluggyItemInfo>(`/items/${encodeURIComponent(itemId)}`);
  }

  async accounts(itemId: string): Promise<PluggyAccount[]> {
    const page = await this.get<{ results?: PluggyAccount[] }>(`/accounts?itemId=${encodeURIComponent(itemId)}`);
    return page.results ?? [];
  }

  /** Todas as transações da conta, via paginação por cursor (/v2/transactions). */
  async transactions(accountId: string, maxPages = 60): Promise<PluggyTransaction[]> {
    const out: PluggyTransaction[] = [];
    let query = `?accountId=${encodeURIComponent(accountId)}`;
    for (let i = 0; i < maxPages; i++) {
      const page = await this.get<{ results?: PluggyTransaction[]; next?: string | null }>(`/v2/transactions${query}`);
      out.push(...(page.results ?? []));
      if (!page.next || !page.results?.length) return out;
      query = page.next.startsWith('?') ? page.next : `?${page.next}`;
    }
    throw new PluggyError(`Paginação excedeu ${maxPages} páginas para uma conta`);
  }
}
