// Recap fixes: no double minus, month totals per pocket, last month's rekap shows that month's closing balance,
// the 👑 button on a fresh database, and a hidden-id (@lid) chat matched to its phone number.
// Run: node test/recap.test.js   (temp database, no Gemini, no WhatsApp)
import fs from 'fs';
import os from 'os';
import path from 'path';
import dayjs from 'dayjs';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-recap-'));
process.env.BOT_NO_START = '1';
process.env.PORT = '0';
delete process.env.GEMINI_API_KEY;

const db = await import('../src/database.js');
const { safeHandle, handleIncomingMessage } = await import('../src/index.js');

let failed = 0;
const check = (name, ok) => { console.log(`${ok ? '✅' : '❌'} ${name}`); if (!ok) failed++; };
const sent = [];
const sock = {
  readMessages: async () => {},
  sendPresenceUpdate: async () => {},
  signalRepository: { lidMapping: { getPNForLID: async (lid) => (lid === '999@lid' ? '6285700000000:5@s.whatsapp.net' : null) } },
  sendMessage: async (jid, c) => { sent.push(c.text || c.caption || ''); return { key: { id: 'x' }, message: {} }; }
};
const ask = async (uid, text) => { sent.length = 0; await db.asUser(uid, () => handleIncomingMessage(sock, { key: { remoteJid: 'a@s.whatsapp.net', id: 'm' } }, text)); return sent.join('\n'); };

check('database baru tanpa admin: tombol 👑 muncul', await db.ownerNeedsLink());

// Seeded-style user: known by phone only, active
const daka = await db.createUser('6285700000000@s.whatsapp.net', 'Daka', '6285700000000');
await db.setUserStatus(daka.id, 'active');
const lastMonth = dayjs().subtract(1, 'month').endOf('month').format('YYYY-MM-DD');
await db.asUser(daka.id, async () => {
  const p = await db.createPocket('uang makan', 100000);
  await db.addExpense('nasi padang', 20000, 'makanan', p.id ?? (await db.getPocketByName('uang makan')).id, lastMonth); // 80rb at month end
  const id = (await db.getPocketByName('uang makan')).id;
  await db.addExpense('mie ayam', 17000, 'makanan', id);
  await db.addIncome('isi', 50000, 'lain', id);
});

const saldo = await ask(daka.id, 'saldo uang makan');
check('saldo 1 pocket: tanpa minus dobel', !/- -/.test(saldo) && /mie ayam: -Rp\s?17\.000/.test(saldo));
check('saldo 1 pocket: total masuk & keluar bulan ini', /Masuk: Rp\s?50\.000/.test(saldo) && /Keluar: Rp\s?17\.000/.test(saldo));

const m = dayjs().subtract(1, 'month');
const rekap = await ask(daka.id, `rekap ${m.month() + 1} ${m.year()}`);
check('rekap bulan lalu: saldo akhir bulan itu (80rb), bukan saldo sekarang (113rb)', /SALDO AKHIR/.test(rekap) && /UANG MAKAN: Rp\s?80\.000/.test(rekap));
const now = await ask(daka.id, 'rekap');
check('rekap bulan ini: saldo sekarang', /SALDO POCKET/.test(now) && /UANG MAKAN: Rp\s?113\.000/.test(now));

// Daka chats from a hidden id without remoteJidAlt: Baileys' lid->phone table links it to the same account
await safeHandle(sock, { key: { remoteJid: '999@lid', id: 'z' }, pushName: 'Daka', message: { conversation: 'saldo' } }, async () => {});
check('chat @lid tanpa nomor: tetap dikenali sebagai Daka', (await db.getUserByJid('999@lid'))?.id === daka.id && (await db.getUsers()).length === 1);

console.log(failed ? `⚠️ ${failed} gagal` : '🎉 Semua lulus');
process.exit(failed ? 1 : 0);
