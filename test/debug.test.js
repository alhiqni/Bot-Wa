import { parseMessage, splitCommands } from '../src/parser.js';

console.log('🔍 DEBUG SPLIT COMMANDS\n');

const testInputs = [
  'makan 23k dari cash; cek saldo',
  'makan 23k dari cash, cek saldo',
  'makan 23k dari cash lalu cek saldo',
  'makan 23k dari cash then cek saldo',
  'makan 23k dari cash dan cek saldo',
  'setup pocket cash 500000 makan 23k dari cash',
  'makan 23k dari cash tambah saldo gopay 100k dari gaji',
  'help rekap hari'
];

for (const input of testInputs) {
  console.log(`\nInput: "${input}"`);
  const commands = splitCommands(input);
  console.log('Split commands:', commands);

  const result = parseMessage(input, ['cash', 'gopay', 'bri']);
  console.log('Result:', JSON.stringify(result, null, 2));
}