import { lazy, Suspense, useEffect, useState, type ComponentType } from 'react';
import {
  BarChart3, Boxes, CalendarDays, FileText, HardHat, LayoutDashboard, LogOut, Menu, Moon, Package, PackageCheck,
  Settings, ShoppingBag, ShoppingCart, Shirt, Sun, Truck, Users, UserCog, Wallet, Wrench,
} from 'lucide-react';
import { useApp, useHashRoute } from './lib/app';
import { EntityPage } from './ui/forms';
import { ErrorBoundary, Loading } from './ui/kit';
import type { Resource } from '../shared/permissions';
import type { ModuleId } from '../shared/segments';
import { LoginPage } from './pages/Login';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const lazyPage = (f: () => Promise<{ default: ComponentType<any> }>) => lazy(f);
const Dashboard = lazyPage(() => import('./pages/Dashboard'));
const Sales = lazyPage(() => import('./pages/Sales'));
const Quotes = lazyPage(() => import('./pages/Quotes'));
const Conditionals = lazyPage(() => import('./pages/Conditionals'));
const WorkOrders = lazyPage(() => import('./pages/WorkOrders'));
const Projects = lazyPage(() => import('./pages/Projects'));
const Purchases = lazyPage(() => import('./pages/Purchases'));
const Products = lazyPage(() => import('./pages/Products'));
const Stock = lazyPage(() => import('./pages/Stock'));
const Finance = lazyPage(() => import('./pages/Finance'));
const Employees = lazyPage(() => import('./pages/Employees'));
const Reports = lazyPage(() => import('./pages/Reports'));
const SettingsPage = lazyPage(() => import('./pages/Settings'));
const PublicQuote = lazyPage(() => import('./pages/PublicQuote'));

interface NavItem { path: string; label: string; icon: ComponentType<{ size?: number }>; module: ModuleId | null; res: Resource; group: string; el: ComponentType }

const NAV: NavItem[] = [
  { path: '/', label: 'Painel', icon: LayoutDashboard, module: 'dashboard', res: 'customers', group: '', el: Dashboard },
  { path: '/vendas', label: 'Vendas / PDV', icon: ShoppingCart, module: 'vendas', res: 'sales', group: 'Comercial', el: Sales },
  { path: '/orcamentos', label: 'Orçamentos', icon: FileText, module: 'orcamentos', res: 'quotes', group: 'Comercial', el: Quotes },
  { path: '/condicional', label: 'Condicional', icon: Shirt, module: 'condicional', res: 'conditionals', group: 'Comercial', el: Conditionals },
  { path: '/os', label: 'Ordens de serviço', icon: Wrench, module: 'os', res: 'workorders', group: 'Comercial', el: WorkOrders },
  { path: '/obras', label: 'Obras e projetos', icon: HardHat, module: 'obras', res: 'projects', group: 'Comercial', el: Projects },
  { path: '/clientes', label: 'Clientes', icon: Users, module: 'clientes', res: 'customers', group: 'Cadastros', el: () => <EntityPage entity="customers" sub="Pessoas físicas e jurídicas, com limite de crediário." /> },
  { path: '/produtos', label: 'Produtos e serviços', icon: Package, module: 'produtos', res: 'products', group: 'Cadastros', el: Products },
  { path: '/fornecedores', label: 'Fornecedores', icon: Truck, module: 'fornecedores', res: 'suppliers', group: 'Cadastros', el: () => <EntityPage entity="suppliers" /> },
  { path: '/estoque', label: 'Estoque', icon: Boxes, module: 'estoque', res: 'stock', group: 'Operação', el: Stock },
  { path: '/compras', label: 'Compras', icon: ShoppingBag, module: 'compras', res: 'purchases', group: 'Operação', el: Purchases },
  { path: '/financeiro', label: 'Financeiro e caixa', icon: Wallet, module: 'financeiro', res: 'finance', group: 'Gestão', el: Finance },
  { path: '/funcionarios', label: 'Funcionários', icon: UserCog, module: 'funcionarios', res: 'employees', group: 'Gestão', el: Employees },
  { path: '/agenda', label: 'Agenda', icon: CalendarDays, module: 'agenda', res: 'agenda', group: 'Gestão', el: () => <EntityPage entity="appointments" sub="Visitas, entregas e compromissos da equipe." /> },
  { path: '/relatorios', label: 'Relatórios', icon: BarChart3, module: 'relatorios', res: 'reports', group: 'Gestão', el: Reports },
  { path: '/config', label: 'Configurações', icon: Settings, module: null, res: 'settings', group: 'Sistema', el: SettingsPage },
];

function useTheme() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const d = document.documentElement.dataset.theme;
    return d === 'dark' || d === 'light' ? d : window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });
  const toggle = () => {
    const n = theme === 'dark' ? 'light' : 'dark';
    setTheme(n);
    document.documentElement.dataset.theme = n;
    try { localStorage.setItem('servmax-theme', n); } catch { /* armazenamento indisponível */ }
  };
  return { theme, toggle };
}

export function App() {
  const [route, go] = useHashRoute();
  const app = useApp();
  const { theme, toggle } = useTheme();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [route]);

  if (route.startsWith('/p/')) return <Suspense fallback={<Loading />}><PublicQuote token={route.slice(3)} /></Suspense>;
  if (!app.ready) return <div style={{ height: '100vh', display: 'grid', placeItems: 'center' }}><span className="spinner" /></div>;
  if (!app.me) return <LoginPage />;

  const items = NAV.filter((n) => (n.module === null || app.hasModule(n.module)) && (n.path === '/' || app.can(n.res, 'r')));
  const current = items.find((n) => (n.path === '/' ? route === '/' : route === n.path || route.startsWith(n.path + '/'))) ?? items[0];
  const groups = Array.from(new Set(items.map((i) => i.group)));
  const company = String(app.me.settings.company?.tradeName || app.me.settings.company?.name || 'SERVMAX');
  const Page = current.el;

  return (
    <div className="shell">
      <aside className={`sidebar ${open ? 'open' : ''}`} aria-label="Navegação">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 10px 10px' }}>
          <div style={{ width: 28, height: 28, borderRadius: 8, background: 'var(--primary)', display: 'grid', placeItems: 'center', color: '#fff' }}><PackageCheck size={16} /></div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 600, letterSpacing: -0.2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{company}</div>
            <div style={{ fontSize: 11, color: 'var(--ink-4)' }}>SERVMAX</div>
          </div>
        </div>
        <div className="nav-scroll">
        {groups.map((g) => (
          <div key={g}>
            {g && <div className="nav-group">{g}</div>}
            {items.filter((i) => i.group === g).map((i) => (
              <a key={i.path} href={`#${i.path}`} className="nav-item" aria-current={i === current ? 'page' : undefined}><i.icon size={16} /> {i.label}</a>
            ))}
          </div>
        ))}
        </div>
        <div style={{ marginTop: 'auto', borderTop: '1px solid var(--hairline)', paddingTop: 10 }}>
          <div style={{ padding: '4px 10px', fontSize: 12.5 }}>
            <div style={{ fontWeight: 500 }}>{app.me.user.name}</div>
            <div style={{ color: 'var(--ink-4)' }}>{app.me.user.email}</div>
          </div>
          <button className="nav-item" onClick={toggle}>{theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />} Tema {theme === 'dark' ? 'claro' : 'escuro'}</button>
          <button className="nav-item" onClick={() => { void app.logout(); go('/'); }}><LogOut size={16} /> Sair</button>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <button className="btn btn-icon btn-ghost" aria-label="Abrir menu" onClick={() => setOpen(true)}><Menu size={18} /></button>
          <strong>{current.label}</strong>
        </header>
        {open && <div className="overlay no-print" style={{ zIndex: 55 }} onClick={() => setOpen(false)} />}
        <main className="page" key={current.path}>
          <ErrorBoundary key={current.path}><Suspense fallback={<Loading />}><Page /></Suspense></ErrorBoundary>
        </main>
      </div>
    </div>
  );
}
