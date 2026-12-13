// Uji kontrol akses dan injeksi SQL dasar pada server uji sendiri.
const fs = require('fs');
const B = process.env.API || 'http://localhost:3999';
const src = fs.readFileSync(require('path').join(__dirname, '../../backend/src/server.js'), 'utf8');
const routes = [...src.matchAll(/admin\.(get|post|put|patch|delete)\('([^']+)'/g)].map((m) => [m[1].toUpperCase(), '/api/admin' + m[2].replace(/:[a-z]+/gi, 'X1')]);
(async () => {
  const bad = []; const tokPalsu = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoiYWRtaW4ifQ.palsu';
  for (const [m, u] of routes) {
    for (const h of [{}, { authorization: 'Bearer ' + tokPalsu }]) {
      const r = await fetch(B + u, { method: m, headers: { 'content-type': 'application/json', ...h }, body: m === 'GET' ? undefined : '{}' });
      if (r.status !== 401) bad.push(m + ' ' + u + ' -> ' + r.status);
    }
  }
  if (bad.length) process.exitCode = 1;
  console.log('rute admin diuji:', routes.length, 'x2 (tanpa token, token palsu); tidak ditolak 401:', bad.length ? bad.join('; ') : 'tidak ada');
  // Injeksi SQL pada masukan publik
  const inj = ["' OR '1'='1", "x'; DROP TABLE orders;--", '1 UNION SELECT * FROM customers'];
  const res = [];
  for (const s of inj) {
    const a = await fetch(B + '/api/orders/lookup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tokens: [s] }) }).then((r) => r.json());
    const b2 = await fetch(B + '/api/tunai/lookup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tokens: [s] }) }).then((r) => r.json());
    const c = await fetch(B + '/api/orders', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ customerName: 'Uji', items: [{ kode: s, qty: 1 }], pay: 'Tunai' }) });
    res.push(`lookup pesanan ${(a.orders || []).length} baris, lookup tunai ${(b2.items || []).length} baris, pesan kode palsu HTTP ${c.status}`);
  }
  const tok = fs.readFileSync(process.env.TOK || 'tok.txt', 'utf8').trim();
  const d = await fetch(B + '/api/admin/data', { headers: { authorization: 'Bearer ' + tok } }).then((r) => r.json());
  if (!Array.isArray(d.orders) || res.some((x) => !/^lookup pesanan 0 baris, lookup tunai 0 baris, pesan kode palsu HTTP 4/.test(x))) process.exitCode = 1;
  console.log('injeksi SQL:', res.join(' | '), '| tabel orders masih ada:', Array.isArray(d.orders), d.orders.length, 'pesanan');
})();
