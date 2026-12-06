// Fixes from the 2026-12-06 audit: message order in bursts, short messages that only look like commands,
// no reports to strangers, Gemini's "no transaction" is trusted, amounts like "ya 500.000" / "1jt 200rb".
// Run: node test/audit.test.js   (temp database, fake WhatsApp, fake Gemini)
import fs from 'fs'; import os from 'os'; import path from 'path';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-audit-'));
process.env.BOT_NO_START = '1'; process.env.PORT = '0'; process.env.GEMINI_API_KEY = 'test';
let geminiReply = { actions: [], reply: '' }, geminiCalls = 0;
globalThis.fetch = async () => { geminiCalls++; return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(geminiReply) }] } }] })); };
const db = await import('../src/database.js');
const { safeHandle, handleIncomingMessage } = await import('../src/index.js');
const { parseAmount } = await import('../src/parser.js');

const sent = [];
const sock = { readMessages: async () => {}, sendPresenceUpdate: async () => {},
  sendMessage: async (jid, c) => { if (c.text) sent.push([jid, c.text]); return { key: { id: String(Math.random()) }, message: {} }; } };
const ME = '1@s.whatsapp.net';
const owner = await db.linkOwner((await db.createUser(ME, 'Alana', '6281')).id);
await db.setUserName(owner.id, 'Alana');
await db.asUser(owner.id, async () => { await db.createPocket('cash', 500000); });
const say = (text) => { const m = { key: { remoteJid: ME, id: String(Math.random()) }, message: { conversation: text } }; return safeHandle(sock, m, () => handleIncomingMessage(sock, m, text)); };
const gem = (actions, reply = '') => { geminiReply = { actions, reply }; };
const last = () => sent.filter(([j]) => j === ME).at(-1)?.[1] || '';
const cash = () => db.asUser(owner.id, async () => (await db.getPocketByName('cash'))?.balance);
const pocket = (n) => db.asUser(owner.id, () => db.getPocketByName(n));

let failed = 0;
const check = (name, ok) => { console.log(`${ok ? '✅' : '❌'} ${name}`); if (!ok) failed++; };

for (const [text, want] of [['1jt 200rb', 1200000], ['2 juta 500 ribu', 2500000], ['25,000', 25000], ['beli 2 kopi 30000', 30000], ['1,5jt', 1500000], ['50.000', 50000], ['10 rebu', 10000]]) {
  check(`nominal "${text}" = ${want}`, parseAmount(text) === want);
}

// Burst: asked for a pocket, the answer comes right behind, all at once
await db.asUser(owner.id, () => db.setSetting('last_pocket', ''));
gem([{ type: 'expense', item: 'bakso', amount: 15000, category: 'makanan', pocket: '' }]);
await Promise.all([say('bakso 15rb'), say('cash')]);
check('pesan beruntun diproses berurutan: bakso tercatat dari cash', await cash() === 485000);

const c0 = geminiCalls;
gem([{ type: 'expense', item: 'makan', amount: 20000, category: 'makanan', pocket: 'cash' }]);
await say('hari ini makan 20rb');
check('"hari ini makan 20rb" dibaca Gemini dan tercatat', geminiCalls > c0 && await cash() === 465000);

gem([], '');
await say('harga cabe sekarang 80rb sekilo gila');
check('Gemini bilang bukan transaksi: tidak dicatat', await cash() === 465000);

await say('kirim rekapku ke 0812 9999 0000');
check('rekap tidak dikirim ke nomor asing', sent.every(([j]) => j === ME));

gem([{ type: 'expense', item: 'pulsa', amount: 50000, category: 'tagihan', pocket: 'dana' }]);
await say('pulsa 50rb dana');
await say('ya 500.000');
check('"ya 500.000" bikin pocket DANA 500rb (lalu pulsa 50rb)', (await pocket('dana'))?.balance === 450000);

gem([{ type: 'expense', item: 'parkir', amount: 5000, category: 'transport', pocket: '' }]);
await say('parkir 5rb');
gem([{ type: 'expense', item: 'bensin', amount: 20000, category: 'transport', pocket: 'cash' }]);
await say('bensin 20rb cash');
check('saat ditanya pocket, transaksi baru tidak jadi nama pocket', !(await pocket('bensin 20rb cash')) && await cash() === 445000);

gem([{ type: 'expense', item: 'kopi', amount: '25.000', category: 'makanan', pocket: 'cash' }]);
await say('kopi 25.000 cash');
check('nominal teks dari Gemini "25.000" = 25rb', await cash() === 420000);

console.log(failed ? `⚠️ ${failed} gagal` : '🎉 Semua lulus');
process.exit(failed ? 1 : 0);
