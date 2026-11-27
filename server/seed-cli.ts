import dotenv from 'dotenv';
import { get, openDb } from './db';
import { seedDemo } from './seed';

dotenv.config();
openDb();
const u = get<{ id: string; name: string; email: string; employee_id: string | null }>("SELECT id, name, email, employee_id FROM users WHERE role = 'ADMIN' AND active = 1 LIMIT 1");
if (!u) {
  console.error('Crie o administrador primeiro (tela de configuração inicial) e rode de novo.');
  process.exit(1);
}
seedDemo({ id: u.id, name: u.name, email: u.email, role: 'ADMIN', employeeId: u.employee_id });
console.log('Dados de demonstração criados.');
