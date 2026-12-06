// Tiny status page at http://localhost:3000 so you can see at a glance that the bot is alive.
import http from 'http';
import { getUsers, getUserStats, ownerNeedsLink, userCode } from './database.js';

export const status = {
  state: 'starting',        // starting | qr | connecting | online | offline | logged_out
  qr: null,
  startedAt: new Date().toISOString(),
  connectedAt: null,
  lastMessageAt: null,
  messagesHandled: 0,
  gemini: false,
  logs: [],
  onUserAction: null // set by index.js: (userId, 'approve'|'block'|'unblock'|'owner') => { ok } | { error }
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
  .users{width:100%;border-collapse:collapse;font-size:14px;margin:8px 0 18px}
  .users td{padding:8px 6px;border-top:1px solid #334155;vertical-align:top}
  .users .acts{white-space:nowrap;text-align:right} .users button{padding:6px 10px;font-size:13px;margin-left:4px}
  .ok{background:#166534}.ok:hover{background:#15803d}.bad{background:#7f1d1d}.bad:hover{background:#991b1b}.gold{background:#854d0e}.gold:hover{background:#a16207}
  .tag{font-size:12px;padding:2px 8px;border-radius:99px;background:#334155} .tag.pending{background:#854d0e}.tag.active{background:#166534}.tag.blocked{background:#7f1d1d}.tag.approved{background:#1e40af}
  .note{background:#422006;border-radius:10px;padding:10px 12px;font-size:14px;margin:8px 0}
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
<div id="pendingnote" class="note" style="display:none;background:#854d0e;font-size:16px"></div>
<h2 style="font-size:17px;margin:20px 0 4px">👥 Nomor yang chat ke bot</h2>
<div id="ownernote" class="note" style="display:none">Belum ada admin, atau akun pemilik belum terhubung ke nomor. Chat ke bot dari nomormu, jawab namanya, lalu klik <b>👑 Ini nomorku</b> di baris nomormu. Nomor itu jadi admin.</div>
<table class="users"><tbody id="users"><tr><td class="muted">Memuat…</td></tr></tbody></table>
<details><summary class="muted">Log terakhir</summary><pre id="logs"></pre></details>
<p><button onclick="if(confirm('Restart bot sekarang?'))post('/restart')">🔄 Restart bot</button></p>
</div>
<script>
const labels={starting:'Memulai…',qr:'Perlu scan QR',connecting:'Menghubungkan…',online:'Bot ONLINE',offline:'Terputus, mencoba lagi…',logged_out:'Logout: hapus folder .baileys_auth lalu restart'};
const fmt=t=>t?new Date(t).toLocaleString('id-ID',{dateStyle:'medium',timeStyle:'short'}):'-';
let lastQr=null;
// The custom header makes other websites' requests fail (browsers won't send it cross-site without our permission)
const post=(url)=>fetch(url,{method:'POST',headers:{'X-Bot-Admin':'1'}});
const esc=t=>String(t??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const statusLabel={pending:'Minta akses',approved:'Tunggu sapaan $$$',active:'Aktif',blocked:'Diblokir'};
const askText={owner:'Jadikan nomor ini akun pemilik? Data lama pindah ke nomor ini.',approve:'Setujui akun ini? Bot belum membalas sampai kamu menyapanya manual dari HP bot dengan pesan berawalan $$$.',block:'Blokir akun ini? Bot tidak akan membalasnya lagi.',unblock:'Buka blokir akun ini?'};
async function act(id,action){
  if(!confirm(askText[action]))return;
  const r=await (await post('/users/'+id+'/'+action)).json().catch(()=>({error:'gagal'}));
  if(r.error)alert(r.error);
  loadUsers();
}
const btn=(cls,id,action,text)=>'<button class="'+cls+'" onclick="act('+id+',\\''+action+'\\')">'+text+'</button>';
async function loadUsers(){
  try{
    const d=await (await fetch('/users.json')).json();
    document.getElementById('ownernote').style.display=d.ownerNeedsLink?'block':'none';
    // New numbers only show up here (no WhatsApp message to the owner), so make them hard to miss
    const waiting=d.users.filter(u=>u.status==='pending');
    const pn=document.getElementById('pendingnote');
    pn.style.display=waiting.length?'block':'none';
    pn.innerHTML='🔔 <b>'+waiting.length+' nomor menunggu persetujuan:</b> '+waiting.map(u=>esc(u.label)).join(', ')+'. Mereka sudah kirim kata kunci #menyala babiku$. Setujui atau blokir di daftar bawah.';
    document.title=(waiting.length?'('+waiting.length+') ':'')+'Bot Keuangan WA';
    const rows=d.users.map(u=>{
      const b=[];
      if(d.ownerNeedsLink&&u.status==='pending')b.push(btn('gold',u.id,'owner','👑 Ini nomorku'));
      if(u.role!=='admin'&&u.status==='pending')b.push(btn('ok',u.id,'approve','✅ Setujui'));
      if(u.role!=='admin'&&u.status==='blocked')b.push(btn('ok',u.id,'unblock','✅ Buka blokir'));
      if(u.role!=='admin'&&u.status!=='blocked')b.push(btn('bad',u.id,'block','⛔ Blokir'));
      const hint=u.status==='approved'?'<br><span class="muted">Sapa manual dari HP bot: <b>$$$Hiii, selamat bot sudah aktif di kamu yaa! Kenalin dong siapa kamu, biar bot bisa manggil kamu 😊</b></span>':'';
      const where=u.phone?'+'+esc(u.phone):(u.jid?'nomor tersembunyi':'belum terhubung');
      return '<tr><td><b>'+esc(u.code)+' '+esc(u.label)+'</b>'+(u.role==='admin'?' 👑':'')+'<br><span class="muted">'+esc(u.wa_name||'')+' '+where+'<br>'+u.pockets+' pocket · '+u.transactions+' transaksi · terakhir '+fmt(u.last_seen)+'</span>'+hint+'</td>'+
        '<td><span class="tag '+esc(u.status)+'">'+(statusLabel[u.status]||esc(u.status))+'</span></td><td class="acts">'+b.join('')+'</td></tr>';
    });
    document.getElementById('users').innerHTML=rows.join('')||'<tr><td class="muted">Belum ada nomor.</td></tr>';
  }catch{}
}
loadUsers();setInterval(loadUsers,10000);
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

const json = (res, code, data) => {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
};

// Only this page may press the buttons: it sends X-Bot-Admin, and the request must come from localhost
const trustedPost = (req) => req.method === 'POST' && req.headers['x-bot-admin'] === '1' &&
  (!req.headers.origin || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.origin));

export const startStatusServer = (port = Number(process.env.PORT || 3000)) => {
  http.createServer(async (req, res) => {
    const userAction = req.url.match(/^\/users\/(\d+)\/(approve|block|unblock|owner)$/);
    if (req.url === '/status.json') {
      const { onUserAction, ...rest } = status;
      json(res, 200, rest);
    } else if (req.url === '/users.json') {
      try {
        const stats = Object.fromEntries((await getUserStats()).map(s => [s.id, s]));
        const users = (await getUsers()).map(u => ({
          id: u.id, code: userCode(u), label: u.name || u.wa_name || userCode(u), wa_name: u.wa_name, phone: u.phone, jid: Boolean(u.jid),
          role: u.role, status: u.status, last_seen: u.last_seen, pockets: stats[u.id]?.pockets || 0, transactions: stats[u.id]?.transactions || 0
        }));
        json(res, 200, { users, ownerNeedsLink: await ownerNeedsLink() });
      } catch (error) {
        json(res, 500, { error: error.message });
      }
    } else if (userAction) {
      if (!trustedPost(req) || !status.onUserAction) return json(res, 403, { error: 'Ditolak' });
      try {
        json(res, 200, await status.onUserAction(Number(userAction[1]), userAction[2]));
      } catch (error) {
        json(res, 500, { error: error.message });
      }
    } else if (req.url === '/restart') {
      if (!trustedPost(req)) return json(res, 403, { error: 'Ditolak' });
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
