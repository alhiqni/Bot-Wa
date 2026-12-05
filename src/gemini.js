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

// Free text the regex parser didn't fully understand -> bot command string (several joined by "; "), or null
export const interpretText = async (text, pocketNames) => {
  const out = await ask([{ text: `Kamu penerjemah untuk bot pencatat keuangan WhatsApp.
${BOT_FORMAT}
Pocket yang ada: ${pocketNames.join(', ') || '(belum ada)'}.
Ubah pesan pengguna di bawah menjadi perintah bot, SATU perintah per transaksi (pesan bisa berisi banyak item, per baris atau dipisah koma).
Catatan cukup nama barangnya saja (buang kata seperti "aku habis", "lalu", "tadi").
Jika pocket disebut sekali untuk semua item ("semua dari uangmakan"), tulis "dari <pocket>" di setiap item.
Pakai nama pocket persis seperti di daftar di atas; perbaiki salah ketik dan beda huruf besar/kecil. Kalau pocket yang disebut jelas tidak ada di daftar, tulis apa adanya.
Jika pesan bukan soal uang/keuangan, kembalikan daftar kosong.
Balas JSON: {"commands": ["...", "..."]}

Pesan: ${text}` }]);
  const commands = (Array.isArray(out?.commands) ? out.commands : [out?.command])
    .map(c => String(c || '').trim()).filter(Boolean);
  return commands.length ? commands.join('; ') : null;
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
