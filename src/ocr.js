// OCR Handler for receipt/struk processing
import { createWorker } from 'tesseract.js';
import { parseMessage } from './parser.js';

// Initialize Tesseract worker
let ocrWorker = null;

export const initOCR = async () => {
  if (!ocrWorker) {
    ocrWorker = await createWorker('ind', {
      logger: m => console.log('OCR:', m)
    });
  }
  return ocrWorker;
};

export const closeOCR = async () => {
  if (ocrWorker) {
    await ocrWorker.terminate();
    ocrWorker = null;
  }
};

// Extract text from image buffer
export const extractTextFromImage = async (imageBuffer) => {
  try {
    await initOCR();
    const { data: { text } } = await ocrWorker.recognize(imageBuffer);
    return text.trim();
  } catch (error) {
    console.error('OCR Error:', error);
    return null;
  }
};

// Parse struk text to extract expenses
export const parseStrukText = (text, knownPockets = []) => {
  if (!text || text.trim().length === 0) {
    return null;
  }

  const lines = text.split('\n').map(l => l.trim()).filter(l => l.length > 0);
  const expenses = [];

  for (const line of lines) {
    // Try to parse each line as expense
    const parsed = parseMessage(line, knownPockets);
    if (parsed && parsed.type === 'expense' && parsed.amount > 0) {
      expenses.push({
        ...parsed,
        originalLine: line
      });
    }
  }

  return expenses.length > 0 ? expenses : null;
};

// Enhanced struk parsing for common Indonesian receipt formats
export const parseIndonesianStruk = (text, knownPockets = []) => {
  if (!text || text.trim().length === 0) {
    return null;
  }

  const expenses = [];

  // Common patterns in Indonesian receipts
  // Pattern 1: "Item Name        1 x 25.000    25.000"
  // Pattern 2: "Item Name                    25.000"
  // Pattern 3: "Nasi Goreng     1    25000"

  const lines = text.split('\n').map(l => l.trim()).filter(l => l.length > 0);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Skip header/footer lines
    if (isHeaderOrFooter(line)) continue;

    // Try to extract item name and price
    const parsed = parseReceiptLine(line, i, lines);
    if (parsed) {
      expenses.push(parsed);
    }
  }

  return expenses.length > 0 ? expenses : null;
};

const isHeaderOrFooter = (line) => {
  const lower = line.toLowerCase();
  const skipKeywords = [
    'struk', 'receipt', 'nota', 'invoice',
    'terima kasih', 'thank you', 'tanggal', 'date',
    'waktu', 'time', 'kasir', 'cashier',
    'total', 'bayar', 'kembalian', 'change',
    'diskon', 'discount', 'ppn', 'tax',
    'tunai', 'cash', 'kartu', 'card', 'edc',
    'toko', 'store', 'alamat', 'address',
    'telp', 'phone', 'npwp'
  ];
  return skipKeywords.some(kw => lower.includes(kw));
};

const parseReceiptLine = (line, index, allLines) => {
  // Try to find price pattern: numbers with dots/commas
  const pricePatterns = [
    /(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{2})?)\s*$/,  // price at end
    /(\d{1,3}(?:[.,]\d{3})*)\s*$/,                 // integer price at end
    /(\d+(?:[.,]\d{2})?)\s*$/,                     // simple price at end
  ];

  let price = null;
  let name = line;

  for (const pattern of pricePatterns) {
    const match = line.match(pattern);
    if (match) {
      price = parseFloat(match[1].replace(/[.,]/g, ''));
      name = line.replace(pattern, '').trim();
      break;
    }
  }

  // If no price at end, check if next line has price
  if (!price && index + 1 < allLines.length) {
    const nextLine = allLines[index + 1];
    const nextMatch = nextLine.match(/^(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{2})?)\s*$/);
    if (nextMatch) {
      price = parseFloat(nextMatch[1].replace(/[.,]/g, ''));
    }
  }

  if (!price || price < 1000 || price > 10000000) {
    return null;
  }

  // Clean item name
  name = name
    .replace(/\d+\s*x\s*\d+/gi, '')           // remove "1 x 25000"
    .replace(/\d+\s*[xX]\s*\d+/gi, '')
    .replace(/\d+\s*pcs?/gi, '')
    .replace(/[.,]/g, '')                     // remove dots/commas from name
    .replace(/\s+/g, ' ')
    .trim();

  if (name.length < 2 || name.length > 100) {
    return null;
  }

  // Try to parse with existing parser
  const testInput = `${name} ${price}`;
  const parsed = parseMessage(testInput, []);

  return {
    name: parsed?.note || name,
    amount: price,
    category: parsed?.category || 'lain',
    originalLine: line,
    originalText: testInput
  };
};