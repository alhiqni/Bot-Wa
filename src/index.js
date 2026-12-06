import makeWASocket, { useMultiFileAuthState, DisconnectReason, Browsers, fetchLatestBaileysVersion, downloadMediaMessage, decryptPollVote, jidNormalizedUser } from '@whiskeysockets/baileys';
import qrcode from 'qrcode-terminal';
import fs from 'fs';
import { createHash } from 'crypto';
import { status, startStatusServer } from './status.js';
import { geminiEnabled, understandText, readReceipt, transcribeVoice } from './gemini.js';

// Load .env (KEY=value per line) without extra dependencies
try {
  for (const line of fs.readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch { /* no .env: Gemini stays off */ }
status.gemini = geminiEnabled();
import {
  initDb,
  createPocket,
  getPocketByName,
  getPocketById,
  getAllPockets,
  updatePocketName,
  updatePocketBalance,
  addTransaction,
  addExpense,
  addIncome,
  addTransfer,
  addAdjustment,
  getTransactionById,
  getRecentTransactions,
  getMonthlySummary,
  getTodaySummary,
  deleteTransaction,
  getTransactionsByRange,
  getSetting,
  setSetting,
  setBudget,
  deleteBudget,
  getBudgets,
  getExpenseByCategory,
  asUser,
  currentUserId,
  userCode,
  getUserByJid,
  getUserById,
  getActiveUsers,
  createUser,
  touchUser,
  setUserName,
  setUserStatus,
  setUserJid,
  linkOwner,
  findUsers,
  getUsers,
  firstSeen,
} from './database.js';
import { parseMessage, parseCommand, parseAmount, detectCategory, matchPocket, parseRename } from './parser.js';
import { extractTextFromImage, parseStrukText, parseIndonesianStruk } from './ocr.js';
import dayjs from 'dayjs';

// Inisialisasi database
await initDb();
startStatusServer();

// Format currency IDR
const formatRupiah = (amount) => {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0
  }).format(amount);
};

// Format number without currency symbol
const formatNumber = (amount) => {
  return new Intl.NumberFormat('id-ID').format(amount);
};

// User session state for confirmation flow
const userSessions = new Map();

// Help message
const helpMessage = `
Halo! 👋 Aku asisten keuanganmu. Cukup chat seperti ngobrol biasa:

*💸 Catat pengeluaran*
• _makan siang 25rb_
• _kopi 18k gopay_
• _makan 20k, parkir 5k cash_ (sekaligus)
• Kirim *foto struk* atau *voice note* juga bisa 📷🎤

*💵 Pemasukan & transfer*
• _terima 5jt ke bri dari gaji_
• _transfer bri ke gopay 200rb_

*📊 Lihat kondisi*
• _saldo_ · _saldo cash_
• _hari_ (hari ini) · _rekap_ · _rekap nov 2026_
• _budget_ · _budget makan 1.5jt_

*✏️ Kalau salah*
• _undo_ (batalkan catatan terakhir)
• _koreksi_ (pilih transaksi untuk diubah)
• _hapus_ · _hapus 12_
• _koreksi saldo cash 480rb_
• _batal_ (keluar dari pertanyaan bot)

*💳 Pocket*: _setup pocket uang makan 500rb_ · _ganti nama pocket uang makan jadi jajan_
(nama pocket boleh beberapa kata)

Angka: 50000 · 50rb · 50k · 1.5jt · 50.000
`;

// One emoji per category, used everywhere (labels and short lines)
const categoryLabels = {
  makanan: '🍽 Makanan',
  transport: '🛵 Transport',
  belanja: '🛍 Belanja',
  tagihan: '🧾 Tagihan',
  kesehatan: '💊 Kesehatan',
  hiburan: '🎬 Hiburan',
  pendidikan: '📚 Pendidikan',
  lain: '📦 Lainnya'
};

const sumberLabels = {
  gaji: '💼 Gaji',
  bonus: '🎁 Bonus',
  jualan: '🛒 Jualan',
  hadiah: '🎊 Hadiah',
  investasi: '📈 Investasi',
  pengembalian: '🔄 Pengembalian',
  lain: '📦 Lainnya'
};

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, mei: 4, may: 4, jun: 5, jul: 6, agu: 7, agt: 7, aug: 7, sep: 8, okt: 9, oct: 9, nov: 10, des: 11, dec: 11 };

// "" -> this month, "nov" / "november 2026" / "11 2026" -> that month, unreadable -> null
const parseMonthArg = (args = '') => {
  const words = args.toLowerCase().replace(/bulan|ini/g, '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return dayjs();
  const m = /^\d{1,2}$/.test(words[0]) ? Number(words[0]) - 1 : MONTHS[words[0].slice(0, 3)];
  if (m === undefined || m < 0 || m > 11) return null;
  const year = words[1] && /^\d{4}$/.test(words[1]) ? Number(words[1]) : dayjs().year();
  return dayjs(new Date(year, m, 1));
};

const SESSION_TIMEOUT_MS = 5 * 60 * 1000;
const CANCEL_WORDS = ['batal', 'cancel', 'tidak', 'no', 'gak', 'nggak', 'ga', 'stop'];
const YES_WORDS = ['ya', 'yes', 'oke', 'ok', 'y', 'iya', 'yoi', 'gas'];

// Get user session (a flow left hanging for 5 minutes starts over)
const getSession = (userId) => {
  const existing = userSessions.get(userId);
  if (!existing || Date.now() - existing.lastActive > SESSION_TIMEOUT_MS) {
    userSessions.set(userId, { step: 'idle', data: {}, lastActive: Date.now() });
  }
  const session = userSessions.get(userId);
  session.lastActive = Date.now();
  return session;
};

// Run a confirmed action. Edits save the new transaction first, then remove the old one.
// Returns the ids of the transactions it created (for undo).
const executeAction = async (action, data) => {
  let ids = [];
  switch (action) {
    case 'expense': ids = [(await addExpense(data.note, data.amount, data.category, data.pocketId, data.date)).id]; break;
    case 'income': ids = [(await addIncome(data.note, data.amount, data.sumber, data.pocketId, data.date)).id]; break;
    case 'transfer': ids = [(await addTransfer(data.note, data.amount, data.fromPocketId, data.toPocketId, data.date)).out.id]; break;
    case 'adjustment': ids = [(await addAdjustment(data.note || '', data.amount, data.pocketId)).id]; break;
    case 'setup_pocket': await createPocket(data.name, data.balance); break;
    case 'delete': await deleteTransaction(data.id); break;
    case 'batch':
      for (const item of data.items) ids.push(...await executeAction(item.type, item));
      break;
    default: throw new Error(`Unknown action: ${action}`);
  }
  if (data.replaceId) await deleteTransaction(data.replaceId);
  return ids;
};

// Short rupiah for chatty replies: 25000 -> "25rb", 1500000 -> "1,5jt"
const short = (n) => {
  const a = Math.abs(n), sign = n < 0 ? '-' : '';
  if (a >= 1e6) return `${sign}${(a / 1e6).toLocaleString('id-ID', { maximumFractionDigits: 2 })}jt`;
  if (a >= 1e3) return `${sign}${(a / 1e3).toLocaleString('id-ID', { maximumFractionDigits: 1 })}rb`;
  return `${sign}${a}`;
};

const pick = (list) => list[Math.floor(Math.random() * list.length)];

// "2026-12-03" -> "Rabu, 3/12" ("Hari ini" / "Kemarin" when it is)
const dayLabel = (date) => {
  const d = dayjs(date), today = dayjs();
  if (d.isSame(today, 'day')) return 'Hari ini';
  if (d.isSame(today.subtract(1, 'day'), 'day')) return `Kemarin, ${d.format('D/M')}`;
  return `${['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'][d.day()]}, ${d.format('D/M')}${d.year() !== today.year() ? `/${d.year()}` : ''}`;
};
const bar = (pct, width = 10) => '█'.repeat(Math.min(width, Math.round(pct / 100 * width))) + '░'.repeat(Math.max(0, width - Math.round(pct / 100 * width)));

const categoryEmoji = { makanan: '🍽', transport: '🛵', belanja: '🛍', tagihan: '🧾', kesehatan: '💊', hiburan: '🎬', pendidikan: '📚', lain: '📦' };

// Last saved transaction ids per chat, for "undo"
const lastSaved = new Map();
const remember = async (from, ids, pocketName) => {
  lastSaved.set(from, ids);
  if (pocketName) await setSetting('last_pocket', pocketName);
};

// React to the user's message (✅, 🤔, ...)
const react = async (sock, session, emoji) => {
  if (!session?.msgKey) return;
  try { await sock.sendMessage(session.msgKey.remoteJid, { react: { text: emoji, key: session.msgKey } }); } catch { /* reactions are decoration */ }
};

// WhatsApp polls work as tap-to-answer buttons on normal accounts. A vote is fed back as if the user typed the option.
const polls = new Map();
const sendPoll = async (sock, jid, name, values) => {
  try {
    const unique = [...new Set(values)].slice(0, 12);
    if (unique.length < 2) return;
    const sent = await sock.sendMessage(jid, { poll: { name, values: unique, selectableCount: 1 } });
    polls.set(sent.key.id, sent.message);
    if (polls.size > 200) polls.delete(polls.keys().next().value);
  } catch (error) {
    console.error('Poll gagal dikirim:', error.message);
  }
};

// Budget line shown after an expense: "📊 Budget makanan 320rb/1,5jt (21%)"
const budgetLine = async (category) => {
  const budget = (await getBudgets()).find(b => b.category === category);
  if (!budget) return '';
  const spent = (await getExpenseByCategory(dayjs().startOf('month').format('YYYY-MM-DD'), dayjs().endOf('month').format('YYYY-MM-DD')))
    .find(c => c.category === category)?.total || 0;
  const pct = Math.round(spent / budget.amount * 100);
  const warn = pct >= 100 ? ' 🚨 *Budget habis!*' : pct >= 80 ? ' ⚠️ Hampir habis' : '';
  return `\n📊 Budget ${category} ${short(spent)}/${short(budget.amount)} (${pct}%)${warn}`;
};

// Save an expense/income right away (no "ya" needed) and offer undo
const quickSave = async (sock, from, session, action, data, pocket) => {
  const ids = await executeAction(action, data);
  const fresh = await getPocketById(pocket.id);
  await remember(from, ids, pocket.name);
  clearSession(from);

  let response;
  if (action === 'expense') {
    const emoji = categoryEmoji[data.category] || '💸';
    response = pick([
      `${emoji} Siap, *${data.note}* ${short(data.amount)} dicatat dari ${pocket.name.toUpperCase()}.`,
      `${emoji} Noted! *${data.note}* ${short(data.amount)} (${pocket.name.toUpperCase()}).`,
      `${emoji} Oke, *${data.note}* ${short(data.amount)} udah masuk catatan.`
    ]);
    response += `\n💳 Sisa ${pocket.name.toUpperCase()}: ${formatRupiah(fresh.balance)}`;
    response += await budgetLine(data.category);
  } else {
    response = pick([
      `💰 Asik, ada pemasukan ${short(data.amount)} ke ${pocket.name.toUpperCase()}!`,
      `💰 Mantap, ${short(data.amount)} masuk ke ${pocket.name.toUpperCase()}.`
    ]);
    response += `\n💳 Saldo ${pocket.name.toUpperCase()} sekarang ${formatRupiah(fresh.balance)}`;
  }
  if (data.date) response += `\n📅 Dicatat untuk ${dayLabel(data.date)}`;
  if (data.autoPocket) response += `\n_(pakai pocket terakhir: ${pocket.name.toUpperCase()}, sebut pocket lain kalau beda)_`;
  response += `\n\nSalah? Balas *undo* ↩️`;

  await react(sock, session, '✅');
  await sock.sendMessage(from, { text: response });
};

// Clear user session
const clearSession = (userId) => {
  userSessions.delete(userId);
};

// Format pocket list for display
const formatPocketList = (pockets) => {
  return pockets.map(p => `• ${p.name.toUpperCase()}: ${formatRupiah(p.balance)}`).join('\n');
};

// Handle confirmation flow
const handleConfirmation = async (sock, from, userId, body, session) => {
  const text = body.toLowerCase().trim();

  // Handle "create pocket + confirm" steps (when user says "ya 500000")
  if (session.step === 'create_pocket_expense' || session.step === 'create_pocket_income') {
    const match = text.match(/^(?:ya|iya|ok|oke)\s+(.*\d.*)$/i);
    const amount = match ? parseAmount(match[1]) : null;
    if (amount !== null) {

      const { action, data } = session;
      const pocket = await createPocket(data.pocket, amount);

      // Update data with new pocketId
      data.pocketId = pocket.id;
      session.step = 'confirm';

      // Execute the action directly (no second confirmation needed)
      try {
        await remember(from, await executeAction(action, data), pocket.name);
        clearSession(userId);
        await react(sock, session, '✅');
        const updated = await getPocketById(pocket.id);
        pocket.balance = updated?.balance ?? pocket.balance;

        // Format success response
        let response = '✅ *Tersimpan!*\n\n';
        response += `💳 Pocket ${pocket.name.toUpperCase()} dibuat (${formatRupiah(amount)})\n\n`;

        if (action === 'expense') {
          response += `💸 ${data.note} - ${formatRupiah(data.amount)}\n`;
          response += `📂 Kategori: ${categoryLabels[data.category] || data.category}\n`;
          response += `💳 Dari: ${pocket.name.toUpperCase()} (${formatRupiah(pocket.balance)})\n`;
        } else if (action === 'income') {
          response += `💰 ${data.note} - ${formatRupiah(data.amount)}\n`;
          response += `📂 Sumber: ${sumberLabels[data.sumber] || data.sumber}\n`;
          response += `💳 Ke: ${pocket.name.toUpperCase()} (${formatRupiah(pocket.balance)})\n`;
        }

        await sock.sendMessage(from, { text: response });

      } catch (error) {
        console.error('Error executing action:', error);
        await sock.sendMessage(from, { text: '❌ Gagal menyimpan. Silakan coba lagi.' });
        clearSession(userId);
      }
      return;
    } else if (text === 'ya') {
      // User said "ya" but didn't specify amount - ask for amount
      await sock.sendMessage(from, {
        text: '❓ Berapa saldo awal pocket ini?\nContoh: *ya 500000* atau *ya 100rb*'
      });
      return;
    } else if (!CANCEL_WORDS.includes(text)) {
      await sock.sendMessage(from, { text: '❓ Balas *ya 500000* (isi saldo awalnya), atau *batal*.' });
      return;
    }
  }

  if (YES_WORDS.includes(text)) {
    // Execute confirmed action
    const { action, data } = session;

    try {
      const ids = await executeAction(action, data);
      if (ids.length) await remember(from, ids);
      clearSession(userId);
      await react(sock, session, action === 'delete' ? '🗑' : '✅');

      // Format success response
      let response = action === 'delete' ? '' : '✅ *Tersimpan!*\n\n';

      if (action === 'expense') {
        const pocket = await getPocketById(data.pocketId);
        response += `💸 ${data.note} - ${formatRupiah(data.amount)}\n`;
        response += `📂 Kategori: ${categoryLabels[data.category] || data.category}\n`;
        response += `💳 Dari: ${pocket?.name?.toUpperCase() || 'Unknown'} (${formatRupiah(pocket?.balance || 0)})\n`;
      } else if (action === 'income') {
        const pocket = await getPocketById(data.pocketId);
        response += `💰 ${data.note} - ${formatRupiah(data.amount)}\n`;
        response += `📂 Sumber: ${sumberLabels[data.sumber] || data.sumber}\n`;
        response += `💳 Ke: ${pocket?.name?.toUpperCase() || 'Unknown'} (${formatRupiah(pocket?.balance || 0)})\n`;
      } else if (action === 'transfer') {
        const fromPocket = await getPocketById(data.fromPocketId);
        const toPocket = await getPocketById(data.toPocketId);
        response += `🔄 Transfer ${formatRupiah(data.amount)}\n`;
        response += `📤 ${fromPocket?.name?.toUpperCase()}: ${formatRupiah(fromPocket?.balance || 0)}\n`;
        response += `📥 ${toPocket?.name?.toUpperCase()}: ${formatRupiah(toPocket?.balance || 0)}\n`;
      } else if (action === 'adjustment') {
        const pocket = await getPocketById(data.pocketId);
        response += `✏️ Koreksi saldo ${pocket?.name?.toUpperCase()}\n`;
        response += `💰 Saldo baru: ${formatRupiah(pocket?.balance || 0)}\n`;
      } else if (action === 'setup_pocket') {
        response += `💳 Pocket ${data.name.toUpperCase()} dibuat\n`;
        response += `💰 Saldo awal: ${formatRupiah(data.balance)}\n`;
      } else if (action === 'delete') {
        response += `🗑 Oke, transaksinya sudah dihapus. Saldo dikembalikan.\n`;
      } else if (action === 'batch') {
        data.items.forEach(item => {
          const icon = item.type === 'income' ? '💰' : '💸';
          response += `${icon} ${item.note} - ${formatRupiah(item.amount)} (${item.pocketName.toUpperCase()})\n`;
        });
      }

      await sock.sendMessage(from, { text: response });

    } catch (error) {
      console.error('Error executing action:', error);
      await sock.sendMessage(from, { text: '❌ Gagal menyimpan. Silakan coba lagi.' });
      clearSession(userId);
    }

  } else if (CANCEL_WORDS.includes(text)) {
    clearSession(userId);
    await sock.sendMessage(from, { text: '❌ Dibatalkan.' });
  } else {
    await sock.sendMessage(from, {
      text: '❓ Balas *ya* untuk konfirmasi, *batal* untuk batal.'
    });
  }
};

// Handle koreksi flow (edit/delete transaction)
const handleKoreksiFlow = async (sock, from, userId, body, session) => {
  const text = body.toLowerCase().trim();

  if (session.step === 'select') {
    // User selects transaction number
    const num = parseInt(text);
    if (isNaN(num) || num < 1 || num > session.transactions.length) {
      await sock.sendMessage(from, { text: '❌ Nomor tidak valid. Pilih 1-' + session.transactions.length });
      return;
    }

    const tx = session.transactions[num - 1];
    session.step = 'edit';
    session.data = { transaction: tx };

    let response = `✏️ *Edit Transaksi #${num}*\n\n`;
    response += `📝 ${tx.note}\n`;
    response += `💰 ${formatRupiah(Math.abs(tx.amount))} (${tx.type})\n`;
    response += `💳 ${tx.pocket_name?.toUpperCase()}\n`;
    if (tx.category) response += `📂 ${categoryLabels[tx.category] || tx.category}\n`;
    if (tx.sumber) response += `📂 ${sumberLabels[tx.sumber] || tx.sumber}\n`;
    if (tx.pocket_to_name) response += `🔄 Ke: ${tx.pocket_to_name.toUpperCase()}\n`;
    response += `\nKirim format baru (contoh: *makan 25k dari bri*)\nAtau *hapus* untuk delete`;

    await sock.sendMessage(from, { text: response });

  } else if (session.step === 'edit') {
    if (text === 'hapus' || text === 'delete') {
      await deleteTransaction(session.data.transaction.id);
      clearSession(userId);
      await sock.sendMessage(from, { text: '✅ Transaksi dihapus.' });
      return;
    }

    // Parse new format
    const pockets = await getAllPockets();
    const pocketNames = pockets.map(p => p.name);
    const parsed = parseMessage(body, pocketNames);

    if (!parsed || Array.isArray(parsed) || !['expense', 'income'].includes(parsed.type)) {
      await sock.sendMessage(from, { text: '❌ Format tidak dikenali. Contoh: *makan 25k dari bri*, *hapus*, atau *batal*' });
      return;
    }

    // Old transaction is only removed after the new one is confirmed and saved
    const old = session.data.transaction;
    session.step = 'confirm';
    session.action = parsed.type;
    session.data = { ...parsed, pocket: parsed.pocket || old.pocket_name, replaceId: old.id };

    // Show confirmation
    await showConfirmation(sock, from, session);
  }
};

// Show confirmation message
const showConfirmation = async (sock, from, session) => {
  const { action, data } = session;
  let response = '📝 *Konfirmasi:*\n\n';

  if (action === 'expense') {
    const pocket = await getPocketByName(data.pocket);

    // Pocket tidak ada - tanya mau buat
    if (!pocket) {
      response = `⚠️ *Pocket "${data.pocket}" belum ada.*\n\n`;
      response += `Mau buat pocket "${data.pocket.toUpperCase()}" dengan saldo berapa?\n`;
      response += `Contoh: *ya 500000* (buat + set saldo + simpan transaksi)\n`;
      response += `Atau *tidak* untuk batal`;

      session.step = 'create_pocket_expense';
      session.data = { ...data, createPocket: true, action: 'expense' };
      await sock.sendMessage(from, { text: response });
      return;
    }

    // Warning jika saldo kurang
    const sisa = pocket.balance - data.amount;
    const isLowBalance = sisa < 0;

    // Normal case: just save it, the user can undo. Edits and minus balance still ask.
    if (!isLowBalance && !data.replaceId) {
      return quickSave(sock, from, session, 'expense', { ...data, pocketId: pocket.id }, pocket);
    }

    response += `💸 ${data.note} - ${formatRupiah(data.amount)}\n`;
    response += `📂 Kategori: ${categoryLabels[data.category] || data.category}\n`;
    response += `💳 Dari: ${pocket.name.toUpperCase()} (${formatRupiah(pocket.balance)})\n`;
    response += `💰 Sisa: ${formatRupiah(sisa)} ${isLowBalance ? '⚠️ MINUS' : ''}\n`;

    if (isLowBalance) {
      response += `\n⚠️ *Saldo akan minus Rp${formatNumber(Math.abs(sisa))}.* Tetap lanjut?`;
    }

    session.data = { ...data, pocketId: pocket.id, category: data.category };

  } else if (action === 'income') {
    const pocket = await getPocketByName(data.pocket);

    // Pocket tidak ada - tanya mau buat
    if (!pocket) {
      response = `⚠️ *Pocket "${data.pocket}" belum ada.*\n\n`;
      response += `Mau buat pocket "${data.pocket.toUpperCase()}" dengan saldo berapa?\n`;
      response += `Contoh: *ya 500000* (buat + set saldo + simpan transaksi)\n`;
      response += `Atau *tidak* untuk batal`;

      session.step = 'create_pocket_income';
      session.data = { ...data, createPocket: true, action: 'income' };
      await sock.sendMessage(from, { text: response });
      return;
    }

    if (!data.replaceId) {
      return quickSave(sock, from, session, 'income', { ...data, pocketId: pocket.id }, pocket);
    }

    response += `💰 ${data.note} - ${formatRupiah(data.amount)}\n`;
    response += `📂 Sumber: ${sumberLabels[data.sumber] || data.sumber}\n`;
    response += `💳 Ke: ${pocket.name.toUpperCase()} (${formatRupiah(pocket.balance)})\n`;
    response += `💰 Saldo: ${formatRupiah(pocket.balance + data.amount)}\n`;
    session.data = { ...data, pocketId: pocket.id, sumber: data.sumber };

  } else if (action === 'transfer') {
    const fromPocket = await getPocketByName(data.fromPocket);
    const toPocket = await getPocketByName(data.toPocket);

    // Pocket tidak ada
    if (!fromPocket || !toPocket) {
      await sock.sendMessage(from, {
        text: `❌ Pocket tidak ditemukan.\nDari: ${data.fromPocket} - Ke: ${data.toPocket}\nGunakan *cek saldo* untuk lihat daftar.`
      });
      return;
    }

    if (fromPocket.id === toPocket.id) {
      await sock.sendMessage(from, { text: '❌ Tidak bisa transfer ke pocket yang sama.' });
      return;
    }

    // Warning jika saldo kurang
    const sisa = fromPocket.balance - data.amount;
    const isLowBalance = sisa < 0;

    response += `🔄 Transfer ${formatRupiah(data.amount)}\n`;
    response += `📤 ${fromPocket.name.toUpperCase()}: ${formatRupiah(fromPocket.balance)} → ${formatRupiah(sisa)} ${isLowBalance ? '⚠️ MINUS' : ''}\n`;
    response += `📥 ${toPocket.name.toUpperCase()}: ${formatRupiah(toPocket.balance)} → ${formatRupiah(toPocket.balance + data.amount)}\n`;

    if (isLowBalance) {
      response += `\n⚠️ *Saldo ${fromPocket.name.toUpperCase()} akan minus Rp${formatNumber(Math.abs(sisa))}.* Tetap lanjut?`;
    }

    session.data = { ...data, fromPocketId: fromPocket.id, toPocketId: toPocket.id };

  } else if (action === 'adjustment') {
    const pocket = await getPocketByName(data.pocket);

    // Pocket tidak ada
    if (!pocket) {
      await sock.sendMessage(from, { text: `❌ Pocket "${data.pocket}" tidak ditemukan.` });
      return;
    }

    const diff = data.amount - pocket.balance;
    response += `✏️ Koreksi ${pocket.name.toUpperCase()}\n`;
    response += `💰 Sebelum: ${formatRupiah(pocket.balance)}\n`;
    response += `💰 Sesudah: ${formatRupiah(data.amount)}\n`;
    response += `📊 Selisih: ${diff >= 0 ? '+' : ''}${formatRupiah(diff)}\n`;
    session.data = { ...data, pocketId: pocket.id };

  } else if (action === 'setup_pocket') {
    // Check if pocket exists
    const existing = await getPocketByName(data.name);
    if (existing) {
      await sock.sendMessage(from, {
        text: `❌ Pocket ${data.name.toUpperCase()} sudah ada.\nSaldo: ${formatRupiah(existing.balance)}`
      });
      return;
    }
    response += `💳 Pocket ${data.name.toUpperCase()} dibuat\n`;
    response += `💰 Saldo awal: ${formatRupiah(data.balance)}\n`;
  }

  response += '\nBalas *ya* untuk simpan, atau *batal*.';
  session.step = 'confirm';

  await sock.sendMessage(from, { text: response });
  await sendPoll(sock, from, 'Lanjut simpan?', ['ya', 'batal']);
};

// Handle commands
const handleCommand = async (sock, from, command, session) => {
  const { command: cmd, args, pocket, id } = command;

  if (cmd === 'help') {
    await sock.sendMessage(from, { text: helpMessage });

  } else if (cmd === 'undo') {
    const ids = lastSaved.get(from);
    if (!ids?.length) {
      await sock.sendMessage(from, { text: '🤷 Belum ada catatan baru yang bisa di-undo. Pakai *koreksi* untuk ubah transaksi lama.' });
      return;
    }
    const removed = [];
    for (const txId of ids) {
      const tx = await getTransactionById(txId);
      if (tx) { removed.push(`${tx.note} ${short(Math.abs(tx.amount))}`); await deleteTransaction(txId); }
    }
    lastSaved.delete(from);
    await react(sock, session, '↩️');
    await sock.sendMessage(from, { text: removed.length ? `↩️ Oke, dibatalkan: ${removed.join(', ')}. Saldo sudah dikembalikan.` : '🤷 Transaksinya sudah tidak ada.' });

  } else if (cmd === 'budget') {
    await handleBudget(sock, from, args || '');

  } else if (cmd === 'rekap') {
    const month = parseMonthArg(args);
    if (month === null) {
      await sock.sendMessage(from, { text: '❓ Bulannya tidak kebaca. Contoh: *rekap*, *rekap nov*, *rekap nov 2026*' });
      return;
    }
    const summary = await getMonthlySummary(month);
    let response = `📊 *REKAP ${summary.month.toUpperCase()}*\n`;
    response += `━━━━━━━━━━━━━━━━━━━━━━━\n\n`;

    // Pocket balances
    response += summary.isPast ? `💰 *SALDO AKHIR ${summary.month.toUpperCase()}:*\n` : `💰 *SALDO POCKET:*\n`;
    if (summary.pockets.length > 0) {
      summary.pockets.forEach(p => {
        response += `• ${p.name.toUpperCase()}: ${formatRupiah(p.balance)}\n`;
      });
      const totalAset = summary.pockets.reduce((sum, p) => sum + p.balance, 0);
      response += `Total Aset: ${formatRupiah(totalAset)}\n\n`;
    } else {
      response += `Belum ada pocket.\n\n`;
    }

    // Expenses by category
    if (summary.expenseByCategory.length > 0) {
      response += `💸 *PENGELUARAN: ${formatRupiah(summary.totalExpense)}*\n`;
      summary.expenseByCategory.forEach(item => {
        const pct = (item.total / summary.totalExpense) * 100;
        response += `${categoryLabels[item.category] || item.category}: ${formatRupiah(item.total)}\n${bar(pct)} ${pct.toFixed(0)}%\n`;
      });
      response += '\n';
    }

    // Income by sumber
    if (summary.incomeBySumber.length > 0) {
      response += `💵 *PEMASUKAN: ${formatRupiah(summary.totalIncome)}*\n`;
      summary.incomeBySumber.forEach(item => {
        response += `• ${sumberLabels[item.sumber] || item.sumber}: ${formatRupiah(item.total)}\n`;
      });
      response += '\n';
    }

    // Transfers
    if (summary.transferCount > 0) {
      response += `🔄 *TRANSFER: ${summary.transferCount}x* (${formatRupiah(summary.transferTotal)})\n\n`;
    }

    // Adjustments
    if (summary.adjustmentCount > 0) {
      response += `✏️ *KOREKSI SALDO: ${summary.adjustmentCount}x*\n\n`;
    }

    // Net flow
    response += `📈 *NET FLOW: ${formatRupiah(summary.netFlow)}*`;

    // Rekap as a chart picture with the text as caption; plain text if the chart can't be made
    if (summary.expenseByCategory.length > 0) {
      try {
        const chart = {
          type: 'doughnut',
          data: {
            labels: summary.expenseByCategory.map(c => c.category),
            datasets: [{ data: summary.expenseByCategory.map(c => Math.round(c.total)) }]
          },
          options: { plugins: { title: { display: true, text: `Pengeluaran ${summary.month}` }, legend: { position: 'right' } } }
        };
        const url = `https://quickchart.io/chart?w=600&h=360&bkg=white&v=4&c=${encodeURIComponent(JSON.stringify(chart))}`;
        await sock.sendMessage(from, { image: { url }, caption: response });
        return;
      } catch (error) {
        console.error('Grafik rekap gagal:', error.message);
      }
    }
    await sock.sendMessage(from, { text: response });

  } else if (cmd === 'today') {
    const summary = await getTodaySummary();
    let response = `📅 *HARI INI (${summary.date})*\n\n`;

    if (summary.transactions.length === 0) {
      response += 'Belum ada transaksi hari ini.';
    } else {
      response += `💸 Pengeluaran: ${formatRupiah(summary.totalExpense)} (${summary.expenseCount})\n`;
      response += `💵 Pemasukan: ${formatRupiah(summary.totalIncome)} (${summary.incomeCount})\n`;
      response += `🔄 Transfer: ${summary.transferCount}\n`;
      response += `✏️ Koreksi: ${summary.adjustmentCount}\n\n`;

      response += `*DETAIL:*\n`;
      summary.transactions.forEach((t, i) => {
        const icon = t.type === 'expense' ? '💸' : t.type === 'income' ? '💵' : t.type === 'transfer' ? '🔄' : '✏️';
        const amt = t.type === 'expense' ? -Math.abs(t.amount) : t.amount;
        response += `#${t.id} ${icon} ${t.note}: ${formatRupiah(amt)}`;
        if (t.pocket_name) response += ` (${t.pocket_name.toUpperCase()})`;
        if (t.category) response += ` [${categoryLabels[t.category] || t.category}]`;
        if (t.sumber) response += ` [${sumberLabels[t.sumber] || t.sumber}]`;
        if (t.pocket_to_name) response += ` → ${t.pocket_to_name.toUpperCase()}`;
        response += '\n';
      });
    }

    await sock.sendMessage(from, { text: response });

  } else if (cmd === 'cek_saldo') {
    const pockets = await getAllPockets();

    if (pockets.length === 0) {
      await sock.sendMessage(from, { text: '💳 Belum ada pocket. Buat dengan *setup pocket nama saldo*' });
      return;
    }

    if (pocket) {
      // Detail specific pocket
      const p = await getPocketByName(pocket);
      if (!p) {
        await sock.sendMessage(from, {
          text: `❓ Pocket "${pocket}" tidak ada. Ini semua pocket kamu:\n\n${formatPocketList(pockets)}`
        });
        return;
      }

      // Get recent transactions for this pocket
      const txs = await getTransactionsByRange(
        dayjs().startOf('month').format('YYYY-MM-DD'),
        dayjs().endOf('month').format('YYYY-MM-DD')
      );
      const pocketTxs = txs.filter(t => t.pocket_id === p.id);

      let response = `💳 *${p.name.toUpperCase()}*\n`;
      response += `Saldo: ${formatRupiah(p.balance)}\n\n`;

      if (pocketTxs.length > 0) {
        // amounts are signed: money in > 0, money out < 0 (transfers have one row per pocket)
        const masuk = pocketTxs.filter(t => t.amount > 0).reduce((sum, t) => sum + t.amount, 0);
        const keluar = pocketTxs.filter(t => t.amount < 0).reduce((sum, t) => sum - t.amount, 0);
        response += `*Bulan ini (${pocketTxs.length} transaksi):*\n`;
        response += `⬇️ Masuk: ${formatRupiah(masuk)}\n⬆️ Keluar: ${formatRupiah(keluar)}\n\n`;
        response += `*${Math.min(10, pocketTxs.length)} terakhir:*\n`;
        pocketTxs.slice(0, 10).forEach(t => {
          const icon = t.type === 'expense' ? '💸' : t.type === 'income' ? '💵' : t.type === 'transfer' ? '🔄' : '✏️';
          response += `${icon} ${t.note}: ${formatRupiah(t.amount)}\n`;
        });
      } else {
        response += 'Belum ada transaksi bulan ini.';
      }

      await sock.sendMessage(from, { text: response });

    } else {
      // All pockets
      let response = `💳 *SEMUA POCKET:*\n\n`;
      response += formatPocketList(pockets);
      const total = pockets.reduce((sum, p) => sum + p.balance, 0);
      response += `\n\n💰 Total Aset: ${formatRupiah(total)}`;

      await sock.sendMessage(from, { text: response });
    }

  } else if (cmd === 'rename_pocket') {
    const pockets = await getAllPockets();
    const pocket = await getPocketByName(matchPocket(command.from, pockets.map(p => p.name)) || command.from || '');
    if (!pocket) {
      await sock.sendMessage(from, { text: `❓ Pocket "${command.from}" nggak ketemu. Ini daftar pocket kamu:\n\n${formatPocketList(pockets)}` });
      return;
    }
    const clash = await getPocketByName(command.to);
    if (clash && clash.id !== pocket.id) {
      await sock.sendMessage(from, { text: `⚠️ Udah ada pocket bernama ${clash.name.toUpperCase()}. Pilih nama lain ya.` });
      return;
    }
    await updatePocketName(pocket.id, command.to);
    const renamed = await getPocketById(pocket.id);
    if (await getSetting('last_pocket') === pocket.name) await setSetting('last_pocket', renamed.name);
    await react(sock, session, '✏️');
    await sock.sendMessage(from, { text: `✏️ Sip, pocket ${pocket.name.toUpperCase()} sekarang namanya *${renamed.name.toUpperCase()}*. Saldonya tetap ${formatRupiah(renamed.balance)}.` });

  } else if (cmd === 'koreksi') {
    const transactions = await getRecentTransactions(10);

    if (transactions.length === 0) {
      await sock.sendMessage(from, { text: '📝 Belum ada transaksi untuk dikoreksi.' });
      return;
    }

    let response = `📝 *10 TRANSAKSI TERAKHIR:*\n\n`;
    transactions.forEach((t, i) => {
      const icon = t.type === 'expense' ? '💸' : t.type === 'income' ? '💵' : t.type === 'transfer' ? '🔄' : '✏️';
      const amt = t.type === 'expense' ? -Math.abs(t.amount) : t.amount;
      response += `${i+1}. ${icon} ${t.note}: ${formatRupiah(amt)}`;
      if (t.pocket_name) response += ` (${t.pocket_name.toUpperCase()})`;
      if (t.category) response += ` [${categoryLabels[t.category] || t.category}]`;
      if (t.sumber) response += ` [${sumberLabels[t.sumber] || t.sumber}]`;
      response += '\n';
    });
    response += `\nBalas nomor (1-${transactions.length}) untuk edit/hapus, atau *batal*`;

    session.step = 'select';
    session.transactions = transactions;
    await sock.sendMessage(from, { text: response });
    await sendPoll(sock, from, 'Mau ubah yang mana?', transactions.map((t, i) => `${i + 1}. ${t.note.slice(0, 40)} ${short(t.amount)}`));

  } else if (cmd === 'hapus') {
    // "hapus" alone = last transaction; "hapus 12" = transaction #12 (shown in *hari*)
    const tx = id ? await getTransactionById(id) : (await getRecentTransactions(1))[0];
    if (!tx) {
      await sock.sendMessage(from, { text: id ? `❌ Transaksi #${id} tidak ditemukan.` : '📝 Belum ada transaksi.' });
      return;
    }

    session.action = 'delete';
    session.data = { id: tx.id };
    session.step = 'confirm';

    let response = `🗑 *Hapus Transaksi #${tx.id}:*\n\n`;
    response += `📝 ${tx.note}\n`;
    response += `💰 ${formatRupiah(Math.abs(tx.amount))} (${tx.type})\n`;
    response += `💳 ${tx.pocket_name?.toUpperCase()}\n\n`;
    response += 'Balas *ya* untuk hapus, atau *batal*.';

    await sock.sendMessage(from, { text: response });
    await sendPoll(sock, from, 'Yakin hapus?', ['ya', 'batal']);

  } else {
    await sock.sendMessage(from, { text: '❌ Command tidak dikenal. Kirim *help* untuk bantuan.' });
  }
};

// Handle pocket selection (when user didn't specify pocket in initial message)
const handlePocketSelection = async (sock, from, userId, body, session, msg) => {
  const text = body.toLowerCase().trim();
  // "bensin 20rb" while we asked for a pocket is a new transaction, not a pocket name
  if (/\d/.test(text) && parseAmount(text)) {
    clearSession(userId);
    await sock.sendMessage(from, { text: `🙏 Oke, yang *${session.data.note}* aku lewati dulu ya (pocketnya belum dijawab). Sekarang aku catat yang baru.` });
    return handleIncomingMessage(sock, msg, body);
  }
  const pockets = await getAllPockets();
  const typed = matchPocket(text, pockets.map(p => p.name)) || text;
  const pocket = pockets.find(p => p.name === typed);

  if (!pocket && text.split(/\s+/).length > 4) {
    await sock.sendMessage(from, {
      text: `❌ Pocket "${text}" tidak ditemukan.\n` + formatPocketList(pockets) + '\n\nBalas nama pocket, atau *batal*.'
    });
    return;
  }

  // Unknown single word: showConfirmation offers to create that pocket
  session.data.pocketId = pocket?.id ?? null;
  session.data.pocket = pocket?.name ?? text;
  session.step = 'confirm';

  await showConfirmation(sock, from, session);
};

// Handle image/document messages (OCR)
const handleImageMessage = async (sock, msg, caption) => {
  const from = msg.key.remoteJid;
  const isGroup = from.endsWith('@g.us');
  const userId = from;

  // Skip group messages
  if (isGroup) return;

  await react(sock, { msgKey: msg.key }, '⏳');
  await sock.sendMessage(from, { text: pick(['📷 Bentar ya, lagi baca struknya...', '🧾 Oke, aku cek struknya dulu...']) });

  try {
    // Download media
    const buffer = await downloadMediaMessage(msg, 'buffer', {}, { reuploadRequest: sock.updateMediaMessage });
    const pockets = await getAllPockets();
    const mime = (msg.message.imageMessage || msg.message.documentMessage)?.mimetype || 'image/jpeg';

    // Gemini reads receipts far better than tesseract; tesseract is the fallback without an API key
    const receipt = geminiEnabled() ? await readReceipt(buffer, mime) : null;
    if (receipt) {
      const expenses = receipt.items.map(i => ({ name: i.name, amount: i.amount, category: detectCategory(i.name) }));
      return askStrukPocket(sock, from, caption, pockets, expenses, receipt.store);
    }

    // Extract text
    const text = await extractTextFromImage(buffer);

    if (!text || text.trim().length < 10) {
      await sock.sendMessage(from, {
        text: '❌ Tidak bisa membaca teks dari gambar. Pastikan gambar jelas dan struk terbaca.'
      });
      return;
    }

    // Parse struk
    const pocketNames = pockets.map(p => p.name);
    const expenses = parseIndonesianStruk(text, pocketNames)
      || (parseStrukText(text, pocketNames) || []).map(p => ({ name: p.note, amount: p.amount, category: p.category }));

    if (expenses.length === 0) {
      await sock.sendMessage(from, {
        text: `❌ Tidak menemukan pengeluaran valid di struk.\n\nTeks terdeteksi:\n${text.substring(0, 500)}`
      });
      return;
    }

    await askStrukPocket(sock, from, caption, pockets, expenses, '');
  } catch (error) {
    console.error('❌ OCR Error:', error);
    await sock.sendMessage(from, {
      text: '❌ Gagal memproses gambar. Silakan coba lagi.'
    });
  }
};

// Show what was read from a receipt and ask which pocket paid
const askStrukPocket = async (sock, from, caption, pockets, expenses, store) => {
  // Pocket from the caption ("struk alfamart gopay"), otherwise ask
  const captionPocket = caption ? pockets.find(p => caption.toLowerCase().includes(p.name)) : null;

  // Show detected expenses for confirmation
  let response = `🧾 *Struk${store ? ' ' + store : ''}: ${expenses.length} item*\n\n`;
  expenses.forEach((exp, i) => {
    response += `${i + 1}. ${exp.name} - ${formatRupiah(exp.amount)}`;
    if (exp.category) response += ` [${categoryLabels[exp.category] || exp.category}]`;
    response += '\n';
  });
  response += `\nTotal: *${formatRupiah(expenses.reduce((sum, e) => sum + e.amount, 0))}*\n`;
  response += captionPocket
    ? `\n💳 Dari: ${captionPocket.name.toUpperCase()}\n*Balas "ya" untuk simpan semua, atau "batal"*`
    : `\n❓ Bayar pakai pocket apa? Balas nama pocket (contoh: *cash*), atau *batal*\n${formatPocketList(pockets)}`;

  // Store for confirmation
  const session = getSession(from);
  session.step = 'confirm_struk';
  session.data = { expenses, pocketId: captionPocket?.id ?? null };

  await sock.sendMessage(from, { text: response });
  await sendPoll(sock, from, captionPocket ? 'Simpan semua?' : 'Bayar pakai pocket apa?', captionPocket ? ['ya', 'batal'] : pockets.map(p => p.name));
};

// Handle struk confirmation
const handleStrukConfirmation = async (sock, from, userId, body, session) => {
  const text = body.toLowerCase().trim();

  const namedPocket = await getPocketByName(matchPocket(text, (await getAllPockets()).map(p => p.name)) || text);
  const pocketId = namedPocket?.id ?? (YES_WORDS.includes(text) ? session.data.pocketId : null);

  if (pocketId) {
    const { expenses } = session.data;

    let saved = 0;
    let failed = 0;

    const ids = [];
    for (const exp of expenses) {
      try {
        ids.push((await addExpense(exp.name, exp.amount, exp.category || 'lain', pocketId, exp.date)).id);
        saved++;
      } catch (error) {
        console.error('Save expense error:', error);
        failed++;
      }
    }

    clearSession(userId);
    const fresh = await getPocketById(pocketId);
    await remember(from, ids, fresh?.name);
    await react(sock, session, '✅');

    const total = expenses.reduce((sum, e) => sum + e.amount, 0);
    let response = pick(['✅ Sip, beres!', '✅ Oke, udah aku catat!']) + ` ${saved} item (${short(total)}) dari ${fresh?.name?.toUpperCase()}.\n`;
    if (failed > 0) response += `⚠️ ${failed} item gagal disimpan.\n`;
    if (fresh) response += `💳 Sisa ${fresh.name.toUpperCase()}: ${formatRupiah(fresh.balance)}\n`;
    response += `\nSalah? Balas *undo* ↩️`;

    await sock.sendMessage(from, { text: response });

  } else {
    await sock.sendMessage(from, {
      text: session.data.pocketId
        ? '❓ Balas *ya* untuk simpan, atau *batal*.'
        : '❓ Balas nama pocket (contoh: *cash*), atau *batal*.'
    });
  }
};

// Bot response handler wrapper
const handleIncomingMessage = async (sock, msg, body) => {
  const from = msg.key.remoteJid;
  const isGroup = from.endsWith('@g.us');
  const userId = from;

  // Skip group messages
  if (isGroup) return;

  // Get user session
  const session = getSession(userId);
  session.msgKey = msg.key;
  const text = body.toLowerCase().trim();

  // "batal" always works, in any flow
  if (session.step !== 'idle' && CANCEL_WORDS.includes(text)) {
    clearSession(userId);
    await sock.sendMessage(from, { text: '❌ Oke, dibatalkan.' });
    return;
  }

  // Admin: "daftar user", "setujui U002", "blokir U002", "buka blokir U002"
  const me = await getUserById(currentUserId());
  if (me?.role === 'admin') {
    if (/^(daftar|list) (user|akun|nomor)$/.test(text)) return sendUserList(sock, from);
    const adminCmd = text.match(/^(setujui|blokir|buka blokir)\s+(.+)$/);
    if (adminCmd) return handleAdminAction(sock, from, adminCmd[1], adminCmd[2]);
  }

  // Handle struk confirmation flow
  if (session.step === 'confirm_struk') {
    await handleStrukConfirmation(sock, from, userId, body, session);
    return;
  }

  // Handle confirmation flow (including "pocket belum ada, buat dulu?")
  if (['confirm', 'create_pocket_expense', 'create_pocket_income'].includes(session.step)) {
    await handleConfirmation(sock, from, userId, body, session);
    return;
  }

  // Typing a command in the middle of "koreksi" leaves that flow instead of trapping the user
  if ((session.step === 'select' && !/^\d+/.test(text)) || (session.step === 'edit' && text !== 'hapus' && parseCommand(body))) {
    clearSession(userId);
    return handleIncomingMessage(sock, msg, body);
  }

  // Handle koreksi flow
  if (session.step === 'select' || session.step === 'edit') {
    await handleKoreksiFlow(sock, from, userId, body, session);
    return;
  }

  // Handle pocket selection
  if (session.step === 'ask_pocket') {
    await handlePocketSelection(sock, from, userId, body, session, msg);
    return;
  }

  // Short exact commands ("undo", "saldo gopay", "rekap nov") skip Gemini; a longer message that only
  // happens to start with one ("Hari ini rame banget...") is a story and goes to Gemini below
  // "kirim rekap mingguan ke DAKA" / "... ke 0812xxxx": one report to another chat
  const sendTo = body.trim().match(/^kirim(?:kan)?\s+(?:rekap|laporan)(ku)?(?:\s+(?:mingguan|minggu ini|seminggu|7 hari))?\s+ke\s+(.+)$/i);
  if (sendTo) return sendWeeklyReportTo(sock, from, sendTo[2].trim(), Boolean(sendTo[1]), session);

  const rename = parseRename(body);
  const command = rename ? { command: 'rename_pocket', ...rename }
    : (!geminiEnabled() || body.trim().split(/\s+/).length <= 4) && parseCommand(body);
  if (command) {
    await handleCommand(sock, from, command, session);
    return;
  }

  // Parse message for transaction
  const pockets = await getAllPockets();
  const pocketNames = pockets.map(p => p.name);
  // Gemini reads every free-form message first; the regex parser is the fallback when Gemini is off, errors or hits its limit
  let parsed = null;
  // Setup pocket / koreksi saldo have a fixed shape: the regex handles them exactly, no need to spend Gemini quota
  const fixedShape = /^(setup pocket|buat pocket|tambah pocket|daftar pocket|add pocket|koreksi saldo|edit saldo|atur saldo|set saldo)\b/i.test(body.trim());
  const ai = fixedShape ? null : await understandText(body, pocketNames, await getSetting('last_pocket'));
  if (ai?.actions.length) {
    console.log(`🤖 Gemini: "${body}" ->`, JSON.stringify(ai.actions));
    // A date in the future or over a year ago is more likely a misread than real: ask instead of saving it
    const odd = ai.actions.filter(a => a.badDate);
    if (odd.length) {
      await sock.sendMessage(from, {
        text: `📅 Tanggal yang ini kayaknya salah (di masa depan atau lebih dari setahun lalu), jadi belum aku catat:\n\n${odd.map(a => `• ${a.note || a.type} ${short(a.amount)} (${a.badDate})`).join('\n')}\n\nKirim ulang item itu dengan tanggal yang benar ya.`
      });
    }
    const good = ai.actions.filter(a => !a.badDate);
    if (!good.length) return;
    parsed = good.length === 1 ? good[0] : good;
  } else if (ai?.reply) {
    await sock.sendMessage(from, { text: ai.reply });
    return;
  } else if (ai) {
    // Gemini read it and found no transaction ("harga cabe 80rb sekilo"): trust that, the regex would only guess
  } else {
    parsed = parseMessage(body, pocketNames);
  }

  if (!parsed) {
    await react(sock, session, '🤔');
    await sock.sendMessage(from, {
      text: pick(['🤔 Hmm, aku belum nangkep maksudnya.', '🤔 Maaf, yang ini aku belum paham.']) +
        '\n\nCoba gini: *makan 25rb cash*, *saldo*, atau *rekap*.\nKetik *help* buat lihat semua yang bisa aku lakukan.'
    });
    return;
  }

  // Several things in one chat ("makan 20k, kopi 10k cash" / "makan 23k cash; cek saldo")
  if (Array.isArray(parsed)) {
    await handleMultiple(sock, from, parsed, pockets, session);
    return;
  }

  await handleParsed(sock, from, parsed, pockets, session);
};

// Handle several parsed actions from one message (a list, or a long story with mixed types and pockets)
const handleMultiple = async (sock, from, actions, pockets, session) => {
  const commands = actions.filter(a => a.type === 'command');
  let txs = actions.filter(a => a.type !== 'command');

  for (const cmd of commands) await handleCommand(sock, from, cmd, session);

  // Koreksi saldo / setup pocket need their own confirmation
  const others = txs.filter(t => !['expense', 'income', 'transfer'].includes(t.type));
  if (others.length) {
    await sock.sendMessage(from, { text: `🙏 ${others.map(t => t.type.replace('_', ' ')).join(', ')} kirim terpisah ya biar bisa aku konfirmasi.` });
    txs = txs.filter(t => !others.includes(t));
  }
  if (txs.length === 0) return;
  if (txs.length === 1) return handleParsed(sock, from, txs[0], pockets, session);

  // An item without a pocket borrows one only when the chat names a single pocket ("makan 20k, kopi 10k cash");
  // with several pockets in play we ask instead of guessing.
  const named = [...new Set(txs.filter(t => t.type !== 'transfer' && t.pocket).map(t => t.pocket))];
  const sharedPocket = named.length === 1 ? named[0] : named.length === 0 ? await getSetting('last_pocket') : null;
  const items = [];
  const missing = [];
  for (const t of txs) {
    if (t.type === 'transfer') {
      const fromP = await getPocketByName(t.fromPocket || '');
      const toP = await getPocketByName(t.toPocket || '');
      if (fromP && toP && fromP.id !== toP.id) {
        items.push({ ...t, note: t.note || `${fromP.name} ke ${toP.name}`, fromPocketId: fromP.id, toPocketId: toP.id, fromName: fromP.name, toName: toP.name });
      } else missing.push(t);
      continue;
    }
    const pocket = await getPocketByName(t.pocket || sharedPocket || '');
    if (pocket) items.push({ ...t, pocketId: pocket.id, pocketName: pocket.name });
    else missing.push(t);
  }

  const describe = (t) => t.type === 'transfer'
    ? `🔄 transfer ${t.fromPocket || '?'} → ${t.toPocket || '?'} ${short(t.amount)}`
    : `${t.type === 'income' ? '💰' : categoryEmoji[t.category] || '💸'} ${t.note} ${short(t.amount)}`;

  if (items.length) {
    const ids = await executeAction('batch', { items });
    const lastNamed = [...items].reverse().find(i => i.pocketName);
    await remember(from, ids, lastNamed?.pocketName);

    const touched = [...new Set(items.flatMap(i => i.type === 'transfer' ? [i.fromName, i.toName] : [i.pocketName]))];
    const onePocket = touched.length === 1 ? touched[0].toUpperCase() : null;
    let response = onePocket
      ? pick([`✅ Sip, ${items.length} catatan masuk dari ${onePocket}!`, `✅ Beres! ${items.length} item dicatat dari ${onePocket}.`, `✅ Noted semua, ${items.length} item dari ${onePocket} 👌`]) + '\n\n'
      : pick([`✅ Beres! Aku catat ${items.length} transaksi:`, `✅ Siap, ${items.length} transaksi udah masuk:`]) + '\n\n';
    const line = (item) => describe(item) + (onePocket || item.type === 'transfer' ? '' : ` (${item.pocketName.toUpperCase()})`) + '\n';
    const spent = (list) => list.reduce((sum, i) => sum + (i.type === 'expense' ? i.amount : 0), 0);
    if (items.some(i => i.date)) {
      // A story over several days: group by day, oldest first, with what went out that day
      const today = dayjs().format('YYYY-MM-DD');
      const days = [...new Set(items.map(i => i.date || today))].sort();
      for (const day of days) {
        const list = items.filter(i => (i.date || today) === day);
        response += `📅 *${dayLabel(day)}*${spent(list) ? ` · keluar ${short(spent(list))}` : ''}\n${list.map(line).join('')}\n`;
      }
    } else {
      items.forEach(item => { response += line(item); });
    }
    const total = spent(items);
    if (total) response += `\nTotal keluar: *${formatRupiah(total)}*`;
    for (const name of touched) {
      const fresh = await getPocketByName(name);
      if (fresh) response += `\n💳 Sisa ${name.toUpperCase()}: ${formatRupiah(fresh.balance)}`;
    }
    response += `\n\nSalah? Balas *undo* ↩️`;
    await react(sock, session, '✅');
    await sock.sendMessage(from, { text: response });
  }

  if (!missing.length) return;

  // Expenses whose pocket is unclear: keep them and ask once which pocket paid
  if (missing.every(t => t.type === 'expense')) {
    let response = items.length
      ? `❓ Tinggal ${missing.length === 1 ? 'yang ini' : `${missing.length} ini`}, pocketnya belum jelas:\n\n`
      : pick(['📝 Oke, aku tangkep ada', '📝 Siap, ada']) + ` ${missing.length} item nih:\n\n`;
    missing.forEach(t => { response += describe(t) + '\n'; });
    if (!items.length) response += `\nTotal: *${formatRupiah(missing.reduce((sum, t) => sum + t.amount, 0))}*\n`;
    pockets = await getAllPockets();
    response += `\n❓ Bayar pakai pocket apa? Balas nama pocketnya ya (atau *batal*)\n${formatPocketList(pockets)}`;
    session.step = 'confirm_struk';
    session.data = { expenses: missing.map(t => ({ name: t.note, amount: t.amount, category: t.category, date: t.date })), pocketId: null };
    await sock.sendMessage(from, { text: response });
    await sendPoll(sock, from, 'Pakai pocket apa?', pockets.map(p => p.name));
    return;
  }

  let response = `❓ ${items.length ? 'Yang ini belum aku catat' : 'Belum aku catat'}, pocketnya belum jelas atau belum ada:\n\n`;
  missing.forEach(t => { response += describe(t) + (t.pocket ? ` (${t.pocket})` : '') + '\n'; });
  response += `\nKirim ulang dengan pocketnya ya, misal: *parkir 5rb cash*\n\n${formatPocketList(pockets)}`;
  await sock.sendMessage(from, { text: response });
};

// Handle one parsed action
const handleParsed = async (sock, from, parsed, pockets, session) => {
  if (parsed.type === 'command') {
    await handleCommand(sock, from, parsed, session);
    return;
  }

  if (parsed.type === 'setup_pocket') {
    const existing = await getPocketByName(parsed.name);
    if (existing) {
      await sock.sendMessage(from, {
        text: `❌ Pocket ${parsed.name.toUpperCase()} sudah ada.\nSaldo: ${formatRupiah(existing.balance)}`
      });
      return;
    }
    session.action = 'setup_pocket';
    session.data = parsed;
    await showConfirmation(sock, from, session);

  } else if (parsed.type === 'expense' || parsed.type === 'income') {
    // No pocket named: reuse the last pocket the user picked
    if (!parsed.pocket) {
      const last = await getSetting('last_pocket');
      if (last && pockets.some(p => p.name === last)) parsed = { ...parsed, pocket: last, autoPocket: true };
    }
  }

  if (parsed.type === 'expense') {
    if (!parsed.pocket) {
      let response = `📝 Terdeteksi: ${parsed.note} - ${formatRupiah(parsed.amount)}\n`;
      response += `📂 Kategori: ${categoryLabels[parsed.category] || parsed.category}\n\n`;
      response += `❓ Dari pocket mana?\n`;
      response += formatPocketList(pockets);
      response += pockets.length ? '\n\nBalas nama pocket (contoh: *cash*)' : 'Belum ada pocket. Balas nama pocket baru (contoh: *cash*)';

      session.step = 'ask_pocket';
      session.action = 'expense';
      session.data = parsed;
      await sock.sendMessage(from, { text: response });
      await sendPoll(sock, from, 'Pilih pocket', pockets.map(p => p.name));
      return;
    }

    // Let showConfirmation handle pocket creation if needed
    session.action = 'expense';
    session.data = { ...parsed, pocketId: null, category: parsed.category };
    await showConfirmation(sock, from, session);

  } else if (parsed.type === 'income') {
    if (!parsed.pocket) {
      let response = `📝 Terdeteksi pemasukan: ${parsed.note} - ${formatRupiah(parsed.amount)}\n`;
      response += `📂 Sumber: ${sumberLabels[parsed.sumber] || parsed.sumber}\n\n`;
      response += `❓ Ke pocket mana?\n`;
      response += formatPocketList(pockets);
      response += pockets.length ? '\n\nBalas nama pocket (contoh: *gopay*)' : 'Belum ada pocket. Balas nama pocket baru (contoh: *gopay*)';

      session.step = 'ask_pocket';
      session.action = 'income';
      session.data = parsed;
      await sock.sendMessage(from, { text: response });
      await sendPoll(sock, from, 'Pilih pocket', pockets.map(p => p.name));
      return;
    }

    const pocket = await getPocketByName(parsed.pocket);
    if (!pocket) {
      // Let showConfirmation handle pocket creation if needed
      session.action = 'income';
      session.data = { ...parsed, pocketId: null, sumber: parsed.sumber };
      await showConfirmation(sock, from, session);
      return;
    }

    session.action = 'income';
    session.data = { ...parsed, pocketId: pocket.id, sumber: parsed.sumber };
    await showConfirmation(sock, from, session);

  } else if (parsed.type === 'transfer') {
    const fromPocket = await getPocketByName(parsed.fromPocket);
    const toPocket = await getPocketByName(parsed.toPocket);

    if (!fromPocket || !toPocket) {
      await sock.sendMessage(from, {
        text: `❌ Pocket tidak ditemukan.\nDari: ${parsed.fromPocket} - Ke: ${parsed.toPocket}\nGunakan *cek saldo* untuk lihat daftar.`
      });
      return;
    }

    if (fromPocket.id === toPocket.id) {
      await sock.sendMessage(from, {
        text: '❌ Tidak bisa transfer ke pocket yang sama.'
      });
      return;
    }

    if (fromPocket.balance < parsed.amount) {
      await sock.sendMessage(from, {
        text: `❌ Saldo ${fromPocket.name.toUpperCase()} tidak cukup (${formatRupiah(fromPocket.balance)}).`
      });
      return;
    }

    session.action = 'transfer';
    session.data = { ...parsed, fromPocketId: fromPocket.id, toPocketId: toPocket.id };
    await showConfirmation(sock, from, session);

  } else if (parsed.type === 'adjustment') {
    const pocket = await getPocketByName(parsed.pocket);
    if (!pocket) {
      await sock.sendMessage(from, {
        text: `❌ Pocket "${parsed.pocket}" tidak ditemukan.`
      });
      return;
    }

    session.action = 'adjustment';
    session.data = { ...parsed, pocketId: pocket.id };
    await showConfirmation(sock, from, session);
  }
};

// ==================== HUMAN-LIKE SENDING ====================
// Fewer bot-like patterns = lower ban risk: every outgoing message waits in a per-chat queue,
// shows "typing" for a time that grows with its length (plus jitter), and chats never get bursts.
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const rand = (min, max) => min + Math.random() * (max - min);
const sendQueues = new Map();

// About 30-40 chars per second, capped so long reports don't take minutes
const typingMs = (content) => {
  const text = content.text || content.caption || content.poll?.name || '';
  return Math.min(1200 + text.length * 30, 8000) * rand(0.8, 1.25);
};

const humanize = (sock) => {
  const rawSend = sock.sendMessage.bind(sock);
  sock.sendMessage = (jid, content, options) => {
    const job = async () => {
      if (content.react) {
        await sleep(rand(400, 1200));
      } else {
        await sock.sendPresenceUpdate('composing', jid).catch(() => {});
        await sleep(typingMs(content));
        await sock.sendPresenceUpdate('paused', jid).catch(() => {});
      }
      const sent = await rawSend(jid, content, options);
      await sleep(rand(300, 800)); // small gap before the next message in this chat
      return sent;
    };
    const next = (sendQueues.get(jid) || Promise.resolve()).catch(() => {}).then(job);
    sendQueues.set(jid, next);
    next.finally(() => { if (sendQueues.get(jid) === next) sendQueues.delete(jid); }).catch(() => {});
    return next;
  };
};

// Only answer real one-to-one chats: no groups, status, broadcast lists or channels
const isPrivateChat = (jid = '') => !jid.endsWith('@g.us') && !jid.endsWith('@broadcast') && !jid.endsWith('@newsletter');

// Main function with auto-reconnect
async function startBot(retryCount = 0) {
  console.log(`🚀 Starting WhatsApp Expense Bot (Baileys)... ${retryCount > 0 ? `(Retry #${retryCount})` : ''}`);

  const { state, saveCreds } = await useMultiFileAuthState('./.baileys_auth');

  // Get latest version for better compatibility
  const { version, isLatest } = await fetchLatestBaileysVersion();
  console.log(`📦 Using Baileys version: ${version.join('.')} (latest: ${isLatest})`);

  const sock = makeWASocket({
    auth: state,
    printQRInTerminal: false,
    browser: Browsers.ubuntu('Chrome'),
    qrTimeout: 60000,
    connectTimeoutMs: 60000,
    defaultQueryTimeoutMs: 60000,
    keepAliveIntervalMs: 10000,
    markOnlineOnConnect: false, // stay 'offline' like a phone in a pocket; also keeps notifications on the phone
    syncFullHistory: false,
    maxMsgRetryCount: 5,
    // Retry options
    retryRequestDelayMs: 500,
    maxRetries: 10,
    // Better connection stability
    fireInitQueries: true,
    generateHighQualityLinkPreview: false,
    transactionOpts: {
      maxCommitRetries: 10,
      delayBetweenTriesMs: 500
    },
    // Important: handle offline messages
    shouldIgnoreJid: (jid) => !isPrivateChat(jid),
    // Lets WhatsApp re-send our polls if a phone asks for them again
    getMessage: async (key) => polls.get(key.id),
    // Skip offline messages initially
    ignoreOfflineMessages: true
  });

  sock.ev.on('creds.update', saveCreds);
  humanize(sock);

  let isConnected = false;
  let isLoggedIn = false;

  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (connection === 'connecting') status.state = 'connecting';
    if (qr) {
      status.state = 'qr';
      status.qr = qr;
      console.log('\n📱 Scan QR Code ini dengan WhatsApp Anda (atau buka http://localhost:3000):\n');
      qrcode.generate(qr, { small: true });
      console.log('\nAtau buka link ini di browser: https://web.whatsapp.com');
    }

    if (connection === 'open') {
      retryCount = 0;
      currentSock = sock;
      status.state = 'online';
      status.qr = null;
      status.connectedAt = new Date().toISOString();
      isConnected = true;
      isLoggedIn = true;
      console.log('✅ Bot siap! Menunggu pesan...');
      if (testRecapTarget) sendTestRecaps(sock, testRecapTarget);
    }

    if (connection === 'close') {
      isConnected = false;
      status.state = 'offline';
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      // 401 logged out, 403 blocked/restricted, 440 opened elsewhere: retrying only looks more like a bot
      const fatal = [DisconnectReason.loggedOut, DisconnectReason.forbidden, DisconnectReason.connectionReplaced].includes(statusCode);

      console.log(`❌ Koneksi tertutup (code: ${statusCode}), reconnect: ${!fatal}`);

      if (!fatal) {
        // WhatsApp asks for a quick restart right after scanning the QR; otherwise back off 5s, 10s, 20s... up to 5 min
        const delayMs = statusCode === DisconnectReason.restartRequired
          ? 2000
          : Math.min(5000 * 2 ** retryCount, 5 * 60 * 1000) * rand(0.8, 1.2);
        console.log(`⏳ Reconnect dalam ${Math.round(delayMs / 1000)} detik...`);
        setTimeout(() => startBot(retryCount + 1), delayMs);
      } else {
        isLoggedIn = false;
        status.state = 'logged_out';
        console.log(statusCode === DisconnectReason.loggedOut
          ? '🔒 Logged out, hapus folder .baileys_auth untuk scan ulang'
          : statusCode === DisconnectReason.forbidden
            ? '⛔ Nomor dibatasi/diblokir WhatsApp (403). Bot berhenti. Jangan dijalankan lagi sampai pembatasan selesai.'
            : '📱 WhatsApp dibuka di tempat lain (440). Bot berhenti supaya tidak rebutan sesi. Jalankan ulang kalau perlu.');
      }
    }
  });

  // Handle stream errors
  sock.ev.on('connection.update', (update) => {
    if (update.connection === 'connecting') {
      console.log('🔄 Menghubungkan...');
    }
  });

  // Handle errors
  sock.ws.on('error', (err) => {
    console.error('❌ WebSocket error:', err.message);
  });

  // Handle messages
  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    for (const msg of messages) {
      // The admin's hand-typed "$$$" greeting from the bot's phone (may arrive as 'append', not 'notify')
      if (msg.key.fromMe && msg.message && isPrivateChat(msg.key.remoteJid)) {
        await handleAdminGreeting(sock, msg).catch(error => console.error('Sapaan admin gagal dibaca:', error.message));
        continue;
      }
      if (!msg.message || !isPrivateChat(msg.key.remoteJid)) continue;
      if (!(await firstSeen(msg.key.id))) continue; // delivered again after a restart: already handled
      // Sent while the bot was off: WhatsApp delivers it on reconnect as 'append'. Recorded quietly, one summary per chat.
      if (type === 'append') { queueBacklog(sock, msg); continue; }
      if (type !== 'notify') continue;

      // A tap on one of our polls: decrypt the vote and handle it as if the option was typed
      if (msg.message.pollUpdateMessage) {
        const choice = readPollVote(sock, msg);
        if (choice) await safeHandle(sock, msg, () => handleIncomingMessage(sock, msg, choice));
        continue;
      }

      if (msg.message.audioMessage) {
        await safeHandle(sock, msg, () => handleVoiceMessage(sock, msg));
        continue;
      }

      // Get text from message (text, image caption, document caption)
      let body = '';
      let isImage = false;

      if (msg.message.conversation) {
        body = msg.message.conversation;
      } else if (msg.message.extendedTextMessage?.text) {
        body = msg.message.extendedTextMessage.text;
      } else if (msg.message.imageMessage) {
        isImage = true;
        body = msg.message.imageMessage.caption || '';
      } else if (msg.message.documentMessage) {
        isImage = true;
        body = msg.message.documentMessage.caption || '';
      } else {
        continue; // Skip unsupported messages
      }

      console.log(`📨 Pesan masuk: ${body.slice(0, 60)}${isImage ? ' [GAMBAR]' : ''}`);

      await safeHandle(sock, msg, () => isImage
        ? handleImageMessage(sock, msg, body)
        : handleIncomingMessage(sock, msg, body));
    }
  });
}

let currentSock = null;

const textOf = (msg) => (msg.message?.conversation || msg.message?.extendedTextMessage?.text || '').trim();
// Phone number when WhatsApp gives one (chats may only have a private @lid id)
// Phone number of the sender. A hidden-id (@lid) chat without remoteJidAlt is looked up in Baileys' own lid->phone table.
const phoneOf = async (sock, msg) => {
  let pn = [msg.key.remoteJidAlt, msg.key.remoteJid].find(j => j?.endsWith('@s.whatsapp.net'));
  if (!pn && msg.key.remoteJid?.endsWith('@lid')) {
    pn = await sock.signalRepository?.lidMapping?.getPNForLID(msg.key.remoteJid).catch(() => null);
  }
  return pn ? pn.split('@')[0].split(':')[0] : null;
};

// Anti-ban verification: a number the bot doesn't serve gets no reply, no typing and no blue ticks.
// Only "#menyala babiku$" registers it (pending, silent) -> admin approves on localhost (approved, silent)
// -> admin greets it by hand from the bot's phone with a "$$$..." message (active) -> its next message is its nickname.
const ACTIVATION_KEYWORD = '#menyala babiku$';
const isActivation = (text) => text.toLowerCase().replace(/\s+/g, ' ').trim() === ACTIVATION_KEYWORD;
const ADMIN_GREETING = '$$$';

// The account behind a chat: by chat id, else by phone (seeded numbers / a chat that switched to a hidden @lid id)
const findChatUser = async (sock, msg) => {
  const jid = msg.key.remoteJid;
  const phone = await phoneOf(sock, msg);
  let user = await getUserByJid(jid);
  if (!user && phone) {
    user = (await getUsers()).find(u => u.phone === phone && u.jid !== jid) || null;
    if (user) user = await setUserJid(user.id, jid);
  }
  return { user, phone };
};

// One message per chat at a time, in arrival order: "bakso 15rb" then "cash" must not race or swap
const chatQueues = new Map();
const safeHandle = (sock, msg, work) => {
  const jid = msg.key.remoteJid;
  const next = (chatQueues.get(jid) || Promise.resolve()).then(() => handleOne(sock, msg, work));
  chatQueues.set(jid, next);
  next.finally(() => { if (chatQueues.get(jid) === next) chatQueues.delete(jid); });
  return next;
};

// Account check, then (active users only) read receipt, typing, status page counters and one shared error reply
const handleOne = async (sock, msg, work) => {
  const jid = msg.key.remoteJid;
  if (!isPrivateChat(jid)) return;
  let user = null;
  try {
    const found = await findChatUser(sock, msg);
    user = found.user;
    if (!user) {
      if (!isActivation(textOf(msg))) return; // ordinary chat from a stranger: the human answers, the bot stays out
      user = await createUser(jid, msg.pushName, found.phone);
      console.log(`🔑 Kata kunci aktivasi dari ${userCode(user)} ${msg.pushName || ''} ${found.phone || '(nomor HP tidak kebaca, id ' + jid + ')'}: setujui di halaman status`);
      return;
    }
    await touchUser(user.id, msg.pushName, found.phone);
    if (user.status !== 'active') return; // pending / approved (waiting for the admin's greeting) / blocked: silent
    // Read it first (blue ticks), then a short "reading" pause; typing is shown by sendMessage itself
    await sock.readMessages([msg.key]).catch(() => {});
    await sleep(rand(800, 2500));
    if (!user.name) await askNickname(sock, user, textOf(msg));
    else await asUser(user.id, work);
    status.lastMessageAt = new Date().toISOString();
    status.messagesHandled++;
  } catch (error) {
    console.error('❌ Error handling message:', error);
    if (user?.status !== 'active') return;
    try {
      await sock.sendMessage(jid, { text: '😵 Ups, ada yang error di aku. Coba kirim lagi ya.' });
    } catch (sendErr) {
      console.error('❌ Failed to send error message:', sendErr);
    }
  }
};

// ==================== MESSAGES THAT WAITED WHILE THE BOT WAS OFF ====================
// Each is handled like a live one (same accounts rules, dated the day it was sent), but the replies are collected
// instead of sent, and each chat gets one summary a little after its last waiting message.
const backlog = new Map(); // chat id -> { items: [], timer }
let backlogChain = Promise.resolve(); // strictly one at a time, in arrival order
const BACKLOG_QUIET_MS = 20000;
const queueBacklog = (sock, msg) => {
  backlogChain = backlogChain.then(() => handleBacklogMessage(sock, msg)).catch(error => console.error('❌ Pesan tertunda gagal:', error));
  return backlogChain;
};

const handleBacklogMessage = async (sock, msg) => {
  const jid = msg.key.remoteJid;
  const m = msg.message;
  const text = (textOf(msg) || m.imageMessage?.caption || m.documentMessage?.caption || '').trim();
  const { user, phone } = await findChatUser(sock, msg);
  if (!user) {
    if (!isActivation(text)) return;
    const created = await createUser(jid, msg.pushName, phone);
    console.log(`🔑 Kata kunci aktivasi (saat bot off) dari ${userCode(created)} ${msg.pushName || ''}: setujui di halaman status`);
    return;
  }
  await touchUser(user.id, msg.pushName, phone);
  if (user.status !== 'active') return;

  const sentAt = Number(msg.messageTimestamp) * 1000 || Date.now();
  const entry = backlog.get(jid) || { items: [] };
  backlog.set(jid, entry);
  const item = { sentAt, text, replies: [] };
  entry.items.push(item);
  if (m.imageMessage || m.documentMessage || m.audioMessage || !text) {
    item.replies.push('📎 Foto/voice note belum aku proses. Kirim ulang ya.');
  } else {
    // Same handler as live chat, with a socket that collects replies instead of sending them
    const quiet = {
      ...sock,
      readMessages: async () => {},
      sendPresenceUpdate: async () => {},
      sendMessage: async (to, content) => {
        if (content.text || content.caption) item.replies.push(content.text || content.caption);
        if (content.poll) item.replies.push(`❓ ${content.poll.name}`);
        return { key: { id: `backlog-${Math.random()}` }, message: {} };
      }
    };
    if (!user.name) await askNickname(quiet, user, text);
    else await asUser(user.id, () => handleIncomingMessage(quiet, msg, text), sentAt);
    // A question the user never saw can't be answered by their next waiting message: drop it
    if (getSession(jid).step !== 'idle') {
      clearSession(jid);
      item.unfinished = true;
    }
  }
  clearTimeout(entry.timer);
  entry.timer = setTimeout(() => sendBacklogSummary(jid).catch(error => console.error('❌ Ringkasan pesan tertunda gagal:', error)), BACKLOG_QUIET_MS);
};

const backlogSummary = (items) => {
  let text = `🙏 Maaf, tadi aku lagi off. Ini ${items.length} pesanmu yang baru aku proses:\n\n`;
  for (const item of items) {
    const sent = dayjs(item.sentAt);
    const old = dayjs().diff(sent, 'day') >= 3;
    text += `🕒 *${dayLabel(sent.format('YYYY-MM-DD'))} ${sent.format('HH:mm')}*${old ? ' ⚠️ sudah lebih dari 3 hari, cek lagi ya' : ''}\n`;
    if (item.text) text += `💬 _${item.text.replace(/\s+/g, ' ').slice(0, 80)}${item.text.length > 80 ? '…' : ''}_\n`;
    const reply = item.replies.join('\n').split('\n').filter(l => !/undo/i.test(l)).join('\n').trim();
    text += `${reply.slice(0, 600)}${reply.length > 600 ? '…' : ''}\n`;
    if (item.unfinished) text += '⚠️ Yang ini belum tercatat karena aku perlu tanya dulu. Kirim ulang ya, sekalian sebut pocketnya.\n';
    text += '\n';
  }
  return text + 'Ada yang salah? Balas *undo* untuk batalin yang terakhir, atau *koreksi* untuk pilih yang mau diubah.';
};

const sendBacklogSummary = async (jid) => {
  const entry = backlog.get(jid);
  backlog.delete(jid);
  if (!entry?.items.length) return;
  await sleep(rand(2000, 15000)); // chats don't all get their summary at the same second
  await (currentSock || {}).sendMessage?.(jid, { text: backlogSummary(entry.items) });
  status.lastMessageAt = new Date().toISOString();
  status.messagesHandled += entry.items.length;
};

// The admin typed "$$$..." by hand from the bot's own phone to an approved number: that number is now served
const handleAdminGreeting = async (sock, msg) => {
  if (!textOf(msg).startsWith(ADMIN_GREETING)) return;
  const { user } = await findChatUser(sock, msg);
  if (user?.status !== 'approved') return;
  await setUserStatus(user.id, 'active');
  console.log(`👋 Admin sudah menyapa ${userCode(user)} ${displayName(user)}: akun aktif, pesan berikutnya jadi nama panggilannya`);
};

// Decrypt a vote on one of our polls; returns the chosen option text or null
const readPollVote = (sock, msg) => {
  const update = msg.message.pollUpdateMessage;
  const pollMsg = polls.get(update.pollCreationMessageKey?.id);
  if (!pollMsg) return null;
  const pollEncKey = pollMsg.messageContextInfo?.messageSecret;
  const options = (pollMsg.pollCreationMessage || pollMsg.pollCreationMessageV3 || pollMsg.pollCreationMessageV2)?.options || [];
  // WhatsApp may address us/the voter by phone jid or by LID; try every combination
  const me = [sock.user?.id, sock.user?.lid].filter(Boolean).map(j => jidNormalizedUser(j));
  const voter = [msg.key.remoteJidAlt, msg.key.remoteJid, msg.key.participantAlt, msg.key.participant].filter(Boolean).map(j => jidNormalizedUser(j));
  for (const pollCreatorJid of me) {
    for (const voterJid of voter) {
      try {
        const vote = decryptPollVote(update.vote, { pollEncKey, pollCreatorJid, pollMsgId: update.pollCreationMessageKey.id, voterJid });
        const hash = vote.selectedOptions?.[0] && Buffer.from(vote.selectedOptions[0]).toString('hex');
        if (!hash) return null; // vote removed
        const chosen = options.find(o => createHash('sha256').update(o.optionName).digest('hex') === hash);
        return chosen?.optionName ?? null;
      } catch { /* wrong jid combination, try the next */ }
    }
  }
  console.error('Vote poll tidak bisa dibaca');
  return null;
};

// Voice note -> Gemini transcript -> handled like a typed message
const handleVoiceMessage = async (sock, msg) => {
  const jid = msg.key.remoteJid;
  if (!geminiEnabled()) {
    await sock.sendMessage(jid, { text: '🎤 Voice note butuh AI Gemini, dan belum diatur. Lihat bagian "Gemini" di README ya. Sementara ketik saja dulu 🙏' });
    return;
  }
  await react(sock, { msgKey: msg.key }, '🎧');
  const buffer = await downloadMediaMessage(msg, 'buffer', {}, { reuploadRequest: sock.updateMediaMessage });
  const pockets = await getAllPockets();
  const heard = await transcribeVoice(buffer, msg.message.audioMessage.mimetype || 'audio/ogg', pockets.map(p => p.name));
  if (!heard) {
    await sock.sendMessage(jid, { text: '🎤 Maaf, suaranya belum bisa aku tangkap. Coba ulangi atau ketik saja ya.' });
    return;
  }
  await sock.sendMessage(jid, { text: `🎤 _"${heard.transcript}"_` });
  if (heard.command) await handleIncomingMessage(sock, msg, heard.command);
};

// ==================== BUDGET ====================

const handleBudget = async (sock, from, args) => {
  const words = args.split(/\s+/).filter(Boolean);
  const categories = Object.keys(categoryLabels);
  const toCategory = (word) => categories.find(c => c.startsWith(word)) || detectCategory(word);

  if (words[0] === 'hapus' && words[1]) {
    const category = toCategory(words[1]);
    await deleteBudget(category);
    await sock.sendMessage(from, { text: `🗑 Budget ${category} dihapus.` });
    return;
  }

  if (words.length >= 2) {
    const amount = parseAmount(words.slice(1).join(' '));
    const category = toCategory(words[0]);
    if (!amount) {
      await sock.sendMessage(from, { text: '❓ Contoh: *budget makan 1.5jt*' });
      return;
    }
    await setBudget(category, amount);
    await sock.sendMessage(from, { text: `🎯 Budget ${categoryLabels[category]} bulan ini: *${formatRupiah(amount)}*.\nAku kasih tahu kalau sudah 80% dan kalau habis ya.${await budgetLine(category)}` });
    return;
  }

  const budgets = await getBudgets();
  if (budgets.length === 0) {
    await sock.sendMessage(from, { text: '🎯 Belum ada budget.\nContoh: *budget makan 1.5jt*, *budget transport 500rb*\nKategori: ' + categories.join(', ') });
    return;
  }
  const spent = await getExpenseByCategory(dayjs().startOf('month').format('YYYY-MM-DD'), dayjs().endOf('month').format('YYYY-MM-DD'));
  let response = `🎯 *Budget bulan ini*\n\n`;
  for (const b of budgets) {
    const used = spent.find(c => c.category === b.category)?.total || 0;
    const pct = Math.round(used / b.amount * 100);
    response += `${categoryLabels[b.category] || b.category}\n${bar(pct)} ${pct}%  (${short(used)}/${short(b.amount)})${pct >= 100 ? ' 🚨' : pct >= 80 ? ' ⚠️' : ''}\n\n`;
  }
  response += '_Ubah: budget makan 2jt · Hapus: budget hapus makan_';
  await sock.sendMessage(from, { text: response });
};

// ==================== REMINDERS & REPORTS ====================

// Weekly report text: last week vs the week before, top categories, budgets
// rolling: the 7 days up to today (for "kirim rekap mingguan"), otherwise last Monday-Sunday
const weeklyReport = async (today = dayjs(), { rolling = false } = {}) => {
  const thisMonday = today.subtract((today.day() + 6) % 7, 'day').startOf('day');
  const start = rolling ? today.subtract(6, 'day').startOf('day') : thisMonday.subtract(7, 'day');
  const end = rolling ? today : thisMonday.subtract(1, 'day');
  const prevStart = start.subtract(7, 'day'), prevEnd = start.subtract(1, 'day');
  const fmt = d => d.format('YYYY-MM-DD');
  const cats = await getExpenseByCategory(fmt(start), fmt(end));
  const prev = await getExpenseByCategory(fmt(prevStart), fmt(prevEnd));
  const total = cats.reduce((s, c) => s + c.total, 0);
  const prevTotal = prev.reduce((s, c) => s + c.total, 0);

  const label = rolling ? '7 hari terakhir' : 'minggu lalu';
  let text = `📅 *Laporan ${label}* (${start.format('D/M')} - ${end.format('D/M')})\n\n`;
  if (total === 0) return text + `${rolling ? 'Seminggu ini' : 'Minggu lalu'} tidak ada pengeluaran tercatat. Hemat banget, atau lupa nyatat? 😄`;
  text += `💸 Total keluar: *${formatRupiah(total)}*`;
  if (prevTotal > 0) {
    const change = Math.round((total - prevTotal) / prevTotal * 100);
    text += change > 0 ? `\n📈 Naik ${change}% dari minggu sebelumnya` : change < 0 ? `\n📉 Turun ${-change}% dari minggu sebelumnya, mantap! 🎉` : '\n➡️ Sama dengan minggu sebelumnya';
  }
  text += '\n\n*Paling banyak:*\n';
  for (const c of cats.slice(0, 3)) {
    const before = prev.find(p => p.category === c.category)?.total || 0;
    const note = before > 0 && c.total > before * 1.3 ? ` (naik dari ${short(before)} 👀)` : '';
    text += `${categoryLabels[c.category] || c.category}: ${short(c.total)}${note}\n`;
  }
  return text;
};

// "kirim rekapku ke X": my own 7-day report goes to X (a user of the bot, or any WhatsApp number).
// "kirim rekap ke X": X's own report goes to X; only the admin may do that.
const sendWeeklyReportTo = async (sock, from, target, mine, session) => {
  const me = await getUserById(currentUserId());
  if (!mine && me.role !== 'admin') {
    await sock.sendMessage(from, { text: `🙏 Kamu cuma bisa kirim rekapmu sendiri. Coba: *kirim rekapku ke ${target}*` });
    return;
  }

  let user = null; // the bot user the target is, if any
  let jid = null;
  const digits = target.replace(/[^\d]/g, '');
  if (digits.length >= 9 && /^[\d\s+\-()]+$/.test(target)) {
    const phone = digits.replace(/^0/, '62');
    // Only numbers already served by the bot: it never starts a chat with a stranger (anti-ban)
    user = (await getUsers()).find(u => u.phone === phone && u.status === 'active') || null;
    jid = user?.jid || null;
    if (!jid) {
      await sock.sendMessage(from, { text: `❓ Nomor ${target} belum aktif di bot, jadi aku nggak bisa kirim ke sana. Rekap cuma bisa dikirim ke sesama pengguna bot.` });
      return;
    }
  } else {
    const found = (await findUsers(target)).filter(u => u.jid && u.status === 'active');
    if (found.length !== 1) {
      await sock.sendMessage(from, {
        text: found.length
          ? `❓ Ada ${found.length} akun bernama ${target}. Pakai kodenya ya (ketik *daftar user*), atau nomornya.`
          : `❓ Aku belum kenal ${target}. Pakai nomornya ya, misal: *kirim rekapku ke 08123456789*`
      });
      return;
    }
    user = found[0];
    jid = user.jid;
  }

  if (!mine && user?.status !== 'active') {
    await sock.sendMessage(from, { text: `❓ ${target} belum punya akun aktif, jadi belum ada rekapnya.` });
    return;
  }
  const owner = mine ? me : user;
  const report = await asUser(owner.id, () => weeklyReport(dayjs(), { rolling: true }));
  const text = mine && jid !== from ? `📊 Rekap dari *${me.name || me.wa_name || userCode(me)}*\n\n${report}` : report;
  await sock.sendMessage(jid, { text });
  if (jid === from) return;
  await react(sock, session, '📤');
  await sock.sendMessage(from, { text: `📤 Sip, rekap 7 hari terakhir ${mine ? 'kamu' : `milik ${user.name || target}`} udah aku kirim ke ${user?.name || target}.` });
};

// ==================== ACCOUNTS ====================

const displayName = (u) => u.name || u.wa_name || userCode(u);
const describeUser = (u) => `${userCode(u)} *${displayName(u)}*${u.wa_name && u.wa_name !== u.name ? ` (${u.wa_name})` : ''}${u.phone ? ` +${u.phone}` : ''}`;

const sendUserList = async (sock, from) => {
  const users = await getUsers();
  const label = { pending: '⏳ Menunggu persetujuan', approved: '👋 Menunggu sapaan $$$', active: '✅ Aktif', blocked: '⛔ Diblokir' };
  let text = '👥 *Akun bot*\n\n';
  for (const u of users) text += `${label[u.status] || u.status} · ${describeUser(u)}${u.role === 'admin' ? ' 👑' : ''}\n`;
  text += '\nBalas *setujui U002*, *blokir U002*, atau *buka blokir U002*.';
  await sock.sendMessage(from, { text });
};

// Approve / block / unblock, from WhatsApp ("setujui U002") or from the status page.
// Approving never messages the number: the admin greets it by hand with "$$$..." first (anti-ban).
const changeUserStatus = async (sock, user, action) => {
  if (!user || user.role === 'admin') return null;
  const status = action === 'blokir' ? 'blocked' : (action === 'buka blokir' && user.name) ? 'active' : 'approved';
  if (action === 'setujui' && user.status === 'active') return user;
  await setUserStatus(user.id, status);
  return getUserById(user.id);
};

const handleAdminAction = async (sock, from, action, target) => {
  const found = await findUsers(target);
  if (found.length !== 1) {
    await sock.sendMessage(from, { text: found.length ? `❓ Ada ${found.length} akun bernama ${target}, pakai kodenya ya (ketik *daftar user*).` : `❓ Akun ${target} nggak ketemu. Ketik *daftar user* buat lihat kodenya.` });
    return;
  }
  const user = await changeUserStatus(sock, found[0], action);
  await sock.sendMessage(from, {
    text: !user ? '🙏 Akun admin nggak bisa diubah dari sini.'
      : user.status === 'blocked' ? `⛔ ${describeUser(user)} sekarang diblokir.`
      : user.status === 'approved' ? `✅ ${describeUser(user)} disetujui. Sekarang sapa dia manual dari HP bot, awali pesannya dengan *$$$*. Setelah itu bot mulai membalas.`
      : `✅ ${describeUser(user)} sekarang aktif.`
  });
};

// Status page buttons land here
status.onUserAction = async (id, action) => {
  const user = await getUserById(id);
  if (!user) return { error: 'Akun tidak ditemukan' };
  if (action === 'owner') {
    const owner = await linkOwner(id);
    if (owner?.jid && currentSock) {
      await currentSock.sendMessage(owner.jid, { text: `👑 Nomor ini sekarang terhubung ke akun pemilik (${userCode(owner)}). Semua catatan lamamu ada di sini. Ketik *saldo* buat cek.` });
    }
    return { ok: Boolean(owner) };
  }
  const map = { approve: 'setujui', block: 'blokir', unblock: 'buka blokir' };
  if (!map[action]) return { error: 'Aksi tidak dikenal' };
  return { ok: Boolean(await changeUserStatus(currentSock, user, map[action])) };
};

// First message after the admin's greeting is the nickname
const askNickname = async (sock, user, text) => {
  const name = text.replace(/[*_~`]/g, '').replace(/\s+/g, ' ').trim();
  if (!name || name.length > 30 || name.split(' ').length > 4 || /\d/.test(name)) {
    await sock.sendMessage(user.jid, { text: '🙂 Tulis nama panggilanmu aja ya (maksimal 4 kata), misal *Daka*.' });
    return;
  }
  await setUserName(user.id, name);
  await sock.sendMessage(user.jid, {
    text: `Salam kenal, *${name}*! 🙌 Sekarang kamu bisa mulai nyatat.\n\nCoba: *setup pocket cash 100rb*, lalu *makan siang 25rb cash*.\nKetik *help* buat lihat semua fitur.`
  });
};

const sentToday = new Set();
const runOnce = async (key, job) => {
  if (sentToday.has(key)) return;
  sentToday.add(key);
  await sleep(rand(0, 3 * 60 * 1000)); // not exactly on the minute every day
  try { await job(); } catch (error) { console.error('Pengingat gagal:', error.message); }
};

// Scheduled messages: one active user at a time, each with their own data, with a pause between chats
const forEachUser = async (job) => {
  for (const user of await getActiveUsers()) {
    if (!isPrivateChat(user.jid)) continue;
    try { await asUser(user.id, () => job(user)); } catch (error) { console.error(`Pesan terjadwal gagal (${userCode(user)}):`, error.message); }
    await sleep(rand(5000, 15000));
  }
};

// Checked every minute: 21:00 daily nudge/summary, Monday 08:00 weekly report, 1st 08:00 monthly rekap
setInterval(async () => {
  if (!currentSock || status.state !== 'online') return;
  const now = dayjs();
  const hm = now.format('HH:mm'), day = now.format('YYYY-MM-DD');

  if (hm === (process.env.REMINDER_TIME || '21:00')) {
    await runOnce(`daily-${day}`, () => forEachUser(async (user) => {
      const today = await getTodaySummary();
      await currentSock.sendMessage(user.jid, { text: today.expenseCount === 0
        ? pick(['🌙 Hari ini belum ada catatan pengeluaran. Ada jajan atau bayar sesuatu? Ketik aja, misal *makan 25rb*.', '🌙 Psst, hari ini belum nyatat apa-apa nih. Ada yang kelewat?'])
        : `🌙 Rekap hari ini: keluar *${formatRupiah(today.totalExpense)}* dari ${today.expenseCount} transaksi. Ketik *hari* untuk detailnya.` });
    }));
  }
  if (hm === '08:00' && now.day() === 1) {
    await runOnce(`weekly-${day}`, () => forEachUser(async (user) => currentSock.sendMessage(user.jid, { text: await weeklyReport(now) })));
  }
  if (hm === '08:00' && now.date() === 1) {
    await runOnce(`monthly-${day}`, () => forEachUser(async (user) => {
      const last = now.subtract(1, 'month');
      await currentSock.sendMessage(user.jid, { text: '🗓 Bulan baru! Ini rekap bulan lalu:' });
      await handleCommand(currentSock, user.jid, { command: 'rekap', args: `${last.month() + 1} ${last.year()}` }, getSession(user.jid));
    }));
  }
  if (sentToday.size > 50) sentToday.clear();
}, 60 * 1000);

// ==================== TEST RUN ====================
// node src/index.js --kirim-tes-rekap 08xxxx : connect, send every recap feature to that registered number once, then quit.
const testArg = process.argv.indexOf('--kirim-tes-rekap');
const testRecapTarget = testArg > 0 ? process.argv[testArg + 1] : null;

const sendTestRecaps = async (sock, target) => {
  const phone = String(target).replace(/\D/g, '').replace(/^0/, '62');
  const user = (await getUsers()).find(u => u.phone === phone);
  if (!user?.jid || user.status !== 'active') {
    console.error(`❌ Tes rekap: nomor ${target} belum terdaftar/aktif di database.`);
    process.exit(1);
  }
  const jid = user.jid, session = getSession(jid);
  const steps = [
    ['intro', () => sock.sendMessage(jid, { text: `🧪 *Tes otomatis fitur rekap* untuk ${displayName(user)}.\nBerikut semua rekap dari data kamu, satu per satu.` })],
    ['saldo', () => handleCommand(sock, jid, { command: 'cek_saldo', pocket: null }, session)],
    ['saldo 1 pocket', () => handleCommand(sock, jid, { command: 'cek_saldo', pocket: 'uang makan' }, session)],
    ['hari ini', () => handleCommand(sock, jid, { command: 'today' }, session)],
    ['7 hari terakhir', async () => sock.sendMessage(jid, { text: await weeklyReport(dayjs(), { rolling: true }) })],
    ['laporan Senin', async () => sock.sendMessage(jid, { text: await weeklyReport(dayjs()) })],
    ['rekap bulan ini', () => handleCommand(sock, jid, { command: 'rekap', args: '' }, session)],
    ['rekap bulan lalu', () => handleCommand(sock, jid, { command: 'rekap', args: `${dayjs().subtract(1, 'month').month() + 1} ${dayjs().subtract(1, 'month').year()}` }, session)],
    ['budget', () => handleCommand(sock, jid, { command: 'budget', args: '' }, session)]
  ];
  console.log(`🧪 Tes rekap ke ${userCode(user)} ${displayName(user)} (${steps.length} pesan)`);
  for (const [name, run] of steps) {
    try {
      await asUser(user.id, run);
      console.log(`🧪 ✅ ${name}`);
    } catch (error) {
      console.error(`🧪 ❌ ${name}: ${error.message}`);
    }
    await sleep(rand(3000, 6000));
  }
  console.log('🧪 Tes rekap selesai, bot dimatikan.');
  setTimeout(() => process.exit(0), 3000);
};

// Tests import this file with BOT_NO_START=1 to drive handleIncomingMessage without WhatsApp
if (!process.env.BOT_NO_START) {
  console.log('\n⏳ Menunggu QR Code...');
  await startBot();
}
export { handleIncomingMessage, safeHandle, sendTestRecaps, handleAdminGreeting, queueBacklog, backlog, backlogSummary };