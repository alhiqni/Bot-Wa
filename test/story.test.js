// End-to-end: a long, layered story (income, transfer, expenses on different pockets, one pocket missing)
// goes through handleIncomingMessage with a stubbed Gemini reply and a throwaway database.
// Run: node test/story.test.js   (does not touch data/expenses.db or WhatsApp)
import fs from 'fs';
import os from 'os';
import path from 'path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-story-'));
process.env.BOT_NO_START = '1';
process.env.PORT = '0';
process.env.GEMINI_API_KEY = 'test';

let geminiDown = false;
// What Gemini returns for the story: pockets as the model writes them (case, typo, "" when not said)
const storyReply = { actions: [
  { type: 'income', item: 'gaji freelance', amount: 1500000, source: 'gaji', pocket: 'BRI' },
  { type: 'transfer', from: 'bri', to: 'gopay', amount: 200000 },
  { type: 'expense', item: 'kopi', amount: 25000, category: 'makanan', pocket: 'gopay' },
  { type: 'expense', item: 'batagor', amount: 10000, category: 'makanan', pocket: 'uangmakn' },
  { type: 'expense', item: 'bensin', amount: 30000, category: 'transport', pocket: 'cash' },
  { type: 'expense', item: 'parkir', amount: 5000, category: 'transport', pocket: 'cash' },
  { type: 'expense', item: 'pulsa', amount: 50000, category: 'tagihan', pocket: '' },
  { type: 'drop_table', amount: 1 } // unknown action: must be ignored
], reply: '' };
globalThis.fetch = async () => geminiDown
  ? new Response('quota', { status: 429 })
  : new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(storyReply) }] } }] }));

const db = await import('../src/database.js');
const { handleIncomingMessage } = await import('../src/index.js');
for (const [name, balance] of [['uangmakan', 500000], ['bri', 1000000], ['gopay', 50000], ['cash', 100000]]) await db.createPocket(name, balance);

const replies = [];
const sock = { sendMessage: async (jid, c) => { if (c.text) replies.push(c.text); return { key: { id: String(Math.random()) }, message: {} }; } };
const say = (text) => handleIncomingMessage(sock, { key: { remoteJid: '1@s.whatsapp.net', id: 'm' } }, text);
const balances = async () => Object.fromEntries((await db.getAllPockets()).map(p => [p.name, p.balance]));

let failed = 0;
const check = (name, ok) => { console.log(`${ok ? '✅' : '❌'} ${name}`); if (!ok) failed++; };
const same = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

await say('Hari ini rame banget. Pagi gaji freelance masuk 1,5jt ke BRI, terus aku pindahin 200rb dari bri ke gopay. Ngopi 25rb pake gopay, siangnya batagor 10rb dari uangmakn. Sorenya bensin 30rb sama parkir 5rb, sisanya pakai cash. Oh iya tadi beli pulsa 50rb.');
check('cerita: 6 transaksi tersimpan dengan pocket masing-masing',
  same(await balances(), { bri: 2300000, gopay: 225000, uangmakan: 490000, cash: 65000 }));
check('cerita: bot tanya pocket hanya untuk pulsa', /pulsa/.test(replies.at(-1)) && /pocket apa/.test(replies.at(-1)));

await say('bri');
check('jawaban pocket: pulsa dari BRI', (await balances()).bri === 2250000);

await say('undo');
check('undo membatalkan pulsa', (await balances()).bri === 2300000);

geminiDown = true;
await say('makan 20k, kopi 10k cash');
check('Gemini limit: regex cadangan tetap mencatat', (await balances()).cash === 35000);

// Multi-word pocket names (Gemini still down, so this is the regex path)
replies.length = 0;
await say('setup pocket dana senang senang 300rb');
await say('ya');
check('buat pocket beberapa kata', (await db.getPocketByName('dana senang senang'))?.balance === 300000);
await say('nonton 50rb dari danasenang senang');
check('pakai pocket beberapa kata, spasi beda', (await db.getPocketByName('dana senang senang'))?.balance === 250000);
await say('ganti nama pocket uangmakan jadi uang makan harian');
check('ganti nama pocket', (await db.getPocketByName('uang makan harian'))?.balance === 490000 && !(await db.getPocketByName('uangmakan')));
await say('bakso 15k dari uang makan harian');
check('pakai pocket yang baru diganti nama', (await db.getPocketByName('uangmakanharian'))?.balance === 475000);

console.log(failed ? `⚠️ ${failed} gagal` : '🎉 Semua lulus');
process.exit(failed ? 1 : 0);
