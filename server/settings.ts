import { get, run, now } from './db';
import { MODULES, segmentById, type ModuleId } from '../shared/segments';

export interface AppSettings {
  setupDone: boolean;
  segment: string;
  modules: ModuleId[];
  company: {
    name: string; tradeName: string; document: string; phone: string; email: string;
    address: string; city: string; state: string; pixKey: string; footer: string; terms: string;
  };
  config: {
    allowNegativeStock: boolean;
    requireCashSession: boolean;
    interestPctMonthly: number;
    lateFeePct: number;
    defaultWarrantyDays: number;
    quoteValidityDays: number;
    conditionalDays: number;
    commissionBase: 'FATURAMENTO' | 'LUCRO';
    maxDiscountPctSeller: number;
  };
}

export const defaultSettings = (): AppSettings => ({
  setupDone: false,
  segment: 'COMPLETO',
  modules: segmentById('COMPLETO').modules,
  company: { name: 'Minha Empresa', tradeName: '', document: '', phone: '', email: '', address: '', city: '', state: '', pixKey: '', footer: 'Obrigado pela preferência!', terms: '' },
  config: {
    allowNegativeStock: false, requireCashSession: false, interestPctMonthly: 1, lateFeePct: 2,
    defaultWarrantyDays: 90, quoteValidityDays: 15, conditionalDays: 3, commissionBase: 'FATURAMENTO', maxDiscountPctSeller: 10,
  },
});

export function getSettings(): AppSettings {
  const row = get<{ value: string }>("SELECT value FROM settings WHERE key = 'app'");
  const d = defaultSettings();
  if (!row) return d;
  const s = JSON.parse(row.value) as Partial<AppSettings>;
  return { ...d, ...s, company: { ...d.company, ...s.company }, config: { ...d.config, ...s.config } };
}

export function saveSettings(s: AppSettings): AppSettings {
  const always = MODULES.filter((m) => m.always).map((m) => m.id);
  s.modules = Array.from(new Set([...always, ...s.modules.filter((m) => MODULES.some((x) => x.id === m))]));
  run(
    "INSERT INTO settings(key, value, updated_at) VALUES ('app', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    JSON.stringify(s),
    now(),
  );
  return s;
}
