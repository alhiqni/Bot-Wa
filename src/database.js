import sqlite3 from 'sqlite3';
import { open } from 'sqlite';
import dayjs from 'dayjs';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Create data directory if not exists
const dataDir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const dbPath = path.join(dataDir, 'expenses.db');

// Initialize database connection
let db = null;

export const initDb = async () => {
  db = await open({
    filename: dbPath,
    driver: sqlite3.Database
  });

  // Enable foreign keys
  await db.exec('PRAGMA foreign_keys = ON');

  // Create pockets table
  await db.exec(`
    CREATE TABLE IF NOT EXISTS pockets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE NOT NULL,
      balance REAL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  // Create transactions table (replaces expenses)
  await db.exec(`
    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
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
  `);

  // Small key/value store (last used pocket, ...), monthly budgets, chats that get reminders
  await db.exec(`
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE IF NOT EXISTS budgets (category TEXT PRIMARY KEY, amount REAL NOT NULL);
    CREATE TABLE IF NOT EXISTS chats (jid TEXT PRIMARY KEY, last_seen TEXT NOT NULL);
  `);
  // WhatsApp display name of each chat, so "kirim rekap ke DAKA" can find it (added later: migrate old databases)
  if (!(await db.all('PRAGMA table_info(chats)')).some(c => c.name === 'name')) await db.exec('ALTER TABLE chats ADD COLUMN name TEXT');

  // Migrate old expenses data if exists
  await migrateOldData();

  console.log('✅ Database initialized');
};

// Migrate old expenses table to new transactions table
async function migrateOldData() {
  const oldTable = await db.get(`
    SELECT name FROM sqlite_master WHERE type='table' AND name='expenses'
  `);

  if (oldTable) {
    console.log('🔄 Migrating old expenses data...');

    // Get default pocket or create "Cash"
    let defaultPocket = await db.get('SELECT id FROM pockets WHERE name = ?', 'Cash');
    if (!defaultPocket) {
      const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
      const result = await db.run(
        'INSERT INTO pockets (name, balance, created_at, updated_at) VALUES (?, ?, ?, ?)',
        'Cash', 0, now, now
      );
      defaultPocket = { id: result.lastID };
    }

    // Migrate expenses to transactions
    const oldExpenses = await db.all('SELECT * FROM expenses');
    for (const exp of oldExpenses) {
      await db.run(`
        INSERT INTO transactions (type, note, amount, category, pocket_id, created_at, created_date)
        VALUES (?, ?, ?, ?, ?, ?, ?)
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
    'INSERT INTO pockets (name, balance, created_at, updated_at) VALUES (?, ?, ?, ?)',
    pocketName(name), initialBalance, now, now
  );
  return { id: result.lastID, name: pocketName(name), balance: initialBalance };
};

// Get pocket by name
export const getPocketByName = async (name) => {
  return await db.get("SELECT * FROM pockets WHERE REPLACE(name, ' ', '') = ?", pocketName(name).replace(/ /g, ''));
};

// Get pocket by ID
export const getPocketById = async (id) => {
  return await db.get('SELECT * FROM pockets WHERE id = ?', id);
};

// Get all pockets
export const getAllPockets = async () => {
  return await db.all('SELECT * FROM pockets ORDER BY name');
};

// Update pocket balance
export const updatePocketBalance = async (pocketId, newBalance) => {
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  return await db.run(
    'UPDATE pockets SET balance = ?, updated_at = ? WHERE id = ?',
    newBalance, now, pocketId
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
    'UPDATE pockets SET name = ?, updated_at = ? WHERE id = ?',
    pocketName(newName), now, id
  );
};

// Delete pocket
export const deletePocket = async (id) => {
  return await db.run('DELETE FROM pockets WHERE id = ?', id);
};

// ==================== TRANSACTION FUNCTIONS ====================

// Add transaction (generic)
export const addTransaction = async (data) => {
  const now = dayjs();
  const createdAt = now.format('YYYY-MM-DD HH:mm:ss');
  const createdDate = now.format('YYYY-MM-DD');

  const result = await db.run(`
    INSERT INTO transactions (type, note, amount, category, sumber, pocket_id, pocket_to_id, reference_id, created_at, created_date)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `, data.type, data.note, data.amount, data.category || null, data.sumber || null, data.pocketId, data.pocketToId || null, data.referenceId || null, createdAt, createdDate);

  // Each row only moves its own pocket. A transfer is two rows (out + in),
  // so moving pocket_to here too would count the transfer twice.
  if (data.pocketId) {
    await adjustPocketBalance(data.pocketId, data.amount);
  }

  return { id: result.lastID, ...data, created_at: createdAt, created_date: createdDate };
};

// Add expense
export const addExpense = async (note, amount, category, pocketId) => {
  return await addTransaction({
    type: 'expense',
    note,
    amount: -Math.abs(amount), // negative for expense
    category,
    pocketId
  });
};

// Add income
export const addIncome = async (note, amount, sumber, pocketId) => {
  return await addTransaction({
    type: 'income',
    note,
    amount: Math.abs(amount), // positive for income
    sumber,
    pocketId
  });
};

// Add transfer
export const addTransfer = async (note, amount, fromPocketId, toPocketId) => {
  const absAmount = Math.abs(amount);

  // Outgoing transaction (negative)
  const outResult = await addTransaction({
    type: 'transfer',
    note: `Transfer ke ${(await getPocketById(toPocketId))?.name || 'pocket'}: ${note}`,
    amount: -absAmount,
    pocketId: fromPocketId,
    pocketToId: toPocketId
  });

  // Incoming transaction (positive) - separate record for proper accounting
  const inResult = await addTransaction({
    type: 'transfer',
    note: `Transfer dari ${(await getPocketById(fromPocketId))?.name || 'pocket'}: ${note}`,
    amount: absAmount,
    pocketId: toPocketId,
    pocketToId: fromPocketId,
    referenceId: outResult.id
  });

  // Update reference_id on outgoing
  await db.run('UPDATE transactions SET reference_id = ? WHERE id = ?', inResult.id, outResult.id);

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
    WHERE t.id = ?
  `, id);
};

// Get recent transactions
export const getRecentTransactions = async (limit = 10) => {
  return await db.all(`
    SELECT t.*, p.name as pocket_name, pt.name as pocket_to_name
    FROM transactions t
    LEFT JOIN pockets p ON t.pocket_id = p.id
    LEFT JOIN pockets pt ON t.pocket_to_id = pt.id
    ORDER BY t.created_at DESC, t.id DESC
    LIMIT ?
  `, limit);
};

// Get transactions by date range
export const getTransactionsByRange = async (startDate, endDate) => {
  return await db.all(`
    SELECT t.*, p.name as pocket_name, pt.name as pocket_to_name
    FROM transactions t
    LEFT JOIN pockets p ON t.pocket_id = p.id
    LEFT JOIN pockets pt ON t.pocket_to_id = pt.id
    WHERE t.created_date BETWEEN ? AND ?
    ORDER BY t.created_date DESC, t.created_at DESC
  `, startDate, endDate);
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
    WHERE type = 'expense' AND created_date BETWEEN ? AND ?
    GROUP BY category
    ORDER BY total DESC
  `, monthStart, monthEnd);

  // Total income by sumber
  const incomeBySumber = await db.all(`
    SELECT sumber, SUM(amount) as total, COUNT(*) as count
    FROM transactions
    WHERE type = 'income' AND created_date BETWEEN ? AND ?
    GROUP BY sumber
    ORDER BY total DESC
  `, monthStart, monthEnd);

  // Transfers
  const transfers = await db.all(`
    SELECT COUNT(*) as count, SUM(ABS(amount)) as total
    FROM transactions
    WHERE type = 'transfer' AND amount < 0 AND created_date BETWEEN ? AND ?
  `, monthStart, monthEnd);

  // Adjustments
  const adjustments = await db.all(`
    SELECT COUNT(*) as count
    FROM transactions
    WHERE type = 'adjustment' AND created_date BETWEEN ? AND ?
  `, monthStart, monthEnd);

  // Pocket balances
  const pockets = await getAllPockets();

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
    pockets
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
    WHERE t.created_date = ?
    ORDER BY t.created_at DESC, t.id DESC
  `, today);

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
    WHERE pocket_id = ? AND created_date BETWEEN ? AND ?
    ORDER BY created_date, created_at
  `, pocketId, startDate, endDate);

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
    const pair = await db.get('SELECT * FROM transactions WHERE id = ?', tx.reference_id);
    if (pair) {
      await adjustPocketBalance(pair.pocket_id, -pair.amount);
      await db.run('DELETE FROM transactions WHERE id = ?', pair.id);
    }
  }

  return await db.run('DELETE FROM transactions WHERE id = ?', id);
};

// Export to array for Excel
export const exportTransactions = async (startDate, endDate) => {
  return await db.all(`
    SELECT t.*, p.name as pocket_name, pt.name as pocket_to_name
    FROM transactions t
    LEFT JOIN pockets p ON t.pocket_id = p.id
    LEFT JOIN pockets pt ON t.pocket_to_id = pt.id
    WHERE t.created_date BETWEEN ? AND ?
    ORDER BY t.created_date, t.created_at
  `, startDate, endDate);
};

// ==================== SETTINGS, BUDGETS, CHATS ====================

export const getSetting = async (key) => (await db.get('SELECT value FROM settings WHERE key = ?', key))?.value ?? null;

export const setSetting = async (key, value) =>
  db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, String(value));

export const setBudget = async (category, amount) =>
  db.run('INSERT INTO budgets (category, amount) VALUES (?, ?) ON CONFLICT(category) DO UPDATE SET amount = excluded.amount', category, amount);

export const deleteBudget = async (category) => db.run('DELETE FROM budgets WHERE category = ?', category);

export const getBudgets = async () => db.all('SELECT * FROM budgets ORDER BY category');

// Expense total per category between two dates (inclusive)
export const getExpenseByCategory = async (startDate, endDate) => db.all(`
  SELECT category, SUM(ABS(amount)) as total, COUNT(*) as count
  FROM transactions
  WHERE type = 'expense' AND created_date BETWEEN ? AND ?
  GROUP BY category
  ORDER BY total DESC
`, startDate, endDate);

export const touchChat = async (jid, name = null) =>
  db.run(`INSERT INTO chats (jid, last_seen, name) VALUES (?, ?, ?)
    ON CONFLICT(jid) DO UPDATE SET last_seen = excluded.last_seen, name = COALESCE(excluded.name, chats.name)`,
  jid, dayjs().format('YYYY-MM-DD HH:mm:ss'), name || null);

// Chats whose WhatsApp name is exactly this (case-insensitive)
export const findChatsByName = async (name) =>
  (await db.all('SELECT jid, name FROM chats WHERE LOWER(TRIM(name)) = LOWER(TRIM(?))', name));

export const getChats = async () => (await db.all('SELECT jid FROM chats')).map(r => r.jid);
