// Dated stories: Gemini gives a date per transaction; the bot saves each on its day, groups the reply by day,
// and asks about dates that can't be right (future / over a year ago) instead of saving them.
// Run: node test/dates.test.js   (temp database, stubbed Gemini, no WhatsApp)
import fs from 'fs';
import os from 'os';
import path from 'path';
import dayjs from 'dayjs';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-dates-'));
process.env.BOT_NO_START = '1';
process.env.PORT = '0'; // any free port
process.env.GEMINI_API_KEY = 'test';

const today = dayjs();
const d = (n) => today.subtract(n, 'day').format('YYYY-MM-DD');
const reply = { actions: [
  { type: 'income', item: 'gaji', amount: 3000000, source: 'gaji', pocket: 'bri', date: d(3) },
  { type: 'expense', item: 'sate', amount: 30000, category: 'makanan', pocket: 'cash', date: d(3) },
  { type: 'expense', item: 'bensin', amount: 20000, category: 'transport', pocket: 'cash', date: d(1) },
  { type: 'transfer', from: 'bri', to: 'cash', amount: 100000, date: d(1) },
  { type: 'expense', item: 'kopi', amount: 15000, category: 'makanan', pocket: 'cash', date: today.format('YYYY-MM-DD') },
  { type: 'expense', item: 'tiket konser', amount: 500000, category: 'hiburan', pocket: 'cash', date: today.add(5, 'day').format('YYYY-MM-DD') },
  { type: 'expense', item: 'buku', amount: 80000, category: 'pendidikan', pocket: 'cash', date: '2026-02-30' }
], reply: '' };
globalThis.fetch = async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(reply) }] } }] }));

const db = await import('../src/database.js');
const { checkDate } = await import('../src/gemini.js');
const { handleIncomingMessage } = await import('../src/index.js');
const owner = await db.linkOwner((await db.createUser('1@s.whatsapp.net', 'Alana')).id);
await db.asUser(owner.id, async () => { await db.createPocket('bri', 1000000); await db.createPocket('cash', 200000); });

const replies = [];
const sock = { sendMessage: async (jid, c) => { if (c.text) replies.push(c.text); return { key: { id: String(Math.random()) }, message: {} }; } };
const say = (text) => db.asUser(owner.id, () => handleIncomingMessage(sock, { key: { remoteJid: '1@s.whatsapp.net', id: 'm' } }, text));

let failed = 0;
const check = (name, ok) => { console.log(`${ok ? '✅' : '❌'} ${name}`); if (!ok) failed++; };

check('checkDate: hari ini / kemarin / masa depan / >1 tahun / tanggal palsu',
  JSON.stringify([checkDate(d(0)), checkDate(d(1)), checkDate(today.add(1, 'day').format('YYYY-MM-DD')), checkDate(today.subtract(400, 'day').format('YYYY-MM-DD')), checkDate('2026-02-30')]) ===
  JSON.stringify([{}, { date: d(1) }, { badDate: today.add(1, 'day').format('YYYY-MM-DD') }, { badDate: today.subtract(400, 'day').format('YYYY-MM-DD') }, { badDate: '2026-02-30' }]));

await say('cerita panjang minggu ini...');
const rows = await db.asUser(owner.id, () => db.getTransactionsByRange(d(30), d(0)));
const dateOf = (note) => rows.find(r => r.note.includes(note))?.created_date;
check('tiap transaksi disimpan di tanggalnya', dateOf('gaji') === d(3) && dateOf('sate') === d(3) && dateOf('bensin') === d(1) && dateOf('kopi') === d(0));
check('transfer ikut tanggalnya (dua baris)', rows.filter(r => r.type === 'transfer' && r.created_date === d(1)).length === 2);
check('tanggal aneh tidak disimpan', !dateOf('tiket konser') && !dateOf('buku'));
check('tanggal aneh ditanyakan', replies.some(t => /Tanggal yang ini kayaknya salah/.test(t) && /tiket konser/.test(t) && /buku/.test(t)));
const summary = replies.find(t => /transaksi/.test(t) && /📅/.test(t)) || '';
check('balasan dikelompokkan per hari, urut dari yang lama', summary.indexOf(dayjs(d(3)).format('D/M')) < summary.indexOf('Kemarin') && summary.indexOf('Kemarin') < summary.indexOf('Hari ini'));
check('saldo tetap benar', await db.asUser(owner.id, async () => (await db.getPocketByName('cash')).balance === 200000 - 30000 - 20000 + 100000 - 15000));

await say('undo');
check('undo membatalkan semua transaksi cerita itu', (await db.asUser(owner.id, () => db.getTransactionsByRange(d(30), d(0)))).length === 0);

console.log(summary);
console.log(failed ? `⚠️ ${failed} gagal` : '🎉 Semua lulus');
process.exit(failed ? 1 : 0);
