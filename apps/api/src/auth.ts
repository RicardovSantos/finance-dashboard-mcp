import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { config, loginEnabled, sessionSecret } from './config.js';

const COOKIE = 'fc_session';
const SESSION_DAYS = 30;

const digest = (s: string) => createHash('sha256').update(s).digest();

/** Comparação em tempo constante (hash antes, para aceitar tamanhos diferentes). */
export const safeEqual = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

let secret: string | null = null;
const key = () => (secret ??= sessionSecret());
const sign = (payload: string) => createHmac('sha256', key()).update(payload).digest('base64url');

export function makeToken(now = Date.now()): string {
  const payload = String(now + SESSION_DAYS * 86_400_000);
  return `${payload}.${sign(payload)}`;
}

export function validToken(token: string | undefined, now = Date.now()): boolean {
  if (!token) return false;
  const [payload, mac] = token.split('.');
  if (!payload || !mac || !safeEqual(mac, sign(payload))) return false;
  return Number(payload) > now;
}

function cookieValue(req: Request): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === COOKIE) return rest.join('=');
  }
  return undefined;
}

export const isAuthenticated = (req: Request) => validToken(cookieValue(req));

export function setSessionCookie(req: Request, res: Response) {
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.setHeader(
    'Set-Cookie',
    `${COOKIE}=${makeToken()}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_DAYS * 86_400}${secure ? '; Secure' : ''}`,
  );
}

export const clearSessionCookie = (res: Response) =>
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);

export function requireSession(req: Request, res: Response, next: NextFunction) {
  if (!isAuthenticated(req)) return res.status(401).json({ error: 'Não autenticado' });
  next();
}

export const checkPassword = (password: unknown) =>
  loginEnabled() && typeof password === 'string' && safeEqual(password, config.appPassword);

/** Limite de tentativas de login por IP: 8 erros a cada 10 minutos. */
const attempts = new Map<string, { n: number; reset: number }>();
export function loginLimiter(req: Request, res: Response, next: NextFunction) {
  const ip = req.ip || 'unknown';
  const now = Date.now();
  const entry = attempts.get(ip);
  if (entry && entry.reset > now && entry.n >= 8) {
    res.setHeader('Retry-After', String(Math.ceil((entry.reset - now) / 1000)));
    return res.status(429).json({ error: 'Muitas tentativas. Aguarde alguns minutos.' });
  }
  res.on('finish', () => {
    if (res.statusCode === 401) {
      const cur = attempts.get(ip);
      if (cur && cur.reset > now) cur.n++;
      else attempts.set(ip, { n: 1, reset: now + 10 * 60_000 });
    } else if (res.statusCode === 200) attempts.delete(ip);
  });
  next();
}
