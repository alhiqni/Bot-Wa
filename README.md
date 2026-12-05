# 💰 Bot Keuangan WhatsApp

Asisten pencatat keuangan pribadi lewat WhatsApp. Cukup chat seperti ngobrol biasa, bot yang mencatat, menghitung saldo, dan mengingatkan.

## ✨ Fitur

- **Catat dengan bahasa santai**: `makan siang 25rb`, `kopi 18k gopay`, `bensin 1,5jt bri`, `makan 20k, parkir 5k cash`.
- **Langsung tersimpan + undo**: tidak perlu jawab "ya" untuk setiap catatan. Salah? Balas `undo`.
- **Terasa hidup**: reaksi emoji di pesanmu, indikator "sedang mengetik", balasan yang bervariasi.
- **Pilih dengan sekali tap**: pilihan pocket, transaksi yang mau dikoreksi, dan konfirmasi dikirim sebagai **poll WhatsApp**. Membalas dengan mengetik juga tetap bisa.
- **Pocket** (cash, gopay, bri, ...): saldo per dompet, transfer antar pocket, koreksi saldo. Kalau pocket tidak disebut, bot memakai pocket terakhir.
- **Rekap bergambar**: `rekap` mengirim grafik donat + progress bar per kategori. `rekap nov 2026` untuk bulan lain.
- **Budget**: `budget makan 1.5jt`. Bot memperingatkan saat budget terpakai 80% dan saat habis.
- **Pengingat otomatis**: tiap jam 21.00 (ringkasan hari ini atau pengingat kalau belum mencatat), laporan mingguan tiap Senin 08.00, dan rekap bulan lalu tiap tanggal 1.
- **AI Gemini (opsional, gratis)**: memahami kalimat bebas ("isi bensin goceng"), membaca **foto struk**, dan **voice note**.
- **Halaman status** di `http://localhost:3000`: tanda bot menyala, QR untuk login, log terakhir, dan tombol restart.

## 🚀 Cara menjalankan (Windows)

1. Install [Node.js](https://nodejs.org) versi 20 atau lebih baru (pilih LTS).
2. Double-click **`start-bot.bat`**.
   - Pertama kali, paket akan diinstall otomatis (beberapa menit).
   - Halaman status terbuka sendiri di browser.
3. Saat status **"Perlu scan QR"**, buka WhatsApp di HP → **Perangkat tertaut** → **Tautkan perangkat**, lalu scan QR di halaman status.
4. Status berubah menjadi **🟢 Bot ONLINE**. Kirim `help` ke nomor bot.

Jendela hitam `start-bot.bat` harus tetap terbuka (boleh di-minimize). Kalau bot crash, otomatis menyala lagi dalam 5 detik. Tutup jendela itu untuk mematikan bot.

**Menyala otomatis saat laptop hidup:** tekan `Win + R`, ketik `shell:startup`, Enter. Lalu buat shortcut `start-bot.bat` ke folder yang terbuka.

**Supaya laptop tidak tidur:** Settings → System → Power → atur *Sleep* ke **Never** saat dicolok.

## 🤖 Mengaktifkan Gemini (gratis)

Tanpa Gemini, bot tetap jalan normal. Gemini menambah tiga kemampuan: kalimat bebas, baca struk yang jauh lebih akurat, dan voice note.

1. Buka https://aistudio.google.com/apikey, login dengan akun Google, klik **Create API key**, lalu salin key-nya.
2. Di folder bot, salin `.env.example` menjadi `.env`.
3. Isi baris `GEMINI_API_KEY=` dengan key tadi, lalu simpan.
4. Restart bot (tombol 🔄 di halaman status). Kotak "AI Gemini" berubah menjadi **Aktif ✅**.

Catatan: di paket gratis, Google bisa memakai data yang dikirim untuk meningkatkan layanannya. Yang dikirim hanya pesan yang tidak dipahami bot, foto struk, dan voice note.

## 💬 Contoh chat

| Kamu | Bot |
|---|---|
| `kopi 18k gopay` | ✅ 🍽 Noted! *kopi* 18rb (GOPAY). Sisa GOPAY Rp 182.000. Salah? Balas *undo* |
| `undo` | ↩️ Oke, dibatalkan: kopi 18rb |
| `terima 5jt ke bri dari gaji` | 💰 Asik, ada pemasukan 5jt ke BRI! |
| `transfer bri ke gopay 200rb` | Konfirmasi + poll *ya / batal* |
| `saldo` · `saldo cash` | Daftar pocket / detail satu pocket |
| `hari` · `rekap` · `rekap nov` | Ringkasan hari ini / grafik bulanan |
| `budget` · `budget makan 1.5jt` | Progress budget per kategori |
| `koreksi` | Poll 10 transaksi terakhir untuk diubah atau dihapus |
| `hapus` · `hapus 12` | Hapus transaksi terakhir / transaksi #12 |
| `koreksi saldo cash 480rb` | Samakan saldo dengan uang sebenarnya |
| `batal` | Keluar dari pertanyaan bot kapan saja |
| 📷 foto struk | Daftar item + total, lalu pilih pocket |
| 🎤 voice note | Transkrip, lalu dicatat (butuh Gemini) |

Angka bisa ditulis `50000`, `50rb`, `50k`, `50 ribu`, `1.5jt`, `1,5jt`, atau `50.000`.

## ⚙️ Pengaturan (`.env`)

| Nama | Default | Arti |
|---|---|---|
| `GEMINI_API_KEY` | kosong | Key Gemini. Kosong = AI mati. |
| `GEMINI_MODEL` | `gemini-flash-latest` | Model Gemini yang dipakai. |
| `REMINDER_TIME` | `21:00` | Jam pengingat harian. |
| `PORT` | `3000` | Port halaman status. |

## 📁 Struktur

```
src/
  index.js     Alur chat, perintah, poll, pengingat
  parser.js    Memahami pesan ("makan 25rb cash")
  database.js  SQLite: pocket, transaksi, budget
  gemini.js    AI Gemini (opsional)
  ocr.js       Baca struk tanpa AI (tesseract)
  status.js    Halaman status http://localhost:3000
data/          Database (dibuat otomatis, tidak ikut ke Git)
.baileys_auth/ Sesi login WhatsApp (RAHASIA, tidak ikut ke Git)
start-bot.bat  Klik dua kali untuk menjalankan
```

## 🔧 Masalah umum

- **Status "Logout"**: hapus folder `.baileys_auth`, lalu restart dan scan QR lagi.
- **Halaman status bilang "Program bot MATI"**: jendela `start-bot.bat` tertutup. Jalankan lagi.
- **Rekap tanpa gambar**: grafik dibuat oleh quickchart.io dan butuh internet. Tanpa internet, rekap dikirim sebagai teks.
- **Poll tidak merespons saat di-tap**: balas dengan mengetik pilihannya. Hasilnya sama.
- **Bot berhenti dengan kode 403**: nomor sedang dibatasi WhatsApp. Matikan bot sampai pembatasan selesai, jangan dijalankan ulang terus.

## ⚠️ Catatan

- Bot memakai [Baileys](https://github.com/WhiskeySockets/Baileys), library WhatsApp tidak resmi. Jangan dipakai untuk spam.
- Pakai **nomor khusus untuk bot**, bukan nomor pribadi. WhatsApp bisa membatasi atau memblokir nomor yang dipakai klien tidak resmi.
- Supaya tidak terlihat seperti bot, bot ini: membaca pesan dulu, menunggu sebentar, menampilkan "mengetik" lebih lama untuk balasan yang lebih panjang, mengirim satu per satu per chat, tidak membalas grup/status/broadcast/saluran, dan mengirim pengingat terjadwal dengan jeda antar chat. Ini **mengurangi** risiko, tapi tidak bisa menghilangkannya.
- Semua orang yang chat ke nomor bot melihat data keuangan yang sama dan ikut menerima pengingat. Berikan nomornya hanya ke orang yang dipercaya.
- Jangan pernah upload folder `.baileys_auth` atau file `.env` ke mana pun.
