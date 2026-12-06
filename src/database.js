import sqlite3 from 'sqlite3';
import { open } from 'sqlite';
import dayjs from 'dayjs';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import { AsyncLocalStorage } from 'node:async_hooks';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Create data directory if not exists
const dataDir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const dbPath = path.join(dataDir, 'expenses.db');

// Initialize database connection
let db = null;

// ==================== USERS (one account per WhatsApp number) ====================
// Every query below only sees the data of the user whose message is being handled.
// asUser(id, fn) sets that user for everything fn awaits; a query outside it throws instead of leaking data.
const userContext = new AsyncLocalStorage();
// sentAt (ms): handling a message that arrived while the bot was off, so "today" is the day it was sent
export const asUser = (userId, fn, sentAt) => userContext.run({ userId, sentAt }, fn);
export const messageDay = () => dayjs(userContext.getStore()?.sentAt || undefined);
const uid = () => {
  const id = userContext.getStore()?.userId;
  if (!id) throw new Error('Tidak ada user aktif untuk query ini');
  return id;
};
export const currentUserId = () => userContext.getStore()?.userId ?? null;

export const initDb = async () => {
  db = await open({
    filename: dbPath,
    driver: sqlite3.Database
  });

  // Enable foreign keys
  await db.exec('PRAGMA foreign_keys = ON');

  // Create pockets table
  await db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jid TEXT UNIQUE,                 -- WhatsApp chat id; NULL for the owner account until it is linked
      phone TEXT,                      -- phone number when WhatsApp tells us (chats can be @lid only)
      name TEXT,                       -- nickname the user gave the bot
      wa_name TEXT,                    -- WhatsApp display name
      role TEXT NOT NULL DEFAULT 'member',    -- admin | member
      status TEXT NOT NULL DEFAULT 'pending', -- pending | approved (waiting for the admin's $$$ greeting) | active | blocked
      created_at TEXT NOT NULL,
      last_seen TEXT
    )
  `);

  // Databases from before accounts: move everything to an owner account first (with a backup)
  await migrateToAccounts();

  await db.exec(`
    CREATE TABLE IF NOT EXISTS pockets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      balance REAL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (user_id, name)
    )
  `);

  // Create transactions table (replaces expenses)
  await db.exec(`
    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      type TEXT NOT NULL,              -- 'expense', 'income', 'transfer', 'adjustment'
      note TEXT NOT NULL,
      amount REAL NOT NULL,            -- positive for income, negative for expense/transfer_out
      category TEXT,                   -- for expense: makanan, transport, etc.
      sumber TEXT,                     -- for income: gaji, bonus, jualan, hadiah, etc.
      pocket_id INTEGER NOT NULL,      -- source pocket
      pocket_to_id INTEGER,            -- destination pocket (for transfer)
      reference_id INTEGER,            -- pair reference for transfer
      created_at TEXT NOT NULL,
      created_date TEXT NOT NULL,
      FOREIGN KEY (pocket_id) REFERENCES pockets(id),
      FOREIGN KEY (pocket_to_id) REFERENCES pockets(id)
    )
  `);

  // Create indexes
  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(created_date);
    CREATE INDEX IF NOT EXISTS idx_transactions_pocket ON transactions(pocket_id);
    CREATE INDEX IF NOT EXISTS idx_transactions_type ON transactions(type);
    CREATE INDEX IF NOT EXISTS idx_transactions_user ON transactions(user_id, created_date);
  `);

  // Small key/value store (last used pocket, ...), monthly budgets, chats that get reminders
  await db.exec(`
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE IF NOT EXISTS budgets (user_id INTEGER NOT NULL, category TEXT NOT NULL, amount REAL NOT NULL, PRIMARY KEY (user_id, category));
    CREATE TABLE IF NOT EXISTS chats (jid TEXT PRIMARY KEY, last_seen TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS seen_messages (id TEXT PRIMARY KEY, at TEXT NOT NULL);
  `);
  // WhatsApp display name of each chat, so "kirim rekap ke DAKA" can find it (added later: migrate old databases)
  if (!(await db.all('PRAGMA table_info(chats)')).some(c => c.name === 'name')) await db.exec('ALTER TABLE chats ADD COLUMN name TEXT');

  // Migrate old expenses data if exists
  await migrateOldData();

  console.log('✅ Database initialized');
};

// One-time move to per-user data: everything that exists becomes the owner's (user 1, admin, not linked to a number yet).
// The owner links their number from the status page. A copy of the database is kept first.
async function migrateToAccounts() {
  const pocketsTable = await db.get("SELECT name FROM sqlite_master WHERE type='table' AND name='pockets'");
  if (!pocketsTable || (await db.all('PRAGMA table_info(pockets)')).some(c => c.name === 'user_id')) return;

  const backup = path.join(dataDir, `expenses.backup-sebelum-akun-${dayjs().format('YYYYMMDD-HHmmss')}.db`);
  await db.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);
  console.log(`💾 Backup sebelum pindah ke akun per nomor: ${backup}`);

  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  await db.exec('PRAGMA foreign_keys = OFF');
  await db.exec('BEGIN');
  try {
    await db.run("INSERT INTO users (id, name, role, status, created_at) VALUES (1, 'Pemilik', 'admin', 'active', ?)", now);
    await db.exec(`
      CREATE TABLE pockets_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL, balance REAL DEFAULT 0,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE (user_id, name));
      INSERT INTO pockets_new (id, user_id, name, balance, created_at, updated_at) SELECT id, 1, name, balance, created_at, updated_at FROM pockets;
      DROP TABLE pockets;
      ALTER TABLE pockets_new RENAME TO pockets;
    `);
    if (await db.get("SELECT name FROM sqlite_master WHERE type='table' AND name='transactions'")) {
      await db.exec('ALTER TABLE transactions ADD COLUMN user_id INTEGER');
      await db.exec('UPDATE transactions SET user_id = 1');
    }
    if (await db.get("SELECT name FROM sqlite_master WHERE type='table' AND name='budgets'")) {
      await db.exec(`
        CREATE TABLE budgets_new (user_id INTEGER NOT NULL, category TEXT NOT NULL, amount REAL NOT NULL, PRIMARY KEY (user_id, category));
        INSERT INTO budgets_new (user_id, category, amount) SELECT 1, category, amount FROM budgets;
        DROP TABLE budgets;
        ALTER TABLE budgets_new RENAME TO budgets;
      `);
    }
    if (await db.get("SELECT name FROM sqlite_master WHERE type='table' AND name='settings'")) {
      await db.exec("UPDATE settings SET key = 'u1:' || key WHERE key NOT LIKE 'u%:%'");
    }
    await db.exec('COMMIT');
  } catch (error) {
    await db.exec('ROLLBACK');
    throw error;
  } finally {
    await db.exec('PRAGMA foreign_keys = ON');
  }
  console.log('✅ Data lama dipindah ke akun Pemilik (U001). Hubungkan nomormu di halaman status.');
}

// Migrate old expenses table to new transactions table
async function migrateOldData() {
  const oldTable = await db.get(`
    SELECT name FROM sqlite_master WHERE type='table' AND name='expenses'
  `);

  if (oldTable) {
    console.log('🔄 Migrating old expenses data...');

    // Get default pocket or create "Cash"
    if (!(await db.get('SELECT id FROM users WHERE id = 1'))) {
      await db.run("INSERT INTO users (id, name, role, status, created_at) VALUES (1, 'Pemilik', 'admin', 'active', ?)", dayjs().format('YYYY-MM-DD HH:mm:ss'));
    }
    let defaultPocket = await db.get('SELECT id FROM pockets WHERE name = ? AND user_id = 1', 'cash');
    if (!defaultPocket) {
      const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
      const result = await db.run(
        'INSERT INTO pockets (user_id, name, balance, created_at, updated_at) VALUES (1, ?, ?, ?, ?)',
        'cash', 0, now, now
      );
      defaultPocket = { id: result.lastID };
    }

    // Migrate expenses to transactions
    const oldExpenses = await db.all('SELECT * FROM expenses');
    for (const exp of oldExpenses) {
      await db.run(`
        INSERT INTO transactions (user_id, type, note, amount, category, pocket_id, created_at, created_date)
        VALUES (1, ?, ?, ?, ?, ?, ?, ?)
      `, 'expense', exp.description, -exp.amount, exp.category, defaultPocket.id, exp.created_at, exp.created_date);
    }

    // Drop old table
    await db.exec('DROP TABLE expenses');
    console.log(`✅ Migrated ${oldExpenses.length} expenses to transactions`);
  }
}

// ==================== POCKET FUNCTIONS ====================

// Create new pocket
// Pocket names are stored lowercase with single spaces; lookups ignore spaces ("uangmakan" = "uang makan")
const pocketName = (name) => name.toLowerCase().replace(/\s+/g, ' ').trim();

export const createPocket = async (name, initialBalance = 0) => {
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const result = await db.run(
    'INSERT INTO pockets (user_id, name, balance, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    uid(), pocketName(name), initialBalance, now, now
  );
  return { id: result.lastID, name: pocketName(name), balance: initialBalance };
};

// Get pocket by name
export const getPocketByName = async (name) => {
  return await db.get("SELECT * FROM pockets WHERE user_id = ? AND REPLACE(name, ' ', '') = ?", uid(), pocketName(name).replace(/ /g, ''));
};

// Get pocket by ID
export const getPocketById = async (id) => {
  return await db.get('SELECT * FROM pockets WHERE id = ? AND user_id = ?', id, uid());
};

// Get all pockets
export const getAllPockets = async () => {
  return await db.all('SELECT * FROM pockets WHERE user_id = ? ORDER BY name', uid());
};

// Update pocket balance
export const updatePocketBalance = async (pocketId, newBalance) => {
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  return await db.run(
    'UPDATE pockets SET balance = ?, updated_at = ? WHERE id = ? AND user_id = ?',
    newBalance, now, pocketId, uid()
  );
};

// Adjust pocket balance (add/subtract)
export const adjustPocketBalance = async (pocketId, amount) => {
  const pocket = await getPocketById(pocketId);
  if (!pocket) throw new Error('Pocket not found');
  const newBalance = pocket.balance + amount;
  await updatePocketBalance(pocketId, newBalance);
  return newBalance;
};

// Update pocket name
export const updatePocketName = async (id, newName) => {
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  return await db.run(
    'UPDATE pockets SET name = ?, updated_at = ? WHERE id = ? AND user_id = ?',
    pocketName(newName), now, id, uid()
  );
};

// Delete pocket
export const deletePocket = async (id) => {
  return await db.run('DELETE FROM pockets WHERE id = ? AND user_id = ?', id, uid());
};

// ==================== TRANSACTION FUNCTIONS ====================

// Add transaction (generic)
export const addTransaction = async (data) => {
  // data.date (YYYY-MM-DD) back-dates it: "kemarin makan 20rb"
  const now = messageDay();
  const createdDate = data.date || now.format('YYYY-MM-DD');
  const createdAt = `${createdDate} ${now.format('HH:mm:ss')}`;

  const result = await db.run(`
    INSERT INTO transactions (user_id, type, note, amount, category, sumber, pocket_id, pocket_to_id, reference_id, created_at, created_date)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `, uid(), data.type, data.note, data.amount, data.category || null, data.sumber || null, data.pocketId, data.pocketToId || null, data.referenceId || null, createdAt, createdDate);

  // Each row only moves its own pocket. A transfer is two rows (out + in),
  // so moving pocket_to here too would count the transfer twice.
  if (data.pocketId) {
    await adjustPocketBalance(data.pocketId, data.amount);
  }

  return { id: result.lastID, ...data, created_at: createdAt, created_date: createdDate };
};

// Add expense
export const addExpense = async (note, amount, category, pocketId, date) => {
  return await addTransaction({
    type: 'expense',
    note,
    amount: -Math.abs(amount), // negative for expense
    category,
    pocketId,
    date
  });
};

// Add income
export const addIncome = async (note, amount, sumber, pocketId, date) => {
  return await addTransaction({
    type: 'income',
    note,
    amount: Math.abs(amount), // positive for income
    sumber,
    pocketId,
    date
  });
};

// Add transfer
export const addTransfer = async (note, amount, fromPocketId, toPocketId, date) => {
  const absAmount = Math.abs(amount);

  // Outgoing transaction (negative)
  const outResult = await addTransaction({
    type: 'transfer',
    note: `Transfer ke ${(await getPocketById(toPocketId))?.name || 'pocket'}: ${note}`,
    amount: -absAmount,
    pocketId: fromPocketId,
    pocketToId: toPocketId,
    date
  });

  // Incoming transaction (positive) - separate record for proper accounting
  const inResult = await addTransaction({
    type: 'transfer',
    note: `Transfer dari ${(await getPocketById(fromPocketId))?.name || 'pocket'}: ${note}`,
    amount: absAmount,
    pocketId: toPocketId,
    pocketToId: fromPocketId,
    referenceId: outResult.id,
    date
  });

  // Update reference_id on outgoing
  await db.run('UPDATE transactions SET reference_id = ? WHERE id = ? AND user_id = ?', inResult.id, outResult.id, uid());

  return { out: outResult, in: inResult };
};

// Add adjustment (koreksi saldo)
export const addAdjustment = async (note, amount, pocketId) => {
  const pocket = await getPocketById(pocketId);
  if (!pocket) throw new Error('Pocket not found');

  const diff = amount - pocket.balance; // target - current

  return await addTransaction({
    type: 'adjustment',
    note: `Koreksi saldo: ${note}`,
    amount: diff, // can be positive or negative
    pocketId
  });
};

// Get transaction by ID
export const getTransactionById = async (id) => {
  return await db.get(`
    SELECT t.*, p.name as pocket_name, pt.name as pocket_to_name
    FROM transactions t
    LEFT JOIN pockets p ON t.pocket_id = p.id
    LEFT JOIN pockets pt ON t.pocket_to_id = pt.id
    WHERE t.id = ? AND t.user_id = ?
  `, id, uid());
};

// Get recent transactions
export const getRecentTransactions = async (limit = 10) => {
  return await db.all(`
    SELECT t.*, p.name as pocket_name, pt.name as pocket_to_name
    FROM transactions t
    LEFT JOIN pockets p ON t.pocket_id = p.id
    LEFT JOIN pockets pt ON t.pocket_to_id = pt.id
    WHERE t.user_id = ?
    ORDER BY t.created_at DESC, t.id DESC
    LIMIT ?
  `, uid(), limit);
};

// Get transactions by date range
export const getTransactionsByRange = async (startDate, endDate) => {
  return await db.all(`
    SELECT t.*, p.name as pocket_name, pt.name as pocket_to_name
    FROM transactions t
    LEFT JOIN pockets p ON t.pocket_id = p.id
    LEFT JOIN pockets pt ON t.pocket_to_id = pt.id
    WHERE t.user_id = ? AND t.created_date BETWEEN ? AND ?
    ORDER BY t.created_date DESC, t.created_at DESC
  `, uid(), startDate, endDate);
};

// Get monthly summary with pockets
// month: optional dayjs date inside the wanted month (default: this month)
export const getMonthlySummary = async (month = dayjs()) => {
  const now = month;
  const monthStart = now.startOf('month').format('YYYY-MM-DD');
  const monthEnd = now.endOf('month').format('YYYY-MM-DD');

  // Total expense by category
  const expenseByCategory = await db.all(`
    SELECT category, SUM(ABS(amount)) as total, COUNT(*) as count
    FROM transactions
    WHERE user_id = ? AND type = 'expense' AND created_date BETWEEN ? AND ?
    GROUP BY category
    ORDER BY total DESC
  `, uid(), monthStart, monthEnd);

  // Total income by sumber
  const incomeBySumber = await db.all(`
    SELECT sumber, SUM(amount) as total, COUNT(*) as count
    FROM transactions
    WHERE user_id = ? AND type = 'income' AND created_date BETWEEN ? AND ?
    GROUP BY sumber
    ORDER BY total DESC
  `, uid(), monthStart, monthEnd);

  // Transfers
  const transfers = await db.all(`
    SELECT COUNT(*) as count, SUM(ABS(amount)) as total
    FROM transactions
    WHERE user_id = ? AND type = 'transfer' AND amount < 0 AND created_date BETWEEN ? AND ?
  `, uid(), monthStart, monthEnd);

  // Adjustments
  const adjustments = await db.all(`
    SELECT COUNT(*) as count
    FROM transactions
    WHERE user_id = ? AND type = 'adjustment' AND created_date BETWEEN ? AND ?
  `, uid(), monthStart, monthEnd);

  // Pocket balances at the end of that month: today's balance minus the (signed) transactions after it
  const later = await db.all(`
    SELECT pocket_id, SUM(amount) as total FROM transactions
    WHERE user_id = ? AND created_date > ? GROUP BY pocket_id
  `, uid(), monthEnd);
  const pockets = (await getAllPockets()).map(p => ({ ...p, balance: p.balance - (later.find(l => l.pocket_id === p.id)?.total || 0) }));
  const isPast = now.endOf('month').isBefore(dayjs(), 'day');

  const totalExpense = expenseByCategory.reduce((sum, c) => sum + c.total, 0);
  const totalIncome = incomeBySumber.reduce((sum, s) => sum + s.total, 0);
  const totalTransfer = transfers[0]?.total || 0;

  return {
    month: now.toDate().toLocaleDateString('id-ID', { month: 'long', year: 'numeric' }),
    totalExpense,
    totalIncome,
    netFlow: totalIncome - totalExpense,
    expenseByCategory,
    incomeBySumber,
    transferCount: transfers[0]?.count || 0,
    transferTotal: totalTransfer,
    adjustmentCount: adjustments[0]?.count || 0,
    pockets,
    isPast
  };
};

// Get today's summary
export const getTodaySummary = async () => {
  const today = dayjs().format('YYYY-MM-DD');

  const transactions = await db.all(`
    SELECT t.*, p.name as pocket_name, pt.name as pocket_to_name
    FROM transactions t
    LEFT JOIN pockets p ON t.pocket_id = p.id
    LEFT JOIN pockets pt ON t.pocket_to_id = pt.id
    WHERE t.user_id = ? AND t.created_date = ?
    ORDER BY t.created_at DESC, t.id DESC
  `, uid(), today);

  const expense = transactions.filter(t => t.type === 'expense');
  const income = transactions.filter(t => t.type === 'income');
  const transfers = transactions.filter(t => t.type === 'transfer');
  const adjustments = transactions.filter(t => t.type === 'adjustment');

  return {
    date: today,
    totalExpense: expense.reduce((sum, t) => sum + Math.abs(t.amount), 0),
    totalIncome: income.reduce((sum, t) => sum + t.amount, 0),
    transactions,
    expenseCount: expense.length,
    incomeCount: income.length,
    transferCount: transfers.length,
    adjustmentCount: adjustments.length
  };
};

// Get pocket balance history (for rekap)
export const getPocketBalance = async (pocketId, startDate, endDate) => {
  const transactions = await db.all(`
    SELECT * FROM transactions
    WHERE user_id = ? AND pocket_id = ? AND created_date BETWEEN ? AND ?
    ORDER BY created_date, created_at
  `, uid(), pocketId, startDate, endDate);

  let balance = 0;
  const history = transactions.map(t => {
    balance += t.amount;
    return { ...t, runningBalance: balance };
  });

  return { pocketId, history, finalBalance: balance };
};

// Delete transaction
export const deleteTransaction = async (id) => {
  const tx = await getTransactionById(id);
  if (!tx) return { changes: 0 };

  // Reverse pocket balance
  if (tx.pocket_id) {
    await adjustPocketBalance(tx.pocket_id, -tx.amount);
  }

  // If transfer, also reverse and delete the paired row
  if (tx.reference_id) {
    const pair = await db.get('SELECT * FROM transactions WHERE id = ? AND user_id = ?', tx.reference_id, uid());
    if (pair) {
      await adjustPocketBalance(pair.pocket_id, -pair.amount);
      await db.run('DELETE FROM transactions WHERE id = ? AND user_id = ?', pair.id, uid());
    }
  }

  return await db.run('DELETE FROM transactions WHERE id = ? AND user_id = ?', id, uid());
};

// Export to array for Excel
export const exportTransactions = async (startDate, endDate) => {
  return await db.all(`
    SELECT t.*, p.name as pocket_name, pt.name as pocket_to_name
    FROM transactions t
    LEFT JOIN pockets p ON t.pocket_id = p.id
    LEFT JOIN pockets pt ON t.pocket_to_id = pt.id
    WHERE t.user_id = ? AND t.created_date BETWEEN ? AND ?
    ORDER BY t.created_date, t.created_at
  `, uid(), startDate, endDate);
};

// ==================== SETTINGS, BUDGETS, CHATS ====================

// Settings are per user ("u3:last_pocket")
export const getSetting = async (key) => (await db.get('SELECT value FROM settings WHERE key = ?', `u${uid()}:${key}`))?.value ?? null;

export const setSetting = async (key, value) =>
  db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', `u${uid()}:${key}`, String(value));

export const setBudget = async (category, amount) =>
  db.run('INSERT INTO budgets (user_id, category, amount) VALUES (?, ?, ?) ON CONFLICT(user_id, category) DO UPDATE SET amount = excluded.amount', uid(), category, amount);

export const deleteBudget = async (category) => db.run('DELETE FROM budgets WHERE user_id = ? AND category = ?', uid(), category);

export const getBudgets = async () => db.all('SELECT * FROM budgets WHERE user_id = ? ORDER BY category', uid());

// Expense total per category between two dates (inclusive)
export const getExpenseByCategory = async (startDate, endDate) => db.all(`
  SELECT category, SUM(ABS(amount)) as total, COUNT(*) as count
  FROM transactions
  WHERE user_id = ? AND type = 'expense' AND created_date BETWEEN ? AND ?
  GROUP BY category
  ORDER BY total DESC
`, uid(), startDate, endDate);

// ==================== USER ACCOUNTS ====================
// These work across users (they are for the bot itself and the admin page), so they don't use uid().

export const userCode = (user) => `U${String(user.id).padStart(3, '0')}`;
const userIdFromCode = (code) => /^u\d+$/i.test(code.trim()) ? Number(code.trim().slice(1)) : null;

export const getUserByJid = async (jid) => db.get('SELECT * FROM users WHERE jid = ?', jid);
export const getUserById = async (id) => db.get('SELECT * FROM users WHERE id = ?', id);
export const getUsers = async () => db.all("SELECT * FROM users ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 WHEN 'active' THEN 2 ELSE 3 END, id");
export const getActiveUsers = async () => db.all("SELECT * FROM users WHERE status = 'active' AND jid IS NOT NULL ORDER BY id");

// First message from a number: a pending account without a nickname yet
export const createUser = async (jid, waName, phone) => {
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const result = await db.run('INSERT INTO users (jid, phone, wa_name, created_at, last_seen) VALUES (?, ?, ?, ?, ?)', jid, phone || null, waName || null, now, now);
  return getUserById(result.lastID);
};

export const touchUser = async (id, waName, phone) =>
  db.run('UPDATE users SET last_seen = ?, wa_name = COALESCE(?, wa_name), phone = COALESCE(?, phone) WHERE id = ?',
    dayjs().format('YYYY-MM-DD HH:mm:ss'), waName || null, phone || null, id);

export const setUserName = async (id, name) => db.run('UPDATE users SET name = ? WHERE id = ?', name, id);
export const setUserJid = async (id, jid) => {
  await db.run('UPDATE users SET jid = ? WHERE id = ?', jid, id);
  return getUserById(id);
};
export const setUserStatus = async (id, status) => db.run("UPDATE users SET status = ? WHERE id = ? AND role != 'admin'", status, id);

// The owner account from the migration has no number yet: give it this pending account's number, and drop the pending one
export const linkOwner = async (pendingId) => {
  const pending = await getUserById(pendingId);
  const owner = await db.get("SELECT * FROM users WHERE role = 'admin' AND jid IS NULL ORDER BY id LIMIT 1");
  if (!pending || pending.role === 'admin') return null;
  if (!owner) {
    // Fresh install: this number simply becomes the admin
    await db.run("UPDATE users SET role = 'admin', status = 'active' WHERE id = ?", pending.id);
    return getUserById(pending.id);
  }
  await db.exec('BEGIN');
  try {
    // A pending account has no data yet, but move anything it has so nothing is lost
    for (const table of ['pockets', 'transactions', 'budgets']) await db.run(`UPDATE ${table} SET user_id = ? WHERE user_id = ?`, owner.id, pending.id);
    await db.run('DELETE FROM users WHERE id = ?', pending.id);
    await db.run('UPDATE users SET jid = ?, phone = ?, wa_name = ?, name = COALESCE(?, name), last_seen = ? WHERE id = ?',
      pending.jid, pending.phone, pending.wa_name, pending.name, pending.last_seen, owner.id);
    await db.exec('COMMIT');
  } catch (error) {
    await db.exec('ROLLBACK');
    throw error;
  }
  return getUserById(owner.id);
};

// True when the owner still has to claim a number: an admin without a number, or no admin at all (fresh database)
export const ownerNeedsLink = async () => Boolean(await db.get("SELECT id FROM users WHERE role = 'admin' AND jid IS NULL"))
  || !(await db.get("SELECT id FROM users WHERE role = 'admin'"));

// "U002", a nickname, or a WhatsApp name -> matching users (any status)
export const findUsers = async (target) => {
  const id = userIdFromCode(target);
  if (id) return db.all('SELECT * FROM users WHERE id = ?', id);
  return db.all('SELECT * FROM users WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) OR LOWER(TRIM(wa_name)) = LOWER(TRIM(?))', target, target);
};

// Numbers of each user's pockets and transactions, for the admin page
export const getUserStats = async () => db.all(`
  SELECT u.id, (SELECT COUNT(*) FROM pockets p WHERE p.user_id = u.id) AS pockets,
    (SELECT COUNT(*) FROM transactions t WHERE t.user_id = u.id) AS transactions
  FROM users u`);

// True the first time a WhatsApp message id is seen (a message delivered again after a restart is skipped)
export const firstSeen = async (id) => {
  if (!id) return true;
  await db.run("DELETE FROM seen_messages WHERE at < datetime('now', '-14 days')");
  return (await db.run("INSERT OR IGNORE INTO seen_messages (id, at) VALUES (?, datetime('now'))", id)).changes === 1;
};
