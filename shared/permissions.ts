export type Role = 'ADMIN' | 'GERENTE' | 'FINANCEIRO' | 'VENDEDOR' | 'TECNICO' | 'ESTOQUISTA';

export const ROLES: { value: Role; label: string }[] = [
  { value: 'ADMIN', label: 'Administrador' },
  { value: 'GERENTE', label: 'Gerente' },
  { value: 'FINANCEIRO', label: 'Financeiro' },
  { value: 'VENDEDOR', label: 'Vendedor / Atendente' },
  { value: 'TECNICO', label: 'Técnico' },
  { value: 'ESTOQUISTA', label: 'Estoquista' },
];

export type Resource =
  | 'customers' | 'suppliers' | 'categories' | 'products' | 'stock' | 'sales' | 'quotes'
  | 'conditionals' | 'workorders' | 'purchases' | 'finance' | 'cash' | 'projects'
  | 'employees' | 'users' | 'settings' | 'reports' | 'agenda' | 'audit';

type Access = { r: Role[]; w: Role[] };
const ALL: Role[] = ['ADMIN', 'GERENTE', 'FINANCEIRO', 'VENDEDOR', 'TECNICO', 'ESTOQUISTA'];
const A: Role[] = ['ADMIN'];
const AG: Role[] = ['ADMIN', 'GERENTE'];

export const ACCESS: Record<Resource, Access> = {
  customers: { r: ALL, w: ['ADMIN', 'GERENTE', 'FINANCEIRO', 'VENDEDOR'] },
  suppliers: { r: ALL, w: ['ADMIN', 'GERENTE', 'FINANCEIRO', 'ESTOQUISTA'] },
  categories: { r: ALL, w: ['ADMIN', 'GERENTE', 'ESTOQUISTA'] },
  products: { r: ALL, w: ['ADMIN', 'GERENTE', 'ESTOQUISTA'] },
  stock: { r: ALL, w: ['ADMIN', 'GERENTE', 'ESTOQUISTA'] },
  sales: { r: ['ADMIN', 'GERENTE', 'FINANCEIRO', 'VENDEDOR'], w: ['ADMIN', 'GERENTE', 'VENDEDOR'] },
  quotes: { r: ['ADMIN', 'GERENTE', 'FINANCEIRO', 'VENDEDOR', 'TECNICO'], w: ['ADMIN', 'GERENTE', 'VENDEDOR', 'TECNICO'] },
  conditionals: { r: ['ADMIN', 'GERENTE', 'VENDEDOR'], w: ['ADMIN', 'GERENTE', 'VENDEDOR'] },
  workorders: { r: ALL, w: ['ADMIN', 'GERENTE', 'VENDEDOR', 'TECNICO'] },
  purchases: { r: ['ADMIN', 'GERENTE', 'FINANCEIRO', 'ESTOQUISTA'], w: ['ADMIN', 'GERENTE', 'ESTOQUISTA'] },
  finance: { r: ['ADMIN', 'GERENTE', 'FINANCEIRO'], w: ['ADMIN', 'GERENTE', 'FINANCEIRO'] },
  cash: { r: ['ADMIN', 'GERENTE', 'FINANCEIRO', 'VENDEDOR'], w: ['ADMIN', 'GERENTE', 'FINANCEIRO', 'VENDEDOR'] },
  projects: { r: ['ADMIN', 'GERENTE', 'FINANCEIRO', 'TECNICO'], w: ['ADMIN', 'GERENTE'] },
  employees: { r: ['ADMIN', 'GERENTE', 'FINANCEIRO'], w: AG },
  users: { r: A, w: A },
  settings: { r: ALL, w: A },
  reports: { r: ['ADMIN', 'GERENTE', 'FINANCEIRO'], w: [] },
  agenda: { r: ALL, w: ['ADMIN', 'GERENTE', 'VENDEDOR', 'TECNICO'] },
  audit: { r: AG, w: [] },
};

export const can = (role: Role | undefined, res: Resource, action: 'r' | 'w' = 'r'): boolean =>
  !!role && ACCESS[res][action].includes(role);
