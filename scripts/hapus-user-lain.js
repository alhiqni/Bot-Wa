// Deletes every account except the admins, with all their pockets, transactions, budgets and settings.
// Backs the database up first (data/expenses.backup-sebelum-hapus-user-<time>.db). Stop the bot before running.
// Run: node scripts/hapus-user-lain.js
import path from 'path';
import dayjs from 'dayjs';
import sqlite3 from 'sqlite3';
import { open } from 'sqlite';

const dir = process.env.DATA_DIR || path.join(process.cwd(), 'data');
const db = await open({ filename: path.join(dir, 'expenses.db'), driver: sqlite3.Database });
const backup = path.join(dir, `expenses.backup-sebelum-hapus-user-${dayjs().format('YYYYMMDD-HHmmss')}.db`);
await db.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);
console.log('💾 Backup:', backup);

const gone = await db.all("SELECT id, name, phone FROM users WHERE role != 'admin'");
await db.exec('BEGIN');
try {
  for (const u of gone) {
    for (const table of ['transactions', 'budgets', 'pockets']) await db.run(`DELETE FROM ${table} WHERE user_id = ?`, u.id);
    await db.run("DELETE FROM settings WHERE key LIKE ?", `u${u.id}:%`);
    await db.run('DELETE FROM users WHERE id = ?', u.id);
  }
  await db.exec('COMMIT');
} catch (error) {
  await db.exec('ROLLBACK');
  throw error;
}
console.log(`🗑 Dihapus ${gone.length} akun:`, gone.map(u => `U${String(u.id).padStart(3, '0')} ${u.name || ''} ${u.phone || ''}`).join(', ') || '-');
console.table(await db.all('SELECT id, name, role, status FROM users'));
await db.close();
