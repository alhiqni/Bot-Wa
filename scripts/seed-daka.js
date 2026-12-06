// Builds a fresh test database: one approved user "Daka" (085743824012) with 3 pockets and 7 weeks of spending.
// Run: DATA_DIR=<empty folder> node scripts/seed-daka.js   -> <folder>/expenses.db  (never point it at the real data folder)
import fs from 'fs';
import path from 'path';
import dayjs from 'dayjs';

if (!process.env.DATA_DIR) throw new Error('Set DATA_DIR to an empty folder first');
if (fs.existsSync(path.join(process.env.DATA_DIR, 'expenses.db'))) throw new Error('DATA_DIR already has expenses.db');
const db = await import('../src/database.js');
await db.initDb();

const daka = await db.createUser('6285743824012@s.whatsapp.net', 'Daka', '6285743824012');
await db.setUserName(daka.id, 'Daka');
await db.setUserStatus(daka.id, 'active');

// Same numbers every run
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const pick = (list) => list[Math.floor(rnd() * list.length)];
const between = (min, max, step = 1000) => Math.round((min + rnd() * (max - min)) / step) * step;

await db.asUser(daka.id, async () => {
  const makan = await db.createPocket('uang makan', 300000);
  const cash = await db.createPocket('cash', 1500000);
  const transport = await db.createPocket('transport', 200000);
  await db.setBudget('makanan', 1200000);
  await db.setBudget('transport', 400000);
  await db.setBudget('belanja', 300000);

  const start = dayjs().subtract(48, 'day');
  for (let d = start; !d.isAfter(dayjs(), 'day'); d = d.add(1, 'day')) {
    const date = d.format('YYYY-MM-DD');
    const weekend = d.day() === 0 || d.day() === 6;

    if (d.date() === 25) await db.addIncome('uang bulanan', 2000000, 'gaji', cash.id, date);
    if (d.day() === 1) await db.addTransfer('isi uang makan mingguan', 350000, cash.id, makan.id, date);
    if (d.day() === 1 && d.date() <= 14) await db.addTransfer('isi transport', 150000, cash.id, transport.id, date);

    if (rnd() < 0.6) await db.addExpense(pick(['bubur ayam', 'nasi uduk', 'lontong sayur', 'roti']), between(8000, 15000), 'makanan', makan.id, date);
    await db.addExpense(pick(['makan siang warteg', 'nasi padang', 'bakso', 'mie ayam', 'batagor', 'soto']), between(15000, 30000), 'makanan', makan.id, date);
    if (rnd() < 0.7) await db.addExpense(pick(['makan malam', 'pecel lele', 'nasi goreng', 'sate']), between(15000, 35000), 'makanan', makan.id, date);
    if (rnd() < 0.35) await db.addExpense(pick(['kopi susu', 'es teh', 'boba']), between(5000, 25000), 'makanan', cash.id, date);

    if (!weekend && rnd() < 0.5) await db.addExpense(pick(['ojol ke kampus', 'ojol pulang', 'angkot']), between(8000, 20000), 'transport', transport.id, date);
    if (d.day() === 3) await db.addExpense('bensin', between(20000, 35000), 'transport', transport.id, date);
    if (rnd() < 0.25) await db.addExpense('parkir', 2000, 'transport', cash.id, date);

    if (weekend && rnd() < 0.5) await db.addExpense(pick(['nonton bioskop', 'main game', 'karaoke']), between(30000, 75000), 'hiburan', cash.id, date);
    if (rnd() < 0.12) await db.addExpense(pick(['sabun & sampo', 'belanja bulanan', 'kaos']), between(25000, 120000), 'belanja', cash.id, date);
    if (d.date() === 1) await db.addExpense('kuota internet', 75000, 'tagihan', cash.id, date);
    if (rnd() < 0.05) await db.addExpense('obat flu', 28000, 'kesehatan', cash.id, date);
  }
  await db.setSetting('last_pocket', 'uang makan');

  const pockets = await db.getAllPockets();
  const count = (await db.getTransactionsByRange(start.format('YYYY-MM-DD'), dayjs().format('YYYY-MM-DD'))).length;
  console.log(`✅ Daka (${db.userCode(daka)}): ${count} transaksi sejak ${start.format('D/M/YYYY')}`);
  for (const p of pockets) console.log(`   ${p.name}: Rp ${p.balance.toLocaleString('id-ID')}`);
});
process.exit(0);
