import { parseMessage, parseCommand } from '../src/parser.js';

console.log('🧪 TESTING PARSER\n');
console.log('='.repeat(50));

// Mock pockets
const mockPockets = ['cash', 'gopay', 'bri', 'bca', 'mandiri'];

// Test cases
const testCases = [
  // Setup pocket
  { input: 'setup pocket cash 500000', expected: { type: 'setup_pocket', name: 'cash', balance: 500000 } },
  { input: 'buat pocket gopay 100rb', expected: { type: 'setup_pocket', name: 'gopay', balance: 100000 } },

  // Expense dengan pocket
  { input: 'makan 23k dari cash', expected: { type: 'expense', pocket: 'cash', amount: 23000, category: 'makanan' } },
  { input: 'beli kopi 25rb gopay', expected: { type: 'expense', pocket: 'gopay', amount: 25000, category: 'makanan' } },
  { input: 'transport 15.000 bri', expected: { type: 'expense', pocket: 'bri', amount: 15000, category: 'transport' } },
  { input: 'bayar listrik 500000 cash', expected: { type: 'expense', pocket: 'cash', amount: 500000, category: 'tagihan' } },

  // Expense tanpa pocket (should ask)
  { input: 'makan 50000', expected: { type: 'expense', pocket: null, amount: 50000, category: 'makanan' } },

  // Income
  { input: 'tambah saldo gopay 100k dari gaji', expected: { type: 'income', pocket: 'gopay', amount: 100000, sumber: 'gaji' } },
  { input: 'topup bri 2jt dari bonus', expected: { type: 'income', pocket: 'bri', amount: 2000000, sumber: 'bonus' } },
  { input: 'terima 500k cash dari hadiah', expected: { type: 'income', pocket: 'cash', amount: 500000, sumber: 'hadiah' } },

  // Transfer
  { input: 'transfer cash ke gopay 50000', expected: { type: 'transfer', fromPocket: 'cash', toPocket: 'gopay', amount: 50000 } },
  { input: 'pindah uang dari bri ke cash 1jt', expected: { type: 'transfer', fromPocket: 'bri', toPocket: 'cash', amount: 1000000 } },

  // Adjustment
  { input: 'koreksi saldo cash 480000', expected: { type: 'adjustment', pocket: 'cash', amount: 480000 } },

  // Commands
  { input: 'help', expected: { command: 'help' } },
  { input: 'rekap', expected: { command: 'rekap', args: '' } },
  { input: 'rekap nov 2026', expected: { command: 'rekap', args: 'nov 2026' } },
  { input: 'hari', expected: { command: 'today' } },
  { input: 'cek saldo', expected: { command: 'cek_saldo', pocket: null } },
  { input: 'cek saldo cash', expected: { command: 'cek_saldo', pocket: 'cash' } },
  { input: 'koreksi', expected: { type: 'command', command: 'koreksi', args: '' } }, // Now handled by exact command
  { input: 'hapus 5', expected: { command: 'hapus', id: 5 } },
];

let passed = 0;
let failed = 0;

for (const tc of testCases) {
  const result = parseMessage(tc.input, mockPockets);
  const cmdResult = parseCommand(tc.input);

  // Check if it's a command test (koreksi saldo is parsed by parseMessage, not parseCommand)
  const isCommandTest = ['help', 'rekap', 'hari', 'cek saldo', 'hapus'].some(c => tc.input.startsWith(c));

  let success = false;
  let actual = isCommandTest ? cmdResult : result;
  let expected = tc.expected;

  if (expected === null) {
    // Expect null result
    success = actual === null || (Array.isArray(actual) && actual.length === 0);
  } else if (isCommandTest) {
    success = actual && actual.command === expected.command;
    if (expected.args !== undefined) success = success && actual.args === expected.args;
    if (expected.pocket !== undefined) success = success && actual.pocket === expected.pocket;
    if (expected.id !== undefined) success = success && actual.id === expected.id;
  } else if (Array.isArray(actual)) {
    // Multiple commands
    success = actual.length > 0 && actual[0].type === expected.type;
    if (expected.pocket !== undefined) success = success && actual[0].pocket === expected.pocket;
    if (expected.amount !== undefined) success = success && actual[0].amount === expected.amount;
    if (expected.category !== undefined) success = success && actual[0].category === expected.category;
    if (expected.sumber !== undefined) success = success && actual[0].sumber === expected.sumber;
    if (expected.fromPocket !== undefined) success = success && actual[0].fromPocket === expected.fromPocket;
    if (expected.toPocket !== undefined) success = success && actual[0].toPocket === expected.toPocket;
    if (expected.name !== undefined) success = success && actual[0].name === expected.name;
    if (expected.balance !== undefined) success = success && actual[0].balance === expected.balance;
  } else {
    success = actual && actual.type === expected.type;
    if (expected.pocket !== undefined) success = success && actual.pocket === expected.pocket;
    if (expected.amount !== undefined) success = success && actual.amount === expected.amount;
    if (expected.category !== undefined) success = success && actual.category === expected.category;
    if (expected.sumber !== undefined) success = success && actual.sumber === expected.sumber;
    if (expected.fromPocket !== undefined) success = success && actual.fromPocket === expected.fromPocket;
    if (expected.toPocket !== undefined) success = success && actual.toPocket === expected.toPocket;
    if (expected.name !== undefined) success = success && actual.name === expected.name;
    if (expected.balance !== undefined) success = success && actual.balance === expected.balance;
  }

  if (success) {
    console.log(`✅ ${tc.input}`);
    passed++;
  } else {
    console.log(`❌ ${tc.input}`);
    console.log(`   Expected:`, JSON.stringify(expected));
    console.log(`   Actual:  `, JSON.stringify(actual));
    failed++;
  }
}

// Free-form multi-line chat with one pocket for everything, plus a typo'd pocket
const freeForm = [
  ['Aku habis makan batagor 10k\nBelu makan kucingan 30k\nLalu sarapan bubur ayam 10k\nSemua dari pocket uangmakan', [10000, 30000, 10000], 'uangmakan'],
  ['bakso 15k dari uangmakn', [15000], 'uangmakan']
];
// Multi-word pocket names: with or without spaces, typo'd, at the end, after "dari pocket", and as the shared last line
const multiWord = ['uang makan', 'dana senang senang', 'uang dana darurat', 'cash'];
const multiCases = [
  ['kopi 10k dari uang makan', [10000], 'uang makan'],
  ['kopi 10k dari uangmakan', [10000], 'uang makan'],
  ['kopi 10k uang makan', [10000], 'uang makan'],
  ['bakso 15k dari uang mkan', [15000], 'uang makan'],
  ['nonton 50rb dari pocket dana senang senang', [50000], 'dana senang senang'],
  ['batagor 10k\nkucingan 30k\nsemua dari pocket uang makan', [10000, 30000], 'uang makan']
];
for (const [input, amounts, pocket] of multiCases) {
  const out = [parseMessage(input, multiWord)].flat();
  const ok = out.length === amounts.length && out.every((a, i) => a.type === 'expense' && a.amount === amounts[i] && a.pocket === pocket);
  console.log(`${ok ? '✅' : '❌'} ${input.replace(/\n/g, ' | ')}`);
  if (ok) passed++; else { failed++; console.log('   Actual:  ', JSON.stringify(out)); }
}
for (const [input, expected] of [
  ['transfer dari uang dana darurat ke uang makan 100rb', { type: 'transfer', fromPocket: 'uang dana darurat', toPocket: 'uang makan', amount: 100000 }],
  ['setup pocket dana liburan 1jt', { type: 'setup_pocket', name: 'dana liburan', balance: 1000000 }],
  ['koreksi saldo uang makan 480rb', { type: 'adjustment', pocket: 'uang makan', amount: 480000 }]
]) {
  const out = parseMessage(input, multiWord);
  const ok = Object.entries(expected).every(([k, v]) => out?.[k] === v);
  console.log(`${ok ? '✅' : '❌'} ${input}`);
  if (ok) passed++; else { failed++; console.log('   Actual:  ', JSON.stringify(out)); }
}
for (const [input, amounts, pocket] of freeForm) {
  const out = [parseMessage(input, [...mockPockets, 'uangmakan'])].flat();
  const ok = out.length === amounts.length && out.every((a, i) => a.type === 'expense' && a.amount === amounts[i] && a.pocket === pocket);
  console.log(`${ok ? '✅' : '❌'} ${input.replace(/\n/g, ' | ')}`);
  if (ok) passed++; else { failed++; console.log('   Actual:  ', JSON.stringify(out)); }
}

console.log('\n' + '='.repeat(50));
console.log(`📊 RESULT: ${passed} passed, ${failed} failed`);
console.log(failed === 0 ? '🎉 ALL TESTS PASSED!' : '⚠️ SOME TESTS FAILED');