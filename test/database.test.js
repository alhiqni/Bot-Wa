import { initDb, createPocket, getPocketByName, getAllPockets, updatePocketBalance, addExpense, addIncome, addTransfer, addAdjustment, getMonthlySummary, getTodaySummary, getRecentTransactions, deleteTransaction, exportTransactions, asUser, createUser } from '../src/database.js';
import dayjs from 'dayjs';

console.log('🧪 TESTING DATABASE\n');
console.log('='.repeat(50));

await initDb();
// Every query belongs to a user (accounts per WhatsApp number)
const testUser = await createUser(`test-${Date.now()}@s.whatsapp.net`, 'Tes', null);
await asUser(testUser.id, async () => {

// Clean start - delete all
await createPocket('test_cleanup', 0);

// Test 1: Create pockets
console.log('\n📋 Test 1: Create pockets');
const cash = await createPocket('cash', 500000);
console.log(`✅ Cash created: ${cash.id} - ${cash.balance}`);

const gopay = await createPocket('gopay', 100000);
console.log(`✅ GoPay created: ${gopay.id} - ${gopay.balance}`);

const bri = await createPocket('bri', 2000000);
console.log(`✅ BRI created: ${bri.id} - ${bri.balance}`);

// Test 2: Get pockets
console.log('\n📋 Test 2: Get pockets');
const allPockets = await getAllPockets();
console.log(`✅ Total pockets: ${allPockets.length}`);
allPockets.forEach(p => console.log(`   ${p.name}: ${p.balance}`));

// Test 3: Add expense
console.log('\n📋 Test 3: Add expense');
const exp1 = await addExpense('Makan siang', 25000, 'makanan', cash.id);
console.log(`✅ Expense added: ${exp1.id} - ${exp1.note} - ${exp1.amount}`);

const exp2 = await addExpense('Bensin', 50000, 'transport', gopay.id);
console.log(`✅ Expense added: ${exp2.id} - ${exp2.note} - ${exp2.amount}`);

// Test 4: Add income
console.log('\n📋 Test 4: Add income');
const inc1 = await addIncome('Gaji bulan ini', 5000000, 'gaji', bri.id);
console.log(`✅ Income added: ${inc1.id} - ${inc1.note} - ${inc1.amount}`);

// Test 5: Add transfer
console.log('\n📋 Test 5: Add transfer');
const trf = await addTransfer('Ke GoPay', 100000, bri.id, gopay.id);
console.log(`✅ Transfer out: ${trf.out.id} - ${trf.out.amount}`);
console.log(`✅ Transfer in: ${trf.in.id} - ${trf.in.amount}`);

// Test 6: Add adjustment
console.log('\n📋 Test 6: Add adjustment');
const adj = await addAdjustment('Koreksi manual', 480000, cash.id);
console.log(`✅ Adjustment: ${adj.id} - ${adj.amount}`);

// Test 7: Check balances
console.log('\n📋 Test 7: Check balances after transactions');
const updatedPockets = await getAllPockets();
updatedPockets.forEach(p => console.log(`   ${p.name}: ${p.balance}`));

// Test 8: Monthly summary
console.log('\n📋 Test 8: Monthly summary');
const summary = await getMonthlySummary();
console.log(`✅ Month: ${summary.month}`);
console.log(`   Total Expense: ${summary.totalExpense}`);
console.log(`   Total Income: ${summary.totalIncome}`);
console.log(`   Net Flow: ${summary.netFlow}`);
console.log(`   Expense by category:`);
summary.expenseByCategory.forEach(c => console.log(`     ${c.category}: ${c.total} (${c.count}x)`));
console.log(`   Income by sumber:`);
summary.incomeBySumber.forEach(s => console.log(`     ${s.sumber}: ${s.total} (${s.count}x)`));
console.log(`   Transfers: ${summary.transferCount}x (${summary.transferTotal})`);
console.log(`   Adjustments: ${summary.adjustmentCount}x`);

// Test 9: Today summary
console.log('\n📋 Test 9: Today summary');
const today = await getTodaySummary();
console.log(`✅ Date: ${today.date}`);
console.log(`   Expense: ${today.totalExpense} (${today.expenseCount})`);
console.log(`   Income: ${today.totalIncome} (${today.incomeCount})`);
console.log(`   Transfers: ${today.transferCount}`);
console.log(`   Adjustments: ${today.adjustmentCount}`);
today.transactions.forEach(t => {
  const icon = t.type === 'expense' ? '💸' : t.type === 'income' ? '💵' : t.type === 'transfer' ? '🔄' : '✏️';
  console.log(`   ${icon} ${t.note} - ${t.amount} (${t.pocket_name})`);
});

// Test 10: Recent transactions
console.log('\n📋 Test 10: Recent transactions');
const recent = await getRecentTransactions(5);
recent.forEach((t, i) => {
  console.log(`   ${i+1}. ${t.type} - ${t.note} - ${t.amount} (${t.pocket_name})`);
});

// Test 11: Delete transaction
console.log('\n📋 Test 11: Delete transaction');
const del = await deleteTransaction(exp1.id);
console.log(`✅ Deleted expense ${exp1.id}: ${del.changes} rows`);

// Test 12: Export
console.log('\n📋 Test 12: Export transactions');
const exported = await exportTransactions(
  dayjs().startOf('month').format('YYYY-MM-DD'),
  dayjs().endOf('month').format('YYYY-MM-DD')
);
console.log(`✅ Exported ${exported.length} transactions`);

console.log('\n' + '='.repeat(50));
console.log('🎉 ALL DATABASE TESTS COMPLETED!');
});
