// Uji API modal & aset: setoran, prive, validasi, aset + pelepasan, dompet yang dipakai tidak bisa dihapus.
const fs = require('fs');
const B = process.env.API || 'http://localhost:3999', tok = fs.readFileSync(process.env.TOK || 'tok.txt', 'utf8').trim();
const H = { authorization: 'Bearer ' + tok, 'content-type': 'application/json' };
const call = async (m, u, b) => { const r = await fetch(B + u, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
const out = []; const rec = (id, ok, info) => { out.push(ok); console.log((ok ? 'LULUS ' : 'GAGAL ') + id + ' :: ' + info); };
(async () => {
  const dp = (await call('GET', '/api/admin/dompet')).j, w = await call('POST', '/api/admin/wallets', { nama: 'Rek Modal', jenis: 'bank' });
  const wid = w.j.wallet.id;
  const s1 = await call('POST', '/api/admin/capital', { date: '2026-10-01', jenis: 'setor', ket: 'Modal awal', nominal: 1000000, dompet: wid });
  const s2 = await call('POST', '/api/admin/capital', { date: '2026-12-01', jenis: 'prive', ket: 'ambil pribadi', nominal: 50000 });
  rec('MA-01 setoran modal dan prive', s1.s === 201 && s1.j.item.dompet === wid && s2.s === 201 && s2.j.item.dompet === '', `${s1.s}, ${s2.s}`);
  const v = await Promise.all([
    call('POST', '/api/admin/capital', { date: '2026-10-01', jenis: 'setor', ket: '', nominal: 1000 }),
    call('POST', '/api/admin/capital', { date: '2026-10-01', jenis: 'setor', ket: 'x', nominal: 0 }),
    call('POST', '/api/admin/assets', { nama: 'HP', date: '2026-10-15', harga: 1000, umurBulan: 0 }),
    call('POST', '/api/admin/assets', { nama: 'HP', date: '2026-10-15', harga: 1000, umurBulan: 12, nilaiSisa: 2000 }),
    call('POST', '/api/admin/assets', { nama: '', date: '2026-10-15', harga: 1000, umurBulan: 12 }),
  ]);
  rec('MA-02 validasi modal & aset', v.every((x) => x.s === 400), v.map((x) => x.s + ' ' + x.j.error).join(' | '));
  const a = await call('POST', '/api/admin/assets', { nama: 'HP kasir', date: '2026-10-15', harga: 3000000, umurBulan: 36, nilaiSisa: 600000, dompet: wid });
  const lepas = await call('PUT', '/api/admin/assets/' + a.j.item.id, { ...a.j.item, dilepas: true, tglLepas: '2026-10-01', nilaiLepas: 100 });
  const lepas2 = await call('PUT', '/api/admin/assets/' + a.j.item.id, { ...a.j.item, dilepas: true, tglLepas: '2026-12-20', nilaiLepas: 2500000 });
  rec('MA-03 aset dan pelepasan (tanggal dilepas tidak boleh sebelum beli)', a.s === 201 && lepas.s === 400 && lepas2.s === 200 && lepas2.j.item.dilepas && lepas2.j.item.nilaiLepas === 2500000, `${a.s}, ${lepas.s} ${lepas.j.error}, ${lepas2.s}`);
  const d = (await call('GET', '/api/admin/data')).j;
  rec('MA-04 data admin memuat modal & aset', d.capital.length === 2 && d.assets.length === 1, `${d.capital.length} modal, ${d.assets.length} aset`);
  const del = await call('DELETE', '/api/admin/wallets/' + wid);
  await call('DELETE', '/api/admin/capital/' + s2.j.item.id);
  const d2 = (await call('GET', '/api/admin/data')).j;
  rec('MA-05 dompet yang dipakai modal/aset tidak bisa dihapus; hapus catatan', del.s === 409 && d2.capital.length === 1 && dp.wallets.length > 0, `hapus dompet ${del.s}, sisa ${d2.capital.length} catatan`);
  const n = out.filter(Boolean).length; console.log(n + '/' + out.length + ' lulus'); if (n !== out.length) process.exitCode = 1;
})();
