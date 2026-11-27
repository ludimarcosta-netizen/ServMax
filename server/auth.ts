import crypto from 'node:crypto';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import { all, bad, conflict, get, HttpError, notFound, now, run, tx, uid } from './db';
import { asObj, oneOf, requireAuth, requirePerm, str, wrap, type AuthUser } from './http';
import { audit } from './audit';
import { getSettings, saveSettings } from './settings';
import { segmentById } from '../shared/segments';
import { ROLES, type Role } from '../shared/permissions';

const COOKIE = 'sid';
const SESSION_DAYS = 7;
const ROLE_VALUES = ROLES.map((r) => r.value) as Role[];

export function hashPassword(pw: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPassword(pw: string, stored: string): boolean {
  const [alg, saltHex, hashHex] = stored.split('$');
  if (alg !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(pw, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

function parseCookies(header?: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function setCookie(res: Response, token: string, maxAgeSec: number) {
  const secure = process.env.COOKIE_SECURE === 'true' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}${secure}`);
}

function createSession(res: Response, userId: string) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  run('DELETE FROM sessions WHERE expires_at < ?', new Date().toISOString());
  run('INSERT INTO sessions(token_hash, user_id, expires_at, created_at) VALUES (?,?,?,?)', sha(token), userId, expires, now());
  setCookie(res, token, SESSION_DAYS * 86400);
}

/** Carrega req.user a partir do cookie de sessão (não bloqueia). */
export const loadUser: RequestHandler = (req, _res, next) => {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (token) {
    const row = get<AuthRow>(
      `SELECT u.id, u.name, u.email, u.role, u.employee_id FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`,
      sha(token), new Date().toISOString(),
    );
    if (row) req.user = toAuthUser(row);
  }
  next();
};

interface AuthRow { id: string; name: string; email: string; role: Role; employee_id: string | null }
const toAuthUser = (r: AuthRow): AuthUser => ({ id: r.id, name: r.name, email: r.email, role: r.role, employeeId: r.employee_id });

/** Exige application/json em escritas (defesa extra contra CSRF por formulário). */
export const jsonOnlyWrites: RequestHandler = (req, _res, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && req.headers['content-length'] !== '0' && req.headers['content-length'] !== undefined && !req.is('application/json')) {
    return next(new HttpError(415, 'Use application/json.'));
  }
  next();
};

// ---- limitação de tentativas de login (memória; uma instância) ----
const attempts = new Map<string, { n: number; first: number }>();
function throttle(key: string) {
  const t = Date.now();
  const a = attempts.get(key);
  if (a && t - a.first > 15 * 60_000) attempts.delete(key);
  const cur = attempts.get(key) ?? { n: 0, first: t };
  if (cur.n >= 10) throw new HttpError(429, 'Muitas tentativas. Aguarde 15 minutos.');
  cur.n++;
  attempts.set(key, cur);
}
const clearThrottle = (key: string) => attempts.delete(key);
export const resetThrottle = () => attempts.clear();

const clientKey = (req: Request, email: string) => `${req.ip}|${email.toLowerCase()}`;

function checkPassword(pw: string | null): string {
  if (!pw || pw.length < 8) throw bad('A senha deve ter ao menos 8 caracteres.');
  return pw;
}

export const authRouter = Router();

authRouter.get('/status', wrap(() => ({ hasUsers: !!get('SELECT 1 AS x FROM users LIMIT 1') })));

authRouter.post('/setup', wrap((req, res) => {
  const b = asObj(req.body);
  const user = tx(() => {
    if (get('SELECT 1 AS x FROM users LIMIT 1')) throw conflict('O sistema já foi configurado.');
    const name = str(b, 'name', { required: true, max: 120 })!;
    const email = str(b, 'email', { required: true, max: 160 })!.toLowerCase();
    const pw = checkPassword(str(b, 'password', { required: true, max: 200 }));
    const id = uid();
    const t = now();
    run('INSERT INTO users(id, name, email, password_hash, role, active, created_at, updated_at) VALUES (?,?,?,?,?,1,?,?)', id, name, email, hashPassword(pw), 'ADMIN', t, t);
    const s = getSettings();
    const seg = segmentById(str(b, 'segment') ?? 'COMPLETO');
    s.segment = seg.id;
    s.modules = [...seg.modules];
    s.company.name = str(b, 'companyName', { max: 160 }) ?? s.company.name;
    s.setupDone = true;
    saveSettings(s);
    audit({ id, name, email, role: 'ADMIN', employeeId: null }, 'setup', 'users', id, 'Configuração inicial');
    return id;
  });
  createSession(res, user);
  return me(user);
}));

authRouter.post('/login', wrap((req, res) => {
  const b = asObj(req.body);
  const email = (str(b, 'email', { required: true, max: 160 }) ?? '').toLowerCase();
  const pw = str(b, 'password', { required: true, max: 200 }) ?? '';
  const key = clientKey(req, email);
  throttle(key);
  const u = get<AuthRow & { password_hash: string; active: number }>('SELECT * FROM users WHERE email = ?', email);
  // executa o scrypt mesmo sem usuário, para não vazar existência por tempo
  const ok = u ? verifyPassword(pw, u.password_hash) : (verifyPassword(pw, 'scrypt$00$00'), false);
  if (!u || !ok || !u.active) throw new HttpError(401, 'E-mail ou senha inválidos.');
  clearThrottle(key);
  run('UPDATE users SET last_login_at = ? WHERE id = ?', now(), u.id);
  createSession(res, u.id);
  audit(toAuthUser(u), 'login', 'users', u.id);
  return me(u.id);
}));

authRouter.post('/logout', wrap((req, res) => {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (token) run('DELETE FROM sessions WHERE token_hash = ?', sha(token));
  setCookie(res, '', 0);
  return { ok: true };
}));

function me(userId: string) {
  const u = get<AuthRow>('SELECT id, name, email, role, employee_id FROM users WHERE id = ?', userId)!;
  return { user: toAuthUser(u), settings: getSettings() };
}

authRouter.get('/me', requireAuth, wrap((req) => me(req.user!.id)));

authRouter.post('/password', requireAuth, wrap((req) => {
  const b = asObj(req.body);
  const u = get<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = ?', req.user!.id)!;
  if (!verifyPassword(str(b, 'current', { required: true }) ?? '', u.password_hash)) throw bad('Senha atual incorreta.');
  const pw = checkPassword(str(b, 'password', { required: true, max: 200 }));
  run('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', hashPassword(pw), now(), req.user!.id);
  audit(req.user, 'password', 'users', req.user!.id);
  return { ok: true };
}));

// ---------- administração de usuários ----------
export const usersRouter = Router();
usersRouter.use(requirePerm('users', 'r'));

usersRouter.get('/', wrap(() =>
  all(`SELECT u.id, u.name, u.email, u.role, u.active, u.employee_id, u.last_login_at, e.name AS employee_name
       FROM users u LEFT JOIN employees e ON e.id = u.employee_id ORDER BY u.name`)));

usersRouter.post('/', requirePerm('users', 'w'), wrap((req) => {
  const b = asObj(req.body);
  const id = uid();
  const t = now();
  run('INSERT INTO users(id, employee_id, name, email, password_hash, role, active, created_at, updated_at) VALUES (?,?,?,?,?,?,1,?,?)',
    id, str(b, 'employee_id'), str(b, 'name', { required: true, max: 120 })!, str(b, 'email', { required: true, max: 160 })!.toLowerCase(),
    hashPassword(checkPassword(str(b, 'password', { required: true, max: 200 }))), oneOf(b, 'role', ROLE_VALUES), t, t);
  audit(req.user, 'create', 'users', id, String(b.email));
  return { id };
}));

usersRouter.patch('/:id', requirePerm('users', 'w'), wrap((req) => {
  const b = asObj(req.body);
  const id = String(req.params.id);
  const cur = get<{ role: Role; active: number }>('SELECT role, active FROM users WHERE id = ?', id);
  if (!cur) throw notFound();
  const role = b.role !== undefined ? oneOf(b, 'role', ROLE_VALUES) : cur.role;
  const active = b.active !== undefined ? (b.active ? 1 : 0) : cur.active;
  const losesAdmin = cur.role === 'ADMIN' && cur.active === 1 && (role !== 'ADMIN' || active === 0);
  if (losesAdmin && (get<{ n: number }>("SELECT COUNT(*) AS n FROM users WHERE role='ADMIN' AND active=1")?.n ?? 0) <= 1) {
    throw conflict('É preciso manter ao menos um administrador ativo.');
  }
  tx(() => {
    run('UPDATE users SET name = COALESCE(?, name), employee_id = ?, role = ?, active = ?, updated_at = ? WHERE id = ?',
      str(b, 'name', { max: 120 }), b.employee_id === undefined ? (get<{ employee_id: string | null }>('SELECT employee_id FROM users WHERE id=?', id)?.employee_id ?? null) : str(b, 'employee_id'), role, active, now(), id);
    if (b.password) run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(checkPassword(str(b, 'password', { max: 200 }))), id);
    if (!active || b.password) run('DELETE FROM sessions WHERE user_id = ?', id);
  });
  audit(req.user, 'update', 'users', id);
  return { ok: true };
}));
