import { parseMessage, parseCommand } from '../src/parser.js';
import {
  initDb,
  createPocket,
  getPocketByName,
  getAllPockets,
  addExpense,
  addIncome,
  getMonthlySummary,
  getTodaySummary
  , asUser, createUser
} from '../src/database.js';

console.log('🧪 TESTING SCENARIOS\n');
console.log('='.repeat(60));

await initDb();
// Every query belongs to a user (accounts per WhatsApp number)
const testUser = await createUser(`test-${Date.now()}@s.whatsapp.net`, 'Tes', null);
await asUser(testUser.id, async () => {

// Clean test DB
await createPocket('test_cleanup', 0);

const mockPockets = ['cash', 'gopay', 'bri'];

console.log('\n📋 SCENARIO 1: User tanpa pocket → expense langsung');
console.log('-'.repeat(50));

// Simulate parsing "makan 23k dari cash" where cash doesn't exist
const parsed1 = parseMessage('makan 23k dari cash', mockPockets);
console.log('Input: "makan 23k dari cash"');
console.log('Parsed:', JSON.stringify(parsed1, null, 2));

// Check pocket exists
const pocketCash = await getPocketByName('cash');
console.log('Pocket cash exists:', !!pocketCash);

console.log('\n📋 SCENARIO 2: Multiple commands dalam 1 chat');
console.log('-'.repeat(50));

const multiInputs = [
  'makan 23k dari cash; cek saldo',
  'setup pocket cash 500000 makan 23k dari cash',
  'makan 23k dari cash tambah saldo gopay 100k dari gaji',
  'help rekap hari'
];

for (const input of multiInputs) {
  const parsed = parseMessage(input, mockPockets);
  const cmd = parseCommand(input);
  console.log(`\nInput: "${input}"`);
  if (Array.isArray(parsed)) {
    console.log(`  parseMessage: [${parsed.map(p => p.type).join(', ')}]`);
  } else {
    console.log(`  parseMessage: ${parsed?.type || 'null'}`);
  }
  console.log(`  parseCommand: ${cmd?.command || 'null'}`);
}

console.log('\n📋 SCENARIO 3: Multi-user isolation');
console.log('-'.repeat(50));

// Test: each user should have separate session
const userSessions = new Map();

const getSession = (userId) => {
  if (!userSessions.has(userId)) {
    userSessions.set(userId, { step: 'idle', data: {} });
  }
  return userSessions.get(userId);
};

// Simulate user A
const sessionA = getSession('628111111111@s.whatsapp.net');
sessionA.step = 'confirm';
sessionA.data = { action: 'expense', amount: 50000 };

// Simulate user B
const sessionB = getSession('628222222222@s.whatsapp.net');
sessionB.step = 'idle';

console.log('User A session:', JSON.stringify(sessionA));
console.log('User B session:', JSON.stringify(sessionB));
console.log('Isolated:', sessionA !== sessionB && sessionA.step !== sessionB.step);

console.log('\n📋 SCENARIO 4: Random chat tanpa command');
console.log('-'.repeat(50));

const randomInputs = [
  'hai',
  'apa kabar',
  'test',
  '123',
  'halo bot',
  'oke thanks',
  'baik',
  'siap'
];

for (const input of randomInputs) {
  const parsed = parseMessage(input, mockPockets);
  const cmd = parseCommand(input);
  console.log(`"${input}" → parseMessage: ${parsed?.type || 'null'}, parseCommand: ${cmd?.command || 'null'}`);
}

console.log('\n' + '='.repeat(60));
console.log('✅ SCENARIO TESTS COMPLETED');
});
