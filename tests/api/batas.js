// K-01: pesanan/pengajuan tunai beruntun dari satu alamat harus dibatasi (batas bawaan).
const B = process.env.API || 'http://localhost:3999';
const post = (u, b) => fetch(B + u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.status);
const hitung = (a) => a.reduce((m, s) => ((m[s] = (m[s] || 0) + 1), m), {});
(async () => {
  const samaNama = []; for (let i = 0; i < 8; i++) samaNama.push(await post('/api/orders', { customerName: 'Spam', items: [{ kode: 'G001', qty: 1 }], pay: 'Tunai' }));
  const bedaNama = []; for (let i = 0; i < 40; i++) bedaNama.push(await post('/api/orders', { customerName: 'Spam ' + i, items: [{ kode: 'D001', qty: 1 }], pay: 'Tunai' }));
  const tunai = []; for (let i = 0; i < 25; i++) tunai.push(await post('/api/tunai', { jenis: 'tarik', nominal: 10000, customerName: 'Spam T' + i, rekening: 'BCA 1234567890 a.n. TOKO UJI', cara: 'manual' }));
  const tok = require('fs').readFileSync(process.env.TOK || 'tok.txt', 'utf8').trim();
  const d = await fetch(B + '/api/admin/data', { headers: { authorization: 'Bearer ' + tok } }).then((r) => r.json());
  const gd = d.products.find((p) => p.kode === 'D001').stock;
  if (hitung(samaNama)[429] !== 3 || !hitung(bedaNama)[429] || hitung(tunai)[429] !== 5) process.exitCode = 1;
  console.log('8 pesanan nama sama:', JSON.stringify(hitung(samaNama)), '| 40 pesanan nama beda:', JSON.stringify(hitung(bedaNama)), '| 25 pengajuan tunai:', JSON.stringify(hitung(tunai)), '| stok Good Day tersisa:', gd);
})();
