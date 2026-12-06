import dayjs from 'dayjs';
import { matchPocket, parseAmount } from './parser.js';
import { messageDay } from './database.js';

// Google Gemini helper (free tier API key from https://aistudio.google.com/apikey).
// Everything here is optional: without GEMINI_API_KEY the bot runs on its own regex parser.

const MODEL = () => process.env.GEMINI_MODEL || 'gemini-flash-latest';

export const geminiEnabled = () => Boolean(process.env.GEMINI_API_KEY);

const BOT_FORMAT = `Format perintah bot (bahasa Indonesia, angka tanpa titik):
- pengeluaran: "<catatan> <jumlah> dari <pocket>"  contoh: "kopi susu 25000 dari gopay"
- pemasukan: "terima <jumlah> ke <pocket> dari <sumber>"  contoh: "terima 5000000 ke bri dari gaji"
- transfer: "transfer <pocket asal> ke <pocket tujuan> <jumlah>"
- perintah: "saldo", "rekap", "rekap nov 2026", "hari", "budget", "undo", "help"
Beberapa transaksi dipisah titik koma. Jika pocket tidak disebut, jangan tulis "dari <pocket>".
Gunakan nama pocket yang ada bila cocok.`;

// Returns the parsed JSON object, or null on any failure (caller falls back to the old behaviour)
const ask = async (parts) => {
  if (!geminiEnabled()) return null;
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL()}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0 }
      }),
      signal: AbortSignal.timeout(30000)
    });
    if (!res.ok) {
      console.error('Gemini error:', res.status, (await res.text()).slice(0, 300));
      return null;
    }
    const data = await res.json();
    const text = data.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
    return JSON.parse(text);
  } catch (error) {
    console.error('Gemini error:', error.message);
    return null;
  }
};

const media = (buffer, mimeType) => ({ inline_data: { mime_type: mimeType, data: buffer.toString('base64') } });

const CATEGORIES = ['makanan', 'transport', 'belanja', 'tagihan', 'kesehatan', 'hiburan', 'pendidikan', 'lain'];
const SOURCES = ['gaji', 'bonus', 'jualan', 'hadiah', 'investasi', 'pengembalian', 'lain'];
const COMMANDS = ['cek_saldo', 'rekap', 'today', 'undo', 'help', 'budget'];

// Any chat message -> { actions, reply } where actions use the parser's shapes, or null if Gemini is off/failed.
// Gemini only reads; the bot validates every field here before anything touches the database.
const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

// "2026-12-03" -> { date } when it is a real day from a year ago up to today; { badDate } otherwise; {} for today/none
export const checkDate = (value, today = dayjs()) => {
  const raw = String(value || '').trim();
  if (!raw) return {};
  const d = dayjs(raw);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || !d.isValid() || d.format('YYYY-MM-DD') !== raw) return { badDate: raw };
  if (raw === today.format('YYYY-MM-DD')) return {};
  return d.isAfter(today, 'day') || d.isBefore(today.subtract(1, 'year'), 'day') ? { badDate: raw } : { date: raw };
};

export const understandText = async (text, pocketNames, lastPocket) => {
  const today = messageDay(); // the day the message was sent (differs for messages that waited while the bot was off)
  const out = await ask([{ text: `Kamu otak dari bot pencatat keuangan pribadi di WhatsApp. Pengguna menulis bebas dalam bahasa Indonesia santai, boleh typo, singkatan (10k, 10rb, goceng, ceban, 1,5jt), banyak item per baris atau dipisah koma.
Pocket (dompet/rekening) yang ada: ${pocketNames.join(', ') || '(belum ada)'}.${lastPocket ? ` Pocket terakhir dipakai: ${lastPocket}.` : ''}
Kategori pengeluaran: ${CATEGORIES.join(', ')}. Sumber pemasukan: ${SOURCES.join(', ')}.
Hari ini: ${HARI[today.day()]}, ${today.format('YYYY-MM-DD')} (WIB).

Ubah pesan jadi JSON:
{"actions": [ ... ], "reply": "..."}
Jenis action:
- {"type":"expense","item":"batagor","amount":10000,"category":"makanan","pocket":"uangmakan","date":"2026-12-03"}
- {"type":"income","item":"gaji desember","amount":5000000,"source":"gaji","pocket":"bri","date":"2026-12-01"}
- {"type":"transfer","from":"bri","to":"gopay","amount":100000,"date":"2026-12-01"}
- {"type":"setup_pocket","name":"dana darurat","balance":1000000}  (buat pocket baru)
- {"type":"rename_pocket","from":"uang makan","to":"jajan harian"}  (ganti nama pocket)
- {"type":"command","command":"cek_saldo|rekap|today|undo|help|budget","args":"","pocket":""}
  (cek_saldo = tanya saldo, pocket diisi kalau tanya satu pocket; rekap = laporan bulanan, args mis. "nov 2026"; today = pengeluaran hari ini; undo = batalkan catatan terakhir; budget = lihat/atur anggaran, args mis. "makanan 1jt")
Aturan:
- Pesan bisa berupa cerita panjang tentang harinya. Ambil SEMUA transaksi yang benar-benar terjadi (uang keluar, uang masuk, pindah saldo), abaikan bagian cerita lain, rencana, harga yang cuma disebut, atau uang milik orang lain.
- Satu action per item. amount angka rupiah bulat tanpa titik.
- "date" (YYYY-MM-DD) = tanggal transaksi itu terjadi, dihitung dari hari ini: "kemarin", "senin lalu", "tgl 3", "3/12", "1 Desember". Tanggal yang disebut berlaku untuk transaksi sesudahnya sampai ada tanggal lain. Jika tidak ada tanggal sama sekali, pakai hari ini. Tulis apa adanya walau tanggalnya aneh (di masa depan), jangan ditebak.
- item cukup nama barangnya (buang "aku habis", "lalu", "tadi").
- Setiap transaksi bisa pakai pocket berbeda. Tentukan pocket per item dari konteks ceritanya: "sisanya pakai cash" / "yang lain dari cash" berarti item yang belum punya pocket pakai cash; "dari gopay" setelah sebuah item berlaku untuk item itu.
- Jika pocket disebut sekali untuk semua ("semua dari uangmakan"), isi pocket itu di setiap item.
- Nama pocket bisa lebih dari satu kata ("uang makan", "dana senang senang"); spasi dan huruf besar tidak penting ("uangmakan" = "uang makan").
- Nama pocket persis seperti di daftar; perbaiki salah ketik/huruf besar. Jika pocket yang disebut jelas tidak ada di daftar, tulis apa adanya. Jika tidak disebut, isi "".
- "reply": hanya diisi jika actions kosong: balasan singkat, santai, ramah (pakai "aku"/"kamu") untuk obrolan biasa, atau pertanyaan balik singkat jika maksudnya kurang jelas (mis. nominalnya belum ada). Selain itu "".

Pesan: ${text}` }]);
  if (!out || !Array.isArray(out.actions)) return null;

  const pocketOf = (name) => {
    const p = String(name || '').toLowerCase().trim();
    return p ? matchPocket(p, pocketNames) || p.replace(/\s+/g, ' ') : null;
  };
  // Gemini sometimes writes "25.000" or "25rb" as text; anything over 100 miliar is a misread
  const money = (n) => {
    const v = Math.round(typeof n === 'string' ? parseAmount(n) ?? NaN : Number(n));
    return v > 0 && v <= 1e11 ? v : NaN;
  };
  const actions = [];
  for (const a of out.actions) {
    const amount = money(a?.amount);
    if (a?.type === 'expense' && amount > 0) {
      actions.push({ type: 'expense', note: String(a.item || 'pengeluaran').slice(0, 100), amount,
        category: CATEGORIES.includes(a.category) ? a.category : 'lain', pocket: pocketOf(a.pocket), ...checkDate(a.date, today) });
    } else if (a?.type === 'income' && amount > 0) {
      actions.push({ type: 'income', note: String(a.item || 'Pemasukan').slice(0, 100), amount,
        sumber: SOURCES.includes(a.source) ? a.source : 'lain', pocket: pocketOf(a.pocket), ...checkDate(a.date, today) });
    } else if (a?.type === 'transfer' && amount > 0 && a.from && a.to) {
      actions.push({ type: 'transfer', fromPocket: pocketOf(a.from), toPocket: pocketOf(a.to), amount, note: `${a.from} ke ${a.to}`, ...checkDate(a.date, today) });
    } else if (a?.type === 'setup_pocket' && String(a.name || '').trim()) {
      actions.push({ type: 'setup_pocket', name: String(a.name).toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 40), balance: Math.max(0, money(a.balance) || 0) });
    } else if (a?.type === 'rename_pocket' && a.from && String(a.to || '').trim()) {
      actions.push({ type: 'command', command: 'rename_pocket', from: pocketOf(a.from), to: String(a.to).toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 40) });
    } else if (a?.type === 'command' && COMMANDS.includes(a.command)) {
      actions.push({ type: 'command', command: a.command, args: String(a.args || '').toLowerCase().trim(), pocket: pocketOf(a.pocket) });
    }
  }
  return { actions, reply: typeof out.reply === 'string' ? out.reply.trim().slice(0, 500) : '' };
};

// Photo of a receipt -> { store, items: [{ name, amount }], total } or null
export const readReceipt = async (buffer, mimeType) => {
  const out = await ask([
    { text: `Baca struk belanja ini. Ambil setiap item yang dibeli beserta harga akhirnya (sudah dikali jumlah, setelah diskon per item), dalam rupiah tanpa titik.
Jangan masukkan baris total, pajak, kembalian, atau metode bayar sebagai item.
Balas JSON: {"store": "nama toko atau ''", "items": [{"name": "...", "amount": 12345}], "total": 12345}` },
    media(buffer, mimeType)
  ]);
  if (!out || !Array.isArray(out.items)) return null;
  const items = out.items.filter(i => i?.name && Number(i.amount) > 0).map(i => ({ name: String(i.name), amount: Math.round(Number(i.amount)) }));
  return items.length ? { store: out.store || '', items, total: Number(out.total) || items.reduce((s, i) => s + i.amount, 0) } : null;
};

// Voice note -> { transcript, command } or null
export const transcribeVoice = async (buffer, mimeType, pocketNames) => {
  const out = await ask([
    { text: `Ini voice note untuk bot pencatat keuangan WhatsApp.
${BOT_FORMAT}
Pocket yang ada: ${pocketNames.join(', ') || '(belum ada)'}.
Tulis transkrip ucapannya, lalu ubah menjadi perintah bot (isi "" jika bukan soal keuangan).
Balas JSON: {"transcript": "...", "command": "..."}` },
    media(buffer, mimeType)
  ]);
  return out?.transcript ? { transcript: out.transcript, command: out.command?.trim() || '' } : null;
};
