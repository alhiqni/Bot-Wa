// Accounts per WhatsApp number, end to end through safeHandle (the same path real messages take):
// migration of an old single-user database, linking the owner, sign-up + approval, separate data, blocking.
// Run: node test/accounts.test.js   (temp database, no WhatsApp, no Gemini)
import fs from 'fs';
import os from 'os';
import path from 'path';
import sqlite3 from 'sqlite3';
import { open } from 'sqlite';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-accounts-'));
process.env.DATA_DIR = dir;
process.env.BOT_NO_START = '1';
process.env.PORT = '0'; // any free port
delete process.env.GEMINI_API_KEY;

// An old database, as it was before accounts existed
const old = await open({ filename: path.join(dir, 'expenses.db'), driver: sqlite3.Database });
await old.exec(`
  CREATE TABLE pockets (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL, balance REAL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE transactions (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, note TEXT NOT NULL, amount REAL NOT NULL, category TEXT, sumber TEXT,
    pocket_id INTEGER NOT NULL, pocket_to_id INTEGER, reference_id INTEGER, created_at TEXT NOT NULL, created_date TEXT NOT NULL,
    FOREIGN KEY (pocket_id) REFERENCES pockets(id), FOREIGN KEY (pocket_to_id) REFERENCES pockets(id));
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
  CREATE TABLE budgets (category TEXT PRIMARY KEY, amount REAL NOT NULL);
  CREATE TABLE chats (jid TEXT PRIMARY KEY, last_seen TEXT NOT NULL);
  INSERT INTO pockets (name, balance, created_at, updated_at) VALUES ('uangmakan', 450000, '2026-12-05', '2026-12-05');
  INSERT INTO transactions (type, note, amount, category, pocket_id, created_at, created_date) VALUES ('expense', 'batagor', -50000, 'makanan', 1, '2026-12-05 10:00:00', '2026-12-05');
  INSERT INTO settings (key, value) VALUES ('last_pocket', 'uangmakan');
  INSERT INTO budgets (category, amount) VALUES ('makanan', 1000000);
`);
await old.close();

const { status } = await import('../src/status.js');
const db = await import('../src/database.js');
const { safeHandle, handleIncomingMessage } = await import('../src/index.js');

const sent = [];
const sock = {
  readMessages: async () => {},
  sendPresenceUpdate: async () => {},
  onWhatsApp: async (p) => [{ exists: true, jid: `${p}@s.whatsapp.net` }],
  sendMessage: async (jid, c) => { if (c.text) sent.push([jid, c.text]); return { key: { id: String(Math.random()) }, message: {} }; }
};
const ALANA = '111@lid', DAKA = '222@lid', ASING = '333@lid';
const say = (jid, text, pushName) => safeHandle(sock, { key: { remoteJid: jid, id: String(Math.random()) }, pushName, message: { conversation: text } },
  () => handleIncomingMessage(sock, { key: { remoteJid: jid, id: 'm' } }, text));
// The admin typing from the bot's own phone: a fromMe message in that chat, handled by the live listener
const { handleAdminGreeting } = await import('../src/index.js');
const greet = (jid, text) => handleAdminGreeting(sock, { key: { remoteJid: jid, fromMe: true, id: String(Math.random()) }, message: { conversation: text } });
const to = (jid) => sent.filter(([j]) => j === jid).map(([, t]) => t);
const lastTo = (jid) => to(jid).at(-1) || '';

let failed = 0;
const check = (name, ok) => { console.log(`${ok ? '✅' : '❌'} ${name}`); if (!ok) failed++; };
const userOf = async (jid) => db.getUserByJid(jid);
const pocketsOf = async (jid) => db.asUser((await userOf(jid)).id, async () => Object.fromEntries((await db.getAllPockets()).map(p => [p.name, p.balance])));

// Migration
check('migrasi: backup dibuat', fs.readdirSync(dir).some(f => f.startsWith('expenses.backup-sebelum-akun-')));
check('migrasi: data lama milik U001 (pemilik, belum terhubung)', (await db.ownerNeedsLink()) && await db.asUser(1, async () => (await db.getPocketByName('uangmakan'))?.balance === 450000));
check('migrasi: budget & pocket terakhir ikut pindah', await db.asUser(1, async () => (await db.getBudgets()).length === 1 && await db.getSetting('last_pocket') === 'uangmakan'));

// Strangers get nothing at all: no reply, no blue ticks, no account
let reads = 0;
sock.readMessages = async () => { reads++; };
await say(ALANA, 'halo', 'Alana C');
check('nomor asing chat biasa: tidak dibalas, tidak dibaca, tidak dicatat', to(ALANA).length === 0 && reads === 0 && !(await userOf(ALANA)));
await say(ALANA, 'menyala babiku');
check('kata kunci tanpa simbol: tetap diam', !(await userOf(ALANA)));
await say(ALANA, '  #MENYALA   Babiku$ ', 'Alana C');
check('kata kunci #menyala babiku$ (huruf bebas): dicatat menunggu, tetap diam', (await userOf(ALANA))?.status === 'pending' && to(ALANA).length === 0 && reads === 0);

// The owner links the number from the status page
await status.onUserAction((await userOf(ALANA)).id, 'owner');
const alana = await userOf(ALANA);
check('"Ini nomorku": nomor jadi akun pemilik U001 berisi data lama', alana.id === 1 && alana.role === 'admin' && (await pocketsOf(ALANA)).uangmakan === 450000);
await say(ALANA, 'kopi 10k dari uangmakan');
check('pemilik bisa nyatat ke pocket lamanya', (await pocketsOf(ALANA)).uangmakan === 440000 && reads > 0);

// A second number: keyword -> approved on WhatsApp by the admin -> silent until the admin's $$$ greeting -> nickname
await say(DAKA, '#menyala babiku$', 'DAKA');
check('nomor baru tidak dikirim ke WA pemilik (cukup di halaman status)', !to(ALANA).some(t => /DAKA|menyala/i.test(t)));
await say(ALANA, `setujui ${db.userCode(await userOf(DAKA))}`);
check('disetujui: admin diingatkan kirim sapaan $$$, Daka belum dikabari', /\$\$\$/.test(lastTo(ALANA)) && to(DAKA).length === 0 && (await userOf(DAKA)).status === 'approved');
await say(DAKA, 'saldo');
check('disetujui tapi belum disapa: tetap diam', to(DAKA).length === 0);
await greet(DAKA, 'halo biasa tanpa simbol');
check('pesan admin tanpa $$$: belum aktif', (await userOf(DAKA)).status === 'approved');
await greet(DAKA, '$$$Hiii, selamat bot sudah aktif di kamu yaa! Kenalin dong siapa kamu, biar bot bisa manggil kamu 😊');
check('sapaan $$$ dari HP bot: akun aktif', (await userOf(DAKA)).status === 'active');
await say(DAKA, 'Daka');
check('balasan berikutnya jadi nama panggilan', (await userOf(DAKA)).name === 'Daka' && /Salam kenal, \*Daka\*/.test(lastTo(DAKA)));

// Separate data
await say(DAKA, 'saldo');
check('Daka tidak melihat pocket Alana', !/UANGMAKAN/i.test(lastTo(DAKA)));
await say(DAKA, 'setup pocket uangmakan 100rb');
await say(DAKA, 'ya');
await say(DAKA, 'bakso 20k dari uangmakan');
check('nama pocket sama, saldo terpisah', (await pocketsOf(DAKA)).uangmakan === 80000 && (await pocketsOf(ALANA)).uangmakan === 440000);
await say(DAKA, 'undo');
check('undo Daka hanya data Daka', (await pocketsOf(DAKA)).uangmakan === 100000 && (await pocketsOf(ALANA)).uangmakan === 440000);
const alanaTx = await db.asUser(1, async () => (await db.getRecentTransactions(1))[0].id);
await say(DAKA, `hapus ${alanaTx}`);
check('Daka tidak bisa hapus transaksi Alana lewat nomor ID', await db.asUser(1, async () => Boolean(await db.getTransactionById(alanaTx))));

// Recaps go to the right person with the right data
sent.length = 0;
await say(DAKA, 'kirim rekap ke Alana');
check('member tidak bisa kirim rekap orang lain', to(ALANA).length === 0 && /rekapmu sendiri/.test(lastTo(DAKA)));
sent.length = 0;
await say(ALANA, 'kirim rekap mingguan ke Daka');
check('admin kirim rekap Daka ke Daka: isi data Daka, bukan Alana', to(DAKA).length === 1 && !/kopi|batagor/.test(to(DAKA)[0]));
sent.length = 0;
await say(ALANA, 'kirim rekapku ke Daka');
check('kirim rekapku: data Alana ke Daka', /Rekap dari \*Pemilik\*/.test(to(DAKA)[0] || ''));

// Block
await say(ALANA, `blokir ${db.userCode(await userOf(DAKA))}`);
sent.length = 0;
await say(DAKA, 'saldo');
check('diblokir: tidak dibalas sama sekali', to(DAKA).length === 0);

// A stranger approved from the status page
await say(ASING, '#menyala babiku$', 'Asing');
await status.onUserAction((await userOf(ASING)).id, 'approve');
check('setujui dari halaman status: menunggu sapaan, tanpa pesan', (await userOf(ASING)).status === 'approved' && to(ASING).length === 0);
check('admin tidak bisa diblokir', (await status.onUserAction(1, 'block')).ok === false && (await userOf(ALANA)).status === 'active');
await say(ALANA, `blokir ${db.userCode(await userOf(ASING))}`);
await greet(ASING, '$$$halo');
await say(ASING, '#menyala babiku$');
check('diblokir: sapaan $$$ & kata kunci tidak mengaktifkan lagi', (await userOf(ASING)).status === 'blocked' && to(ASING).length === 0);

console.log(failed ? `⚠️ ${failed} gagal` : '🎉 Semua lulus');
process.exit(failed ? 1 : 0);
