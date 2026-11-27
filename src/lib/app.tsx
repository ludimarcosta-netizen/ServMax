import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { GET, POST, type Row } from './api';
import { can as canRole, type Resource, type Role } from '../../shared/permissions';
import { segmentById, type ModuleId } from '../../shared/segments';

export interface Me {
  user: { id: string; name: string; email: string; role: Role; employeeId: string | null };
  settings: Row;
}

interface Ctx {
  me: Me | null;
  ready: boolean;
  hasUsers: boolean;
  refresh: () => Promise<void>;
  setMe: (m: Me | null) => void;
  logout: () => Promise<void>;
  can: (res: Resource, a?: 'r' | 'w') => boolean;
  hasModule: (m: ModuleId) => boolean;
  osLabel: string;
  osPlural: string;
  variantAttributes: string[];
}

const AppCtx = createContext<Ctx | null>(null);
export const useApp = (): Ctx => {
  const c = useContext(AppCtx);
  if (!c) throw new Error('AppProvider ausente');
  return c;
};

export function AppProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [ready, setReady] = useState(false);
  const [hasUsers, setHasUsers] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const st = await GET<{ hasUsers: boolean }>('/auth/status');
      setHasUsers(st.hasUsers);
      setMe(st.hasUsers ? await GET<Me>('/auth/me').catch(() => null) : null);
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    const h = () => setMe(null);
    window.addEventListener('auth:expired', h);
    return () => window.removeEventListener('auth:expired', h);
  }, []);

  const logout = useCallback(async () => { await POST('/auth/logout').catch(() => null); setMe(null); }, []);

  const value = useMemo<Ctx>(() => {
    const seg = segmentById(me?.settings.segment);
    const mods: string[] = me?.settings.modules ?? [];
    return {
      me, ready, hasUsers, refresh, setMe, logout,
      can: (res, a = 'r') => canRole(me?.user.role, res, a),
      hasModule: (m) => mods.includes(m),
      osLabel: seg.osLabel, osPlural: seg.osPlural, variantAttributes: seg.variantAttributes,
    };
  }, [me, ready, hasUsers, refresh, logout]);

  return <AppCtx.Provider value={value}>{children}</AppCtx.Provider>;
}

// ---------- roteamento por hash ----------
export function useHashRoute(): [string, (to: string) => void] {
  const read = () => (window.location.hash.replace(/^#/, '') || '/');
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const h = () => setRoute(read());
    window.addEventListener('hashchange', h);
    return () => window.removeEventListener('hashchange', h);
  }, []);
  return [route, (to) => { window.location.hash = to; }];
}

// ---------- notificações ----------
interface Toast { id: number; msg: string; kind: 'info' | 'error' | 'ok' }
const ToastCtx = createContext<(msg: string, kind?: Toast['kind']) => void>(() => undefined);
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((msg: string, kind: Toast['kind'] = 'info') => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, msg, kind }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), kind === 'error' ? 7000 : 3500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.msg}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}

/** Executa uma ação com tratamento de erro padronizado (toast). */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async <T,>(fn: () => Promise<T>, okMsg?: string): Promise<T | undefined> => {
    setBusy(true);
    try {
      const r = await fn();
      if (okMsg) toast(okMsg, 'ok');
      return r;
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erro inesperado', 'error');
      return undefined;
    } finally {
      setBusy(false);
    }
  }, [toast]);
  return { run, busy };
}
