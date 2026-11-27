import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

dotenv.config();

/**
 * Backup consistente do SQLite (VACUUM INTO) — seguro com o sistema rodando.
 * Uso: npm run backup [pasta-destino]   (padrão: database/backups)
 * Restaurar: pare o sistema, copie o arquivo .db do backup para database/servmax.db e suba de novo.
 */
const src = process.env.DATABASE_PATH || 'database/servmax.db';
const dir = path.resolve(process.argv[2] || path.join(path.dirname(src), 'backups'));
if (!fs.existsSync(src)) {
  console.error(`Banco não encontrado: ${src}`);
  process.exit(1);
}
fs.mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const out = path.join(dir, `servmax-${stamp}.db`);
const db = new DatabaseSync(src);
db.exec(`VACUUM INTO '${out.replace(/'/g, "''")}'`);
db.close();
// mantém os 30 backups mais recentes
const files = fs.readdirSync(dir).filter((f) => /^servmax-.*\.db$/.test(f)).sort();
for (const f of files.slice(0, Math.max(0, files.length - 30))) fs.rmSync(path.join(dir, f));
console.log(`Backup criado: ${out}`);
