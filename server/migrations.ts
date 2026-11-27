// SQL portável (SQLite agora, PostgreSQL depois): ids TEXT, dinheiro em centavos inteiros,
// datas em ISO-8601 TEXT, sem AUTOINCREMENT.
export interface Migration {
  id: string;
  sql: string;
}

const TS = `created_at TEXT NOT NULL, updated_at TEXT NOT NULL`;

export const migrations: Migration[] = [
  {
    id: '001_core',
    sql: `
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE sequences (name TEXT PRIMARY KEY, value INTEGER NOT NULL);

CREATE TABLE employees (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, document TEXT, job_title TEXT, department TEXT,
  phone TEXT, email TEXT, hire_date TEXT, birth_date TEXT,
  salary_cents INTEGER NOT NULL DEFAULT 0, commission_pct REAL NOT NULL DEFAULT 0,
  is_technician INTEGER NOT NULL DEFAULT 0, is_seller INTEGER NOT NULL DEFAULT 0,
  notes TEXT, active INTEGER NOT NULL DEFAULT 1, ${TS}
);
CREATE TABLE users (
  id TEXT PRIMARY KEY, employee_id TEXT REFERENCES employees(id), name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, role TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1, last_login_at TEXT, ${TS}
);
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE audit_log (
  id TEXT PRIMARY KEY, user_id TEXT, user_name TEXT, action TEXT NOT NULL,
  entity TEXT NOT NULL, entity_id TEXT, summary TEXT, created_at TEXT NOT NULL
);
CREATE INDEX idx_audit_created ON audit_log(created_at);

CREATE TABLE customers (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL DEFAULT 'PF' CHECK (kind IN ('PF','PJ')),
  name TEXT NOT NULL, trade_name TEXT, document TEXT, email TEXT, phone TEXT, whatsapp TEXT,
  zip_code TEXT, street TEXT, number TEXT, complement TEXT, neighborhood TEXT, city TEXT, state TEXT,
  birth_date TEXT, credit_limit_cents INTEGER NOT NULL DEFAULT 0, notes TEXT,
  active INTEGER NOT NULL DEFAULT 1, ${TS}
);
CREATE INDEX idx_customers_name ON customers(name);
CREATE TABLE suppliers (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, trade_name TEXT, document TEXT, email TEXT, phone TEXT,
  contact_name TEXT, zip_code TEXT, street TEXT, number TEXT, neighborhood TEXT, city TEXT, state TEXT,
  notes TEXT, active INTEGER NOT NULL DEFAULT 1, ${TS}
);
CREATE TABLE categories (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, active INTEGER NOT NULL DEFAULT 1, ${TS}
);

CREATE TABLE products (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'PRODUTO' CHECK (kind IN ('PRODUTO','SERVICO')),
  category_id TEXT REFERENCES categories(id), brand TEXT, unit TEXT NOT NULL DEFAULT 'un', description TEXT,
  warranty_days INTEGER NOT NULL DEFAULT 0, track_stock INTEGER NOT NULL DEFAULT 1,
  has_variants INTEGER NOT NULL DEFAULT 0, variant_attributes TEXT NOT NULL DEFAULT '[]',
  active INTEGER NOT NULL DEFAULT 1, ${TS}
);
CREATE INDEX idx_products_name ON products(name);
CREATE TABLE variants (
  id TEXT PRIMARY KEY, product_id TEXT NOT NULL REFERENCES products(id), sku TEXT NOT NULL UNIQUE,
  barcode TEXT, label TEXT NOT NULL DEFAULT '', attributes TEXT NOT NULL DEFAULT '{}',
  cost_cents INTEGER NOT NULL DEFAULT 0, price_cents INTEGER NOT NULL DEFAULT 0,
  min_stock REAL NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, ${TS}
);
CREATE INDEX idx_variants_product ON variants(product_id);
CREATE INDEX idx_variants_barcode ON variants(barcode);
CREATE TABLE stock_levels (
  variant_id TEXT PRIMARY KEY REFERENCES variants(id),
  on_hand REAL NOT NULL DEFAULT 0, reserved REAL NOT NULL DEFAULT 0
);
CREATE TABLE stock_movements (
  id TEXT PRIMARY KEY, variant_id TEXT NOT NULL REFERENCES variants(id), type TEXT NOT NULL,
  qty REAL NOT NULL DEFAULT 0, reserved_delta REAL NOT NULL DEFAULT 0, unit_cost_cents INTEGER NOT NULL DEFAULT 0,
  ref_type TEXT, ref_id TEXT, note TEXT, user_id TEXT, created_at TEXT NOT NULL
);
CREATE INDEX idx_stockmov_variant ON stock_movements(variant_id, created_at);
CREATE INDEX idx_stockmov_ref ON stock_movements(ref_type, ref_id);

CREATE TABLE doc_items (
  id TEXT PRIMARY KEY, doc_type TEXT NOT NULL, doc_id TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL DEFAULT 'PRODUTO', product_id TEXT, variant_id TEXT, description TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'un', qty REAL NOT NULL DEFAULT 1,
  unit_price_cents INTEGER NOT NULL DEFAULT 0, unit_cost_cents INTEGER NOT NULL DEFAULT 0,
  discount_cents INTEGER NOT NULL DEFAULT 0, total_cents INTEGER NOT NULL DEFAULT 0,
  qty_returned REAL NOT NULL DEFAULT 0, qty_kept REAL NOT NULL DEFAULT 0
);
CREATE INDEX idx_docitems_doc ON doc_items(doc_type, doc_id);

CREATE TABLE sales (
  id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, customer_id TEXT REFERENCES customers(id),
  seller_id TEXT REFERENCES employees(id), status TEXT NOT NULL DEFAULT 'ABERTA' CHECK (status IN ('ABERTA','CONCLUIDA','CANCELADA')),
  subtotal_cents INTEGER NOT NULL DEFAULT 0, discount_cents INTEGER NOT NULL DEFAULT 0,
  total_cents INTEGER NOT NULL DEFAULT 0, cost_cents INTEGER NOT NULL DEFAULT 0,
  origin_type TEXT, origin_id TEXT, notes TEXT, concluded_at TEXT, canceled_at TEXT, cancel_reason TEXT,
  created_by TEXT, ${TS}
);
CREATE INDEX idx_sales_created ON sales(created_at);
CREATE TABLE sale_payments (
  id TEXT PRIMARY KEY, sale_id TEXT NOT NULL REFERENCES sales(id), method TEXT NOT NULL,
  amount_cents INTEGER NOT NULL, installments INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE financial_entries (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('RECEBER','PAGAR')), description TEXT NOT NULL,
  category TEXT, customer_id TEXT REFERENCES customers(id), supplier_id TEXT REFERENCES suppliers(id),
  employee_id TEXT REFERENCES employees(id), ref_type TEXT, ref_id TEXT,
  installment_no INTEGER NOT NULL DEFAULT 1, installments INTEGER NOT NULL DEFAULT 1,
  due_date TEXT NOT NULL, amount_cents INTEGER NOT NULL, paid_cents INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ABERTO' CHECK (status IN ('ABERTO','PARCIAL','PAGO','CANCELADO')),
  method TEXT, notes TEXT, paid_at TEXT, created_by TEXT, ${TS}
);
CREATE INDEX idx_entries_due ON financial_entries(kind, status, due_date);
CREATE INDEX idx_entries_ref ON financial_entries(ref_type, ref_id);
CREATE TABLE cash_sessions (
  id TEXT PRIMARY KEY, opened_by TEXT, opened_at TEXT NOT NULL, opening_cents INTEGER NOT NULL DEFAULT 0,
  closed_at TEXT, closed_by TEXT, counted_cents INTEGER, expected_cents INTEGER, note TEXT
);
CREATE TABLE entry_payments (
  id TEXT PRIMARY KEY, entry_id TEXT NOT NULL REFERENCES financial_entries(id),
  amount_cents INTEGER NOT NULL, interest_cents INTEGER NOT NULL DEFAULT 0, discount_cents INTEGER NOT NULL DEFAULT 0,
  method TEXT NOT NULL, paid_at TEXT NOT NULL, cash_session_id TEXT REFERENCES cash_sessions(id),
  user_id TEXT, note TEXT, reversed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_entrypay_paid ON entry_payments(paid_at);
CREATE TABLE cash_movements (
  id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES cash_sessions(id),
  type TEXT NOT NULL CHECK (type IN ('SUPRIMENTO','SANGRIA','RECEBIMENTO','PAGAMENTO','ESTORNO')),
  method TEXT NOT NULL DEFAULT 'DINHEIRO', amount_cents INTEGER NOT NULL, ref_type TEXT, ref_id TEXT,
  note TEXT, user_id TEXT, created_at TEXT NOT NULL
);
CREATE TABLE commissions (
  id TEXT PRIMARY KEY, employee_id TEXT NOT NULL REFERENCES employees(id), ref_type TEXT NOT NULL, ref_id TEXT NOT NULL,
  base_cents INTEGER NOT NULL, pct REAL NOT NULL, amount_cents INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDENTE' CHECK (status IN ('PENDENTE','PAGA','CANCELADA')),
  entry_id TEXT, created_at TEXT NOT NULL, paid_at TEXT
);

CREATE TABLE quotes (
  id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, kind TEXT NOT NULL DEFAULT 'VENDA' CHECK (kind IN ('VENDA','SERVICO','OBRA')),
  customer_id TEXT REFERENCES customers(id), seller_id TEXT REFERENCES employees(id),
  status TEXT NOT NULL DEFAULT 'RASCUNHO' CHECK (status IN ('RASCUNHO','ENVIADO','APROVADO','RECUSADO','EXPIRADO','CONVERTIDO')),
  title TEXT, description TEXT, valid_until TEXT, subtotal_cents INTEGER NOT NULL DEFAULT 0,
  discount_cents INTEGER NOT NULL DEFAULT 0, total_cents INTEGER NOT NULL DEFAULT 0, cost_cents INTEGER NOT NULL DEFAULT 0,
  public_token TEXT NOT NULL UNIQUE, approved_at TEXT, approved_by_name TEXT, rejection_reason TEXT,
  converted_type TEXT, converted_id TEXT, notes TEXT, terms TEXT, created_by TEXT, ${TS}
);
CREATE TABLE conditionals (
  id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, customer_id TEXT NOT NULL REFERENCES customers(id),
  seller_id TEXT REFERENCES employees(id),
  status TEXT NOT NULL DEFAULT 'ABERTO' CHECK (status IN ('ABERTO','PARCIAL','CONCLUIDO','CANCELADO')),
  due_date TEXT NOT NULL, notes TEXT, created_by TEXT, ${TS}
);
CREATE TABLE work_orders (
  id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, customer_id TEXT NOT NULL REFERENCES customers(id),
  status TEXT NOT NULL DEFAULT 'ABERTA' CHECK (status IN ('ABERTA','EM_ANALISE','AGUARDANDO_APROVACAO','AGUARDANDO_PECA','EM_EXECUCAO','CONCLUIDA','ENTREGUE','CANCELADA')),
  priority TEXT NOT NULL DEFAULT 'NORMAL' CHECK (priority IN ('BAIXA','NORMAL','ALTA','URGENTE')),
  technician_id TEXT REFERENCES employees(id), equipment TEXT, brand TEXT, model TEXT, serial TEXT, accessories TEXT,
  problem TEXT NOT NULL, diagnosis TEXT, solution TEXT, promised_date TEXT, concluded_at TEXT, delivered_at TEXT,
  warranty_days INTEGER NOT NULL DEFAULT 0, warranty_until TEXT, quote_id TEXT,
  subtotal_cents INTEGER NOT NULL DEFAULT 0, discount_cents INTEGER NOT NULL DEFAULT 0,
  total_cents INTEGER NOT NULL DEFAULT 0, cost_cents INTEGER NOT NULL DEFAULT 0,
  notes TEXT, created_by TEXT, ${TS}
);
CREATE TABLE purchases (
  id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, supplier_id TEXT NOT NULL REFERENCES suppliers(id),
  status TEXT NOT NULL DEFAULT 'RASCUNHO' CHECK (status IN ('RASCUNHO','RECEBIDA','CANCELADA')),
  invoice_number TEXT, issue_date TEXT, received_at TEXT, subtotal_cents INTEGER NOT NULL DEFAULT 0,
  discount_cents INTEGER NOT NULL DEFAULT 0, freight_cents INTEGER NOT NULL DEFAULT 0,
  total_cents INTEGER NOT NULL DEFAULT 0, notes TEXT, created_by TEXT, ${TS}
);

CREATE TABLE projects (
  id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, name TEXT NOT NULL, customer_id TEXT REFERENCES customers(id),
  manager_id TEXT REFERENCES employees(id), address TEXT,
  status TEXT NOT NULL DEFAULT 'PLANEJAMENTO' CHECK (status IN ('PLANEJAMENTO','EM_ANDAMENTO','PAUSADA','CONCLUIDA','CANCELADA')),
  budget_cents INTEGER NOT NULL DEFAULT 0, contract_cents INTEGER NOT NULL DEFAULT 0,
  start_date TEXT, end_date TEXT, quote_id TEXT, notes TEXT, ${TS}
);
CREATE TABLE project_stages (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), name TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0, start_date TEXT, end_date TEXT, progress_pct REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'PENDENTE' CHECK (status IN ('PENDENTE','EM_ANDAMENTO','CONCLUIDA')),
  budget_cents INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE project_costs (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), stage_id TEXT REFERENCES project_stages(id),
  kind TEXT NOT NULL CHECK (kind IN ('MATERIAL','MAO_DE_OBRA','TERCEIRIZADO','OUTRO')),
  description TEXT NOT NULL, variant_id TEXT REFERENCES variants(id), qty REAL NOT NULL DEFAULT 1,
  unit_cost_cents INTEGER NOT NULL DEFAULT 0, total_cents INTEGER NOT NULL DEFAULT 0, date TEXT NOT NULL,
  supplier_id TEXT REFERENCES suppliers(id), created_at TEXT NOT NULL
);
CREATE TABLE project_measurements (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), number INTEGER NOT NULL,
  date TEXT NOT NULL, description TEXT, amount_cents INTEGER NOT NULL, due_date TEXT,
  status TEXT NOT NULL DEFAULT 'ABERTA' CHECK (status IN ('ABERTA','FATURADA')), created_at TEXT NOT NULL
);

CREATE TABLE appointments (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'COMPROMISSO',
  date TEXT NOT NULL, start_time TEXT, end_time TEXT, employee_id TEXT REFERENCES employees(id),
  customer_id TEXT REFERENCES customers(id), ref_type TEXT, ref_id TEXT,
  status TEXT NOT NULL DEFAULT 'AGENDADO' CHECK (status IN ('AGENDADO','REALIZADO','CANCELADO')),
  notes TEXT, ${TS}
);
CREATE INDEX idx_appointments_date ON appointments(date);
CREATE TABLE attendance (
  id TEXT PRIMARY KEY, employee_id TEXT NOT NULL REFERENCES employees(id), date TEXT NOT NULL,
  clock_in TEXT, clock_out TEXT, note TEXT, ${TS}
);
`,
  },
];
