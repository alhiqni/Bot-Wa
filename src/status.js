// Tiny status page at http://localhost:3000 so you can see at a glance that the bot is alive.
import http from 'http';

export const status = {
  state: 'starting',        // starting | qr | connecting | online | offline | logged_out
  qr: null,
  startedAt: new Date().toISOString(),
  connectedAt: null,
  lastMessageAt: null,
  messagesHandled: 0,
  gemini: false,
  logs: []
};

// Keep the last 40 console lines for the page
for (const level of ['log', 'error']) {
  const original = console[level].bind(console);
  console[level] = (...args) => {
    original(...args);
    const line = args.map(a => (a instanceof Error ? a.message : typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
    status.logs.push(`${new Date().toLocaleTimeString('id-ID')}  ${line}`.slice(0, 300));
    if (status.logs.length > 40) status.logs.shift();
  };
}

const page = `<!doctype html>
<html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Bot Keuangan WA</title>
<script src="https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js"></script>
<style>
  body{font-family:system-ui,Segoe UI,sans-serif;background:#0f172a;color:#e2e8f0;margin:0;padding:24px;display:flex;justify-content:center}
  .card{background:#1e293b;border-radius:16px;padding:28px;max-width:560px;width:100%;box-shadow:0 10px 30px #0006}
  h1{margin:0 0 4px;font-size:22px} .muted{color:#94a3b8;font-size:14px}
  .state{display:flex;align-items:center;gap:14px;margin:22px 0;font-size:26px;font-weight:700}
  .dot{width:22px;height:22px;border-radius:50%;background:#64748b}
  .online .dot{background:#22c55e;box-shadow:0 0 0 0 #22c55e;animation:pulse 2s infinite}
  .qr .dot,.connecting .dot,.starting .dot{background:#eab308}
  .offline .dot,.logged_out .dot{background:#ef4444}
  @keyframes pulse{0%{box-shadow:0 0 0 0 #22c55e88}70%{box-shadow:0 0 0 14px #22c55e00}100%{box-shadow:0 0 0 0 #22c55e00}}
  .grid{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:18px}
  .box{background:#0f172a;border-radius:10px;padding:12px} .box b{display:block;font-size:18px;margin-top:4px}
  #qr{background:#fff;padding:14px;border-radius:12px;width:fit-content;margin:0 auto 18px}
  pre{background:#020617;border-radius:10px;padding:12px;font-size:12px;max-height:260px;overflow:auto;white-space:pre-wrap}
  button{background:#334155;color:#e2e8f0;border:0;border-radius:8px;padding:10px 14px;cursor:pointer;font-size:14px}
  button:hover{background:#475569}
</style></head><body><div class="card">
<h1>💰 Bot Keuangan WA</h1><div class="muted">Halaman ini memperbarui diri setiap 3 detik.</div>
<div id="state" class="state starting"><span class="dot"></span><span id="label">Memulai…</span></div>
<div id="qrwrap" style="display:none"><p>Buka WhatsApp → <b>Perangkat tertaut</b> → <b>Tautkan perangkat</b>, lalu scan:</p><div id="qr"></div></div>
<div class="grid">
  <div class="box">Berjalan sejak<b id="since">-</b></div>
  <div class="box">Pesan terakhir<b id="last">-</b></div>
  <div class="box">Pesan diproses<b id="count">0</b></div>
  <div class="box">AI Gemini<b id="gemini">-</b></div>
</div>
<details><summary class="muted">Log terakhir</summary><pre id="logs"></pre></details>
<p><button onclick="if(confirm('Restart bot sekarang?'))fetch('/restart',{method:'POST'})">🔄 Restart bot</button></p>
</div>
<script>
const labels={starting:'Memulai…',qr:'Perlu scan QR',connecting:'Menghubungkan…',online:'Bot ONLINE',offline:'Terputus, mencoba lagi…',logged_out:'Logout: hapus folder .baileys_auth lalu restart'};
const fmt=t=>t?new Date(t).toLocaleString('id-ID',{dateStyle:'medium',timeStyle:'short'}):'-';
let lastQr=null;
async function tick(){
  try{
    const s=await (await fetch('/status.json')).json();
    document.getElementById('state').className='state '+s.state;
    document.getElementById('label').textContent=labels[s.state]||s.state;
    document.getElementById('since').textContent=fmt(s.connectedAt||s.startedAt);
    document.getElementById('last').textContent=fmt(s.lastMessageAt);
    document.getElementById('count').textContent=s.messagesHandled;
    document.getElementById('gemini').textContent=s.gemini?'Aktif ✅':'Belum diatur';
    document.getElementById('logs').textContent=s.logs.join('\\n');
    const wrap=document.getElementById('qrwrap');
    wrap.style.display=s.state==='qr'&&s.qr?'block':'none';
    if(s.qr&&s.qr!==lastQr&&window.QRCode){lastQr=s.qr;const el=document.getElementById('qr');el.innerHTML='';new QRCode(el,{text:s.qr,width:260,height:260});}
  }catch{
    document.getElementById('state').className='state offline';
    document.getElementById('label').textContent='Program bot MATI';
  }
}
tick();setInterval(tick,3000);
</script></body></html>`;

export const startStatusServer = (port = Number(process.env.PORT) || 3000) => {
  http.createServer((req, res) => {
    if (req.url === '/status.json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(status));
    } else if (req.url === '/restart' && req.method === 'POST') {
      res.end('ok');
      console.log('🔄 Restart diminta dari halaman status');
      // start-bot.bat / pm2 starts it again
      setTimeout(() => process.exit(0), 300);
    } else {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(page);
    }
  }).listen(port, '127.0.0.1', () => console.log(`🖥  Status bot: http://localhost:${port}`))
    .on('error', (err) => console.error('Status page gagal jalan:', err.message));
};
