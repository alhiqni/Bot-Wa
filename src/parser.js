// Parser for expense, income, transfer, adjustment messages
// Supports various formats with pocket detection
// Now supports multiple commands split by ; , lalu, then, dan

// Category keywords for expenses
const categoryKeywords = {
  makanan: ['makan', 'minum', 'ngopi', 'sarapan', 'bakso', 'mie', 'sate', 'ayam', 'gorengan', 'martabak', 'roti', 'jus', 'boba', 'gofood', 'grabfood', 'kopi', 'teh', 'nasi', 'lauk', 'snack', 'jajan', 'warung', 'resto', 'restoran', 'kafe', 'coffee', 'mkn', 'batagor', 'siomay', 'bubur', 'kucingan', 'angkringan', 'pecel', 'soto', 'seblak', 'cilok', 'gado'],
  transport: ['transport', 'bensin', 'parkir', 'tol', 'ojol', 'gojek', 'grab', 'taxi', 'bus', 'kereta', 'angkot', 'metro', 'trans', 'bnsn'],
  belanja: ['belanja', 'beli', 'shop', 'mall', 'pasar', 'supermarket', 'minimarket', 'alfamart', 'indomaret', 'blnja'],
  tagihan: ['listrik', 'air', 'internet', 'wifi', 'pulsa', 'kuota', 'pln', 'pdam', 'telkom', 'indihome', 'tagih', 'bayar', 'tghn'],
  kesehatan: ['obat', 'dokter', 'klinik', 'rs', 'rumah sakit', 'puskesmas', 'apotek', 'farmasi', 'vitamin', 'suplemen', 'kshtn'],
  hiburan: ['nonton', 'film', 'bioskop', 'game', 'netflix', 'spotify', 'youtube', 'premium', 'subscrip', 'hiburan'],
  pendidikan: ['sekolah', 'kuliah', 'kursus', 'les', 'buku', 'pendidikan', 'spp', 'ukt'],
  lain: ['lain', 'other', 'dll', 'dsb', 'macam', 'jenis', 'lln']
};

// Income source keywords
const sumberKeywords = {
  gaji: ['gaji', 'salary', 'upah', 'honorarium'],
  bonus: ['bonus', 'thr', 'insentif', 'komisi'],
  jualan: ['jualan', 'jual', 'penjualan', 'omset', 'profit'],
  hadiah: ['hadiah', 'angpau', 'uang saku', 'uang jajan', 'gift'],
  investasi: ['investasi', 'dividen', 'bunga', 'deposito', 'saham', 'mutual fund'],
  pengembalian: ['kembali', 'return', 'refund', 'pengembalian'],
  lain: ['lain', 'other', 'dll', 'lainnya']
};

// Pocket name aliases (akan di-match dengan DB)
const pocketAliases = {
  cash: ['cash', 'tunai', 'uang', 'dompet', 'csh'],
  bri: ['bri', 'bank bri', 'bankrakyat'],
  bca: ['bca', 'bank bca', 'bca mobile'],
  bni: ['bni', 'bank bni'],
  mandiri: ['mandiri', 'bank mandiri', 'livin'],
  bsi: ['bsi', 'bank syariah', 'syariah'],
  gopay: ['gopay', 'go pay', 'gpy'],
  shopeepay: ['shopeepay', 'shopee pay', 'spay'],
  ovo: ['ovo'],
  dana: ['dana'],
  linkaja: ['linkaja', 'link aja'],
  jenius: ['jenius'],
  neo: ['neo', 'bank neo'],
  blu: ['blu', 'bank blu'],
  sea: ['sea', 'sea bank'],
  // custom pockets akan diambil dari DB
};

// Income keywords
const incomeKeywords = ['tambah saldo', 'topup', 'top up', 'masuk', 'terima', 'tambah', 'income', 'pemasukan', 'nambah', 'isi saldo', 'isi ulang'];

// Transfer keywords
const transferKeywords = ['transfer', 'pindah', 'kirim', 'pindahkan', 'move'];

// Adjustment keywords
const adjustmentKeywords = ['koreksi saldo', 'koreksi', 'edit saldo', 'atur saldo', 'set saldo'];

// Setup pocket keywords
const setupKeywords = ['setup pocket', 'buat pocket', 'tambah pocket', 'daftar pocket', 'add pocket'];

// Cek saldo keywords
const cekSaldoKeywords = ['cek saldo', 'saldo', 'lihat saldo', 'balance'];

// Help keywords
const helpKeywords = ['help', 'bantuan', 'panduan', 'menu'];

// Koreksi keywords
const koreksiKeywords = ['koreksi', 'edit', 'ubah', 'perbaiki'];

// Hapus keywords
const hapusKeywords = ['hapus', 'delete', 'remove', 'batalkan'];

// Natural language keywords for NLP
const saldoNLPKeywords = ['berapa saldo', 'saldo saya', 'saldo ku', 'sisa saldo', 'cek saldo', 'lihat saldo', 'balance', 'saldo dong', 'saldo nya'];
const helpNLPKeywords = ['command apa', 'fitur apa', 'cara pakai', 'bantuan', 'help dong', 'panduan', 'menu apa'];
const rekapNLPKeywords = ['rekap dong', 'ringkasan', 'total pengeluaran', 'rekap bulan ini', 'laporan'];

// Parse amount from various formats
export const parseAmount = (text) => {
  // "1.000.000" / "25,000" are thousands separators; "1,5" / "1.5" before jt/rb are decimals
  const num = (s) => /^\d{1,3}([.,]\d{3})+$/.test(s) ? parseFloat(s.replace(/[.,]/g, '')) : parseFloat(s.replace(',', '.'));
  const amountText = text.toLowerCase();

  // "1jt 200rb", "2 juta 500 ribu"
  const both = amountText.match(/(\d+(?:[.,]\d+)?)\s*(?:jt|juta)\s*(\d+(?:[.,]\d+)?)\s*(?:rb|k|ribu|rebu|rban)\b/);
  if (both) return parseFloat(both[1].replace(',', '.')) * 1e6 + parseFloat(both[2].replace(',', '.')) * 1000;

  // "50rb", "50k", "10 rebu"
  const rbMatch = amountText.match(/(\d+(?:[.,]\d+)?)\s*(rb|k|ribu|rebu|rban)\b/);
  if (rbMatch) return parseFloat(rbMatch[1].replace(',', '.')) * 1000;

  // "1.5jt", "1,2 juta"
  const jtMatch = amountText.match(/(\d+(?:[.,]\d+)?)\s*(jt|juta)/);
  if (jtMatch) return parseFloat(jtMatch[1].replace(',', '.')) * 1000000;

  // Plain numbers ("50000", "50.000", "25,000"): the biggest one, so "beli 2 kopi 30000" is 30000
  const plain = (amountText.match(/\d+(?:[.,]\d+)*/g) || []).map(num).filter(n => !isNaN(n));
  return plain.length ? Math.max(...plain) : null;
};


// Keyword must start a word: "makanan" matches "makan", but "kursi" doesn't match "rs"
const startsWord = (text, keyword) => new RegExp(`(^|[^a-z])${keyword}`).test(text);

// Detect category from text
export const detectCategory = (text) => {
  const lowerText = text.toLowerCase();

  for (const [category, keywords] of Object.entries(categoryKeywords)) {
    for (const keyword of keywords) {
      if (startsWord(lowerText, keyword)) {
        return category;
      }
    }
  }

  return 'lain';
};

// Detect income source from text
const detectSumber = (text) => {
  const lowerText = text.toLowerCase();

  for (const [sumber, keywords] of Object.entries(sumberKeywords)) {
    for (const keyword of keywords) {
      if (startsWord(lowerText, keyword)) {
        return sumber;
      }
    }
  }

  return 'lain';
};

// Edit distance, for pocket typos ("uangmakn" -> "uangmakan")
const editDistance = (a, b) => {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[b.length];
};

const hasWord = (text, word) => new RegExp(`(^|[^a-z0-9])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`).test(text);

const squash = (s) => (s || '').toLowerCase().replace(/\s+/g, '');
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Short text -> an existing pocket name, ignoring case/spaces and allowing a small typo; null if nothing is close
export const matchPocket = (word, knownPockets = []) => {
  const w = squash(word);
  if (w.length < 3) return null;
  const exact = knownPockets.find(p => squash(p) === w);
  if (exact) return exact.toLowerCase();
  const maxTypos = w.length >= 7 ? 2 : w.length >= 4 ? 1 : 0;
  let best = null, bestDist = maxTypos + 1;
  for (const p of knownPockets) {
    const d = editDistance(w, squash(p));
    if (d < bestDist) { best = p.toLowerCase(); bestDist = d; }
  }
  return best;
};

// Where a known pocket is written in the text, spaces optional ("uang makan" = "uangmakan"), longest name first.
// atEnd: only a mention that ends the text. Returns { name, index, length } or null.
const findKnownPocket = (text, knownPockets = [], atEnd = false) => {
  const lower = text.toLowerCase();
  for (const pocket of [...knownPockets].sort((a, b) => squash(b).length - squash(a).length)) {
    const body = squash(pocket).split('').map(escapeRe).join('\\s*');
    const m = lower.match(new RegExp(`(^|[^a-z0-9])(${body})(?=${atEnd ? '[\\s.!]*$' : '$|[^a-z0-9]'})`));
    if (m) return { name: pocket.toLowerCase(), index: m.index + m[1].length, length: m[2].length };
  }
  return null;
};

// Detect pocket from text: the user's own pockets first, then common aliases, then a typo of a short phrase
const detectPocket = (text, knownPockets = []) => {
  const lowerText = text.toLowerCase();

  const known = findKnownPocket(lowerText, knownPockets);
  if (known) return known.name;

  for (const [pocket, aliases] of Object.entries(pocketAliases)) {
    for (const alias of aliases) {
      if (hasWord(lowerText, alias)) return pocket;
    }
  }

  return lowerText.trim().split(/\s+/).length <= 3 ? matchPocket(lowerText, knownPockets) : null;
};

// Write multi-word pocket mentions as one token ("uang makan" -> "uangmakan") so splitting on words like "makan" can't cut them
const joinPocketNames = (text, knownPockets = []) => {
  let out = text;
  for (const pocket of knownPockets.filter(p => /\s/.test(p.trim())).sort((a, b) => squash(b).length - squash(a).length)) {
    const body = squash(pocket).split('').map(escapeRe).join('\\s*');
    out = out.replace(new RegExp(`(^|[^a-z0-9])(${body})(?=$|[^a-z0-9])`, 'gi'), (m, pre) => pre + squash(pocket));
  }
  return out;
};

const AMOUNT_TOKENS = /\d+(?:[.,]\d+)*\s*(?:rb|k|jt|juta|ribu|rebu|rban)?\b/gi;

// "dana darurat 200rb" -> { name: 'dana darurat', amount: 200000 } (pocket names can be several words)
const nameAndAmount = (rest) => {
  const words = rest.trim().split(/\s+/).filter(Boolean);
  const at = words.findLastIndex(w => /\d/.test(w));
  const nameWords = at >= 0 ? words.slice(0, at) : words;
  if (!nameWords.length) return null;
  const amountText = at >= 0 ? words.slice(at).join(' ') : '';
  return { name: nameWords.join(' ').toLowerCase(), amount: parseAmount(amountText) || 0, hasAmount: at >= 0 };
};

// The pocket written in a short phrase of a transfer ("dari uang makan", "gopay 50rb"): known pocket, alias, or the words as typed
const pocketInPhrase = (phrase, knownPockets) => {
  const cleaned = phrase.replace(AMOUNT_TOKENS, ' ').replace(/\b(dari|pocket|kantong|saldo)\b/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  return detectPocket(cleaned, knownPockets) || cleaned.split(' ')[0];
};

// Rename: "ganti nama pocket uang makan jadi jajan"
export const parseRename = (text) => {
  const m = text.toLowerCase().trim().match(/^(?:ganti nama|ubah nama|rename)\s+(?:pocket\s+|kantong\s+)?(.+?)\s+(?:jadi|menjadi|ke|to)\s+(.+)$/);
  return m ? { from: m[1].trim(), to: m[2].replace(/\s+/g, ' ').trim() } : null;
};

// Extract pocket from "dari <pocket>" or "ke <pocket>"
const extractPocketFromPreposition = (text, preposition) => {
  const regex = new RegExp(`${preposition}\\s+(\\w+)`, 'i');
  const match = text.match(regex);
  return match ? match[1].toLowerCase() : null;
};

// Split multiple commands - detect command boundaries
export const splitCommands = (text) => {
  const lowerText = text.toLowerCase();

  // First try explicit separators
  let commands = text.split(/[;\n]|,(?!\d)\s*|\b(?:lalu|then|dan)\s+/i).map(s => s.trim()).filter(s => s.length > 0);

  // If only 1 command after split, try to detect command boundaries
  if (commands.length === 1) {
    const single = commands[0];
    const lowerSingle = single.toLowerCase();

    // Find all potential command start positions
    const commandStarts = [];

    // Category keywords (expense starters)
    for (const [cat, keywords] of Object.entries(categoryKeywords)) {
      for (const kw of keywords) {
        const regex = new RegExp(`\\b${kw}\\b`, 'gi');
        let match;
        while ((match = regex.exec(single)) !== null) {
          commandStarts.push({ index: match.index, keyword: kw, type: 'expense' });
        }
      }
    }

    // Income keywords (longer first to avoid "tambah" matching before "tambah saldo")
    for (const kw of ['tambah saldo', 'topup', 'top up', 'masuk', 'terima', 'income', 'pemasukan', 'nambah', 'isi saldo', 'isi ulang']) {
      // Use word boundary for multi-word keywords
      const regex = kw.includes(' ')
        ? new RegExp(`\\b${kw.replace(/\s+/g, '\\s+')}\\b`, 'gi')
        : new RegExp(`\\b${kw}\\b`, 'gi');
      let match;
      while ((match = regex.exec(single)) !== null) {
        commandStarts.push({ index: match.index, keyword: kw, type: 'income' });
      }
    }

    // "tambah" alone - only if not part of "tambah saldo"
    const tambahRegex = /\btambah\b(?!\s+saldo)/gi;
    let match;
    while ((match = tambahRegex.exec(single)) !== null) {
      commandStarts.push({ index: match.index, keyword: 'tambah', type: 'income' });
    }

    // Transfer keywords
    for (const kw of ['transfer', 'pindah', 'kirim', 'pindahkan', 'move']) {
      const regex = new RegExp(`\\b${kw}\\b`, 'gi');
      let match;
      while ((match = regex.exec(single)) !== null) {
        commandStarts.push({ index: match.index, keyword: kw, type: 'transfer' });
      }
    }

    // Setup pocket
    for (const kw of ['setup pocket', 'buat pocket', 'tambah pocket', 'daftar pocket', 'add pocket']) {
      const regex = new RegExp(kw.replace(/\s+/g, '\\s+'), 'gi');
      let match;
      while ((match = regex.exec(single)) !== null) {
        commandStarts.push({ index: match.index, keyword: kw, type: 'setup_pocket' });
      }
    }

    // Adjustment
    for (const kw of ['koreksi saldo', 'edit saldo', 'atur saldo', 'set saldo']) {
      const regex = new RegExp(kw.replace(/\s+/g, '\\s+'), 'gi');
      let match;
      while ((match = regex.exec(single)) !== null) {
        commandStarts.push({ index: match.index, keyword: kw, type: 'adjustment' });
      }
    }

    // Help, rekap, hari, cek saldo commands
    for (const kw of ['help', 'bantuan', 'panduan', 'menu']) {
      const regex = new RegExp(`\\b${kw}\\b`, 'gi');
      let match;
      while ((match = regex.exec(single)) !== null) {
        commandStarts.push({ index: match.index, keyword: kw, type: 'help' });
      }
    }
    for (const kw of ['rekap', 'ringkasan', 'laporan']) {
      const regex = new RegExp(`\\b${kw}\\b`, 'gi');
      let match;
      while ((match = regex.exec(single)) !== null) {
        commandStarts.push({ index: match.index, keyword: kw, type: 'rekap' });
      }
    }
    for (const kw of ['hari', 'today']) {
      const regex = new RegExp(`\\b${kw}\\b`, 'gi');
      let match;
      while ((match = regex.exec(single)) !== null) {
        commandStarts.push({ index: match.index, keyword: kw, type: 'today' });
      }
    }
    for (const kw of ['cek saldo', 'saldo', 'lihat saldo', 'balance']) {
      // Avoid matching "sisa saldo" inside "makan 23k dari cash saldo"
      const regex = new RegExp(`(^|\\s)${kw}(\\s|$)`, 'gi');
      let match;
      while ((match = regex.exec(single)) !== null) {
        commandStarts.push({ index: match.index + (match[1] ? match[1].length : 0), keyword: kw, type: 'cek_saldo' });
      }
    }

    // Sort by position
    commandStarts.sort((a, b) => a.index - b.index);

    // Remove overlapping matches (keep longer keyword when one contains another)
    const filtered = [];
    for (const cmd of commandStarts) {
      const isContained = filtered.some(f =>
        cmd.index >= f.index &&
        cmd.index + cmd.keyword.length <= f.index + f.keyword.length &&
        cmd.keyword !== f.keyword
      );
      if (!isContained) {
        filtered.push(cmd);
      }
    }

    // Sort by position again after filtering
    filtered.sort((a, b) => a.index - b.index);

    // Split at command boundaries (skip first one at index 0)
    const splitPoints = filtered
      .filter(c => c.index > 0)
      .map(c => c.index);

    if (splitPoints.length > 0) {
      const newCommands = [];
      let lastIdx = 0;
      for (const idx of splitPoints) {
        newCommands.push(single.slice(lastIdx, idx).trim());
        lastIdx = idx;
      }
      newCommands.push(single.slice(lastIdx).trim());
      return newCommands.filter(s => s.length > 0);
    }
  }

  return commands;
};

// Parse single command (helper)
const parseSingleCommand = (text, knownPockets = []) => {
  const lowerText = text.toLowerCase().trim();
  const amount = parseAmount(text);

  // Exact command matching first (help, rekap, hari, koreksi, hapus)
  const exactCmd = parseCommand(text);
  if (exactCmd) {
    return { type: 'command', ...exactCmd };
  }

  // Natural language: "berapa sisa saldo ku", "saldo saya berapa", "cek saldo dong"
  if (saldoNLPKeywords.some(kw => lowerText.includes(kw))) {
    let pocket = null;
    for (const p of knownPockets) {
      if (lowerText.includes(p.toLowerCase())) {
        pocket = p;
        break;
      }
    }
    return {
      type: 'command',
      command: 'cek_saldo',
      pocket,
      isNLP: true
    };
  }

  // Natural language help: "command apa aja", "fitur apa", "cara pakai", "bantuan dong"
  if (helpNLPKeywords.some(kw => lowerText.includes(kw))) {
    return { type: 'command', command: 'help', isNLP: true };
  }

  // Natural language rekap: "rekap dong", "ringkasan", "total pengeluaran"
  if (rekapNLPKeywords.some(kw => lowerText.includes(kw))) {
    return { type: 'command', command: 'rekap', isNLP: true };
  }

  // Setup pocket: "setup pocket cash 500000"
  for (const kw of setupKeywords) {
    if (lowerText.startsWith(kw)) {
      const parsed = nameAndAmount(text.slice(kw.length));
      if (parsed) return { type: 'setup_pocket', name: parsed.name, balance: parsed.amount };
    }
  }

  // Adjustment: "koreksi saldo cash 480000"
  for (const kw of ['koreksi saldo', 'edit saldo', 'atur saldo', 'set saldo']) {
    if (lowerText.startsWith(kw)) {
      const parsed = nameAndAmount(text.slice(kw.length));
      if (parsed?.hasAmount) {
        return { type: 'adjustment', pocket: matchPocket(parsed.name, knownPockets) || parsed.name, amount: parsed.amount };
      }
    }
  }

  // Transfer: "transfer cash ke gopay 50000" or "pindah uang dari cash ke gopay 50k"
  for (const kw of ['transfer', 'pindah', 'kirim', 'pindahkan', 'move']) {
    if (lowerText.includes(kw)) {
      let fromPocket = null;
      let toPocket = null;

      // "<kw> [uang] [dari] X ke Y [jumlah]", pocket names may be several words
      const afterTransfer = lowerText.slice(lowerText.indexOf(kw) + kw.length);
      const ke = afterTransfer.match(/\s+ke\s+/);
      if (ke) {
        let left = afterTransfer.slice(0, ke.index);
        if (/\bdari\b/.test(left)) left = left.slice(left.lastIndexOf('dari') + 4);
        else left = left.replace(/^\s*uang\b/, '');
        fromPocket = pocketInPhrase(left, knownPockets);
        toPocket = pocketInPhrase(afterTransfer.slice(ke.index + ke[0].length), knownPockets);
      }

      if (fromPocket && toPocket) {
        return {
          type: 'transfer',
          fromPocket,
          toPocket,
          amount: amount || 0,
          note: text.replace(/transfer|pindah|kirim|pindahkan|move/gi, '').trim()
        };
      }
    }
  }

  // Income: "tambah saldo gopay 100k dari gaji" or "topup bri 2jt dari bonus"
  for (const kw of ['tambah saldo', 'topup', 'top up', 'masuk', 'terima', 'tambah', 'income', 'pemasukan', 'nambah', 'isi saldo', 'isi ulang']) {
    if (lowerText.includes(kw)) {
      // Extract pocket after keyword
      const afterKeyword = lowerText.split(kw)[1] || '';
      const pocket = detectPocket(afterKeyword, knownPockets) || extractPocketFromPreposition(afterKeyword, 'ke') || extractPocketFromPreposition(afterKeyword, 'untuk');

      // Extract sumber from "dari <sumber>"
      const sumberMatch = lowerText.match(/dari\s+(\w+)/);
      const sumber = sumberMatch ? detectSumber(sumberMatch[1]) : detectSumber(text);

      // Description/note
      const note = text.replace(new RegExp(kw, 'gi'), '').replace(/dari\s+\w+/gi, '').trim();

      if (pocket && amount) {
        return {
          type: 'income',
          pocket,
          amount,
          sumber,
          note: note || 'Pemasukan'
        };
      }
    }
  }

  // Expense: "makan 23k dari cash" or "beli kopi 25rb cash".
  // A bare number under 100 ("25 rebu" typos, "2 gelas") is more likely a misread than a price.
  if (amount && amount >= 100) {
    // "dari/pake/via [pocket] <pocket>" (pocket names may be several words), else a pocket that ends the text
    let pocket = null;
    let span = null; // part of the text that names the pocket, cut from the note
    const via = lowerText.match(/(?:^|\s)(?:dari|pake|pakai|via)\s+(?:pocket\s+|kantong\s+)?/);
    if (via) {
      const start = via.index + via[0].length;
      const rest = lowerText.slice(start);
      const known = findKnownPocket(rest, knownPockets);
      const phrase = rest.replace(AMOUNT_TOKENS, ' ').trim();
      const typo = phrase && phrase.split(/\s+/).length <= 3 ? matchPocket(phrase, knownPockets) : null;
      if (known && known.index === 0) {
        pocket = known.name;
        span = [via.index, start + known.length];
      } else if (typo) {
        pocket = typo;
        span = [via.index, start + rest.indexOf(phrase) + phrase.length];
      } else {
        const word = rest.match(/^\w+/);
        pocket = word ? detectPocket(word[0], knownPockets) : null;
        span = [via.index, start + (word ? word[0].length : 0)];
      }
    }
    if (!pocket && !span) {
      const known = findKnownPocket(lowerText, knownPockets, true);
      if (known) {
        pocket = known.name;
        span = [known.index, known.index + known.length];
      } else {
        const last = lowerText.match(/(\w+)[\s.!]*$/);
        pocket = last ? detectPocket(last[1], knownPockets) : null;
        if (pocket) span = [last.index, lowerText.length];
      }
    }

    // Description: remove pocket and amount
    let note = (span ? text.slice(0, span[0]) + ' ' + text.slice(span[1]) : text)
      .replace(/(\d+(?:[.,]\d+)?)\s*(rb|k|jt|juta|ribu|rebu|rban)\b/gi, '')
      .replace(/(\d+(?:\.\d+)+)/g, '')
      .replace(/(\d+)/g, '')
      .replace(/^(aku|saya|gue|gw)?\s*(habis|abis|barusan|tadi|lalu|terus|trus|terus)\s+/i, '')
      .replace(/\s+/g, ' ')
      .trim();

    // Require meaningful note (not just category)
    // If note is empty or only category, it's likely not a real expense
    if (!note || note.length < 2) {
      return null;
    }

    const category = detectCategory(text);

    return {
      type: 'expense',
      pocket: pocket || null,
      amount,
      category,
      note: note || category
    };
  }

  return null;
};

// Main parser function - returns action object or array of actions
export const parseMessage = (text, knownPockets = []) => {
  if (!text || text.trim().length === 0) {
    return null;
  }

  text = joinPocketNames(text, knownPockets);
  const lowerText = text.toLowerCase().trim();

  // Check adjustment FIRST (before skipCommands)
  for (const kw of ['koreksi saldo', 'edit saldo', 'atur saldo', 'set saldo']) {
    if (lowerText.startsWith(kw)) {
      const parsed = nameAndAmount(text.slice(kw.length));
      if (parsed?.hasAmount) {
        return { type: 'adjustment', pocket: matchPocket(parsed.name, knownPockets) || parsed.name, amount: parsed.amount };
      }
    }
  }

  // Split by command separators: ; , lalu, then, dan
  const commands = splitCommands(text);

  // If multiple commands, parse each. A piece that means nothing alone
  // ("beli", "berapa", "makan bakso") is glued onto the next piece.
  if (commands.length > 1) {
    const actions = [];
    let carry = '';
    for (const cmd of commands) {
      const piece = carry ? `${carry} ${cmd}` : cmd;
      const parsed = parseSingleCommand(piece, knownPockets);
      if (parsed) {
        actions.push(parsed);
        carry = '';
      } else {
        carry = piece;
      }
    }
    if (actions.length === 0) return parseSingleCommand(text, knownPockets);
    // A last line without an amount ("semua dari pocket uangmakan") names the pocket for every item
    if (carry && !parseAmount(carry)) {
      const via = carry.toLowerCase().match(/(?:dari|pake|pakai|via)\s+(?:pocket\s+|kantong\s+)?(.+)$/);
      const pocket = detectPocket(via ? via[1] : carry, knownPockets);
      if (pocket) actions.forEach(a => { if (['expense', 'income'].includes(a.type)) a.pocket = pocket; });
    }
    return actions.length === 1 ? actions[0] : actions;
  }

  // Single command
  return parseSingleCommand(text, knownPockets);
};

// Parse command with arguments (for exact command matching)
export const parseCommand = (text) => {
  const lowerText = text.toLowerCase().trim();

  if (helpKeywords.some(k => lowerText === k)) return { command: 'help' };
  if (['undo', 'urungkan', 'salah', 'eh salah'].includes(lowerText)) return { command: 'undo' };
  // Only messages that are wholly a command count: "hari ini makan 20rb" or "saldo gopay tinggal 40rb" are not
  if (lowerText === 'budget' || lowerText.startsWith('budget ') || lowerText.startsWith('anggaran')) {
    const args = lowerText.replace(/^(budget|anggaran)/, '').trim();
    if (!args || args.startsWith('hapus') || /\d/.test(args)) return { command: 'budget', args };
    return null;
  }
  if (/^rekap(\s|$)/.test(lowerText)) return { command: 'rekap', args: lowerText.replace('rekap', '').trim() };
  if (['hari', 'hari ini', 'today', 'hari ini apa aja'].includes(lowerText)) return { command: 'today' };
  if (cekSaldoKeywords.some(k => lowerText === k || lowerText.startsWith(k + ' '))) {
    const pocket = lowerText.replace(/cek saldo|lihat saldo|saldo|balance/gi, '').replace(/[?!.]/g, '').replace(/\b(dong|brp|berapa|ku|ya|aja|sekarang)\b/g, '').replace(/\s+/g, ' ').trim();
    if (/\d/.test(pocket) || pocket.split(' ').length > 3) return null;
    return { command: 'cek_saldo', pocket: pocket || null };
  }
  if (koreksiKeywords.some(k => lowerText === k || new RegExp(`^${k} \\d+$`).test(lowerText))) {
    return { command: 'koreksi', args: lowerText.replace(/koreksi|edit|ubah|perbaiki/gi, '').trim() };
  }
  if (lowerText === 'hapus' || lowerText === 'delete') return { command: 'hapus', id: null };
  const del = lowerText.match(/^(?:hapus|delete|remove|batalkan)\s+#?(\d+)$/);
  if (del) return { command: 'hapus', id: parseInt(del[1]) };

  return null;
};