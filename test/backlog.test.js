// Messages sent while the bot was off (delivered on reconnect as 'append'): recorded on the day they were sent,
// no reply per message, one summary per chat; strangers stay ignored; the same message id is handled once.
// Run: node test/backlog.test.js   (temp database, no Gemini, no WhatsApp)
import fs from 'fs';
import os from 'os';
import path from 'path';
import dayjs from 'dayjs';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-backlog-'));
process.env.BOT_NO_START = '1';
process.env.PORT = '0';
delete process.env.GEMINI_API_KEY;

const db = await import('../src/database.js');
const { queueBacklog, backlog, backlogSummary } = await import('../src/index.js');

let failed = 0;
const check = (name, ok) => { console.log(`${ok ? '✅' : '❌'} ${name}`); if (!ok) failed++; };
const sent = [];
let reads = 0;
const sock = {
  readMessages: async () => { reads++; },
  sendPresenceUpdate: async () => {},
  sendMessage: async (jid, c) => { sent.push([jid, c]); return { key: { id: 'x' }, message: {} }; }
};
const DAKA = '6285700000000@s.whatsapp.net', ASING = '777@lid', BARU = '888@lid';
const waiting = (jid, text, sentAt) => queueBacklog(sock, {
  key: { remoteJid: jid, id: String(Math.random()) }, pushName: 'x', messageTimestamp: Math.floor(sentAt.valueOf() / 1000), message: { conversation: text }
});

const daka = await db.createUser(DAKA, 'Daka', '6285700000000');
await db.setUserName(daka.id, 'Daka');
await db.setUserStatus(daka.id, 'active');
await db.asUser(daka.id, () => db.createPocket('cash', 100000));

const yesterday = dayjs().subtract(1, 'day').hour(12);
const fourDaysAgo = dayjs().subtract(4, 'day').hour(9);
await waiting(DAKA, 'bensin 15rb cash', fourDaysAgo);
await waiting(DAKA, 'makan siang 20rb cash', yesterday);
await waiting(ASING, 'halo bang', yesterday);
await waiting(BARU, '#menyala babiku$', yesterday);

const txs = await db.asUser(daka.id, () => db.getRecentTransactions(10));
const dateOf = (note) => txs.find(t => t.note.includes(note))?.created_date;
check('tercatat di tanggal pesannya dikirim, bukan hari ini', dateOf('bensin') === fourDaysAgo.format('YYYY-MM-DD') && dateOf('makan') === yesterday.format('YYYY-MM-DD'));
check('saldo terpotong', (await db.asUser(daka.id, () => db.getPocketByName('cash'))).balance === 65000);
check('tidak ada balasan per pesan, tidak ada centang biru', sent.length === 0 && reads === 0);
check('nomor asing tanpa kata kunci: diabaikan', !(await db.getUserByJid(ASING)));
check('kata kunci saat bot off: tercatat menunggu persetujuan', (await db.getUserByJid(BARU))?.status === 'pending');

const items = backlog.get(DAKA)?.items || [];
const summary = backlogSummary(items);
check('satu ringkasan untuk Daka berisi 2 pesan', items.length === 2 && /2 pesanmu/.test(summary));
check('pesan lebih dari 3 hari ditandai', (summary.match(/lebih dari 3 hari/g) || []).length === 1);
check('ringkasan menyebut isi pesan dan cara undo', /bensin 15rb cash/.test(summary) && /undo/.test(summary));
check('nomor asing tidak dapat ringkasan', !backlog.has(ASING) && !backlog.has(BARU));

check('pesan yang sama tidak diproses dua kali', (await db.firstSeen('ABC')) === true && (await db.firstSeen('ABC')) === false);

console.log(failed ? `⚠️ ${failed} gagal` : '🎉 Semua lulus');
process.exit(failed ? 1 : 0);
