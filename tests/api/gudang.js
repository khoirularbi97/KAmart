// Uji API dua gudang: nota ke rumah tidak menambah stok jual, transfer rumah→toko, batas stok, batal transfer, opname per gudang.
const fs = require('fs');
const B = process.env.API || 'http://localhost:3999', tok = fs.readFileSync(process.env.TOK || 'tok.txt', 'utf8').trim();
const H = { authorization: 'Bearer ' + tok, 'content-type': 'application/json' };
const call = async (m, u, b) => { const r = await fetch(B + u, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
const prod = async (k) => (await call('GET', '/api/admin/data')).j.products.find((p) => p.kode === k);
const pub = async (k) => (await (await fetch(B + '/api/products')).json()).products.find((p) => p.kode === k);
const out = []; const rec = (id, ok, info) => { out.push(ok); console.log((ok ? 'LULUS ' : 'GAGAL ') + id + ' :: ' + info); };
const tgl = '2026-12-24';
(async () => {
  const p0 = await prod('D002');
  rec('GD-01 stok lama ada di gudang toko', p0.stock > 0 && p0.stokRumah === 0, `toko ${p0.stock}, rumah ${p0.stokRumah}`);
  const nb = await call('POST', '/api/admin/purchases', { date: tgl, supplier: 'Agen', gudang: 'rumah', items: [{ kode: 'D002', qty: 40, harga: 3000 }] });
  let p = await prod('D002'), pu = await pub('D002');
  rec('GD-02 nota ke gudang rumah tidak menambah stok jual', nb.s === 201 && p.stock === p0.stock && p.stokRumah === 40 && (!pu || pu.stock === p0.stock), `toko ${p.stock}, rumah ${p.stokRumah}, toko online ${pu && pu.stock}`);
  const tf = await call('POST', '/api/admin/transfers', { date: tgl, dari: 'rumah', ket: 'bawa ke PT', items: [{ kode: 'D002', qty: 15 }] });
  p = await prod('D002');
  rec('GD-03 transfer rumah → toko', tf.s === 201 && p.stock === p0.stock + 15 && p.stokRumah === 25, `toko ${p.stock}, rumah ${p.stokRumah}`);
  const lebih = await call('POST', '/api/admin/transfers', { date: tgl, dari: 'rumah', items: [{ kode: 'D002', qty: 26 }] });
  rec('GD-04 transfer melebihi stok gudang asal ditolak', lebih.s === 400 && /tinggal 25/.test(lebih.j.error), lebih.j.error);
  // Jual habis stok toko lalu batalkan transfer → ditolak
  const so = await call('POST', '/api/admin/orders', { customerName: '', pay: 'Tunai', cashExact: true, items: [{ kode: 'D002', qty: p.stock }] });
  const batal = await call('DELETE', '/api/admin/transfers/' + tf.j.batch);
  rec('GD-05 batal transfer yang barangnya sudah terjual ditolak', so.s === 201 && batal.s === 400, `${batal.s} ${batal.j.error}`);
  const jualLebih = await call('POST', '/api/admin/orders', { customerName: '', pay: 'Tunai', cashExact: true, items: [{ kode: 'D002', qty: 1 }] });
  rec('GD-06 stok rumah tidak bisa dijual', jualLebih.s === 400, `${jualLebih.s} ${jualLebih.j.error}`);
  // Hapus nota rumah saat sebagian sudah dipindah → ditolak; opname gudang rumah
  const hapusNota = await call('DELETE', '/api/admin/purchases/' + nb.j.id);
  const op = await call('POST', '/api/admin/opname', { date: tgl, gudang: 'rumah', items: [{ kode: 'D002', fisik: 23, alasan: 'rusak' }] });
  p = await prod('D002');
  rec('GD-07 hapus nota rumah yang sudah dipindah ditolak; opname rumah', hapusNota.s === 400 && op.s === 201 && p.stokRumah === 23 && p.stock === 0, `hapus ${hapusNota.s}: ${hapusNota.j.error} | rumah ${p.stokRumah}, toko ${p.stock}`);
  const t2 = await call('POST', '/api/admin/transfers', { date: tgl, dari: 'rumah', items: [{ kode: 'D002', qty: 3 }] });
  const b2 = await call('DELETE', '/api/admin/transfers/' + t2.j.batch);
  p = await prod('D002');
  const d = (await call('GET', '/api/admin/data')).j;
  rec('GD-08 batal transfer yang belum terjual; riwayat transfer', b2.s === 200 && p.stokRumah === 23 && d.transfers.some((x) => x.batch === tf.j.batch && x.dari === 'rumah' && x.ke === 'toko'), `rumah ${p.stokRumah}, ${d.transfers.length} baris transfer`);
  const n = out.filter(Boolean).length; console.log(n + '/' + out.length + ' lulus'); if (n !== out.length) process.exitCode = 1;
})();
