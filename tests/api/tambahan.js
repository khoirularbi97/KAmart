// Test case tambahan (Pertemuan 13) untuk modul yang belum tercakup: opname, stok masuk ubah/hapus,
// modal ulang & HPP, voucher, pelanggan, kasbon, pengeluaran, foto produk.
const fs = require('fs');
const B = process.env.API || 'http://localhost:3999', tok = fs.readFileSync(process.env.TOK || 'tok.txt', 'utf8').trim();
const HA = { authorization: 'Bearer ' + tok, 'content-type': 'application/json' };
const call = async (m, u, b, a) => { const r = await fetch(B + u, { method: m, headers: a ? HA : { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); const ct = r.headers.get('content-type') || ''; return { st: r.status, j: ct.includes('json') ? await r.json().catch(() => ({})) : {}, ct, len: +(r.headers.get('content-length') || 0) }; };
const data = async () => (await call('GET', '/api/admin/data', null, true)).j;
const stok = async (k) => (await data()).products.find((p) => p.kode === k).stock;
const out = []; const rec = (id, t, ok) => { out.push({ id, aktual: t, status: ok ? 'Lulus' : 'Gagal' }); console.log((ok ? 'LULUS ' : 'GAGAL ') + id + ' :: ' + t); };
const today = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10), bulan = today.slice(0, 7);
(async () => {
  // Stok opname
  { const s0 = await stok('B002'); const r = await call('POST', '/api/admin/opname', { date: today, items: [{ kode: 'B002', fisik: s0 - 2, alasan: 'rusak' }] }, true); const s1 = await stok('B002');
    const neg = await call('POST', '/api/admin/opname', { date: today, items: [{ kode: 'B002', fisik: -1 }] }, true);
    rec('TC-15-01', `Opname Minyak: sistem ${s0}, fisik ${s0 - 2} → HTTP ${r.st}, stok ${s1}; fisik −1 → HTTP ${neg.st} "${neg.j.error}"`, r.st < 300 && s1 === s0 - 2 && neg.st === 400);
    const batch = r.j.batch;
    const del = batch ? await call('DELETE', '/api/admin/opname/' + encodeURIComponent(batch), null, true) : { st: 0 }; const s2 = await stok('B002');
    rec('TC-15-02', `Hapus opname batch ${batch}: HTTP ${del.st}, stok kembali ${s2}`, del.st === 200 && s2 === s0); }
  // Stok masuk: ubah & hapus
  { const d = await data(); const si = d.stockin.find((x) => x.kode === 'D003'); const s0 = await stok('D003');
    const r = await call('PUT', '/api/admin/stockin/' + si.id, { date: String(si.date).slice(0, 10), kode: 'D003', qty: si.qty + 6, harga: si.harga, tempat: si.tempat }, true); const s1 = await stok('D003');
    const r0 = await call('PUT', '/api/admin/stockin/' + si.id, { date: String(si.date).slice(0, 10), kode: 'D003', qty: 0, harga: si.harga }, true);
    rec('TC-16-01', `Ubah stok masuk Teh Pucuk +6: HTTP ${r.st}, stok ${s0} → ${s1}; jumlah 0 → HTTP ${r0.st} "${r0.j.error}"`, r.st === 200 && s1 === s0 + 6 && r0.st === 400); }
  { await call('POST', '/api/admin/stockin', { date: today, kode: 'P001', qty: 3, harga: 3000, tempat: 'Uji' }, true);
    const si = (await data()).stockin.filter((x) => x.kode === 'P001').sort((a, b) => b.id - a.id)[0];
    await call('POST', '/api/admin/orders', { items: [{ kode: 'P001', qty: (await stok('P001')) }], pay: 'Tunai', cashIn: 999999 }, true);
    const r = await call('DELETE', '/api/admin/stockin/' + si.id, null, true);
    rec('TC-16-02', `Hapus stok masuk yang barangnya sudah terjual: HTTP ${r.st} "${r.j.error}"`, r.st === 400 && /sudah terjual/.test(r.j.error)); }
  { await call('POST', '/api/admin/stockin', { date: today, kode: 'P002', qty: 2, harga: 3000, tempat: 'Uji' }, true);
    const si = (await data()).stockin.filter((x) => x.kode === 'P002').sort((a, b) => b.id - a.id)[0]; const s0 = await stok('P002');
    const r = await call('DELETE', '/api/admin/stockin/' + si.id, null, true); const s1 = await stok('P002');
    rec('TC-16-03', `Hapus stok masuk yang belum terjual: HTTP ${r.st}, stok ${s0} → ${s1}`, r.st === 200 && s1 === s0 - 2); }
  // Modal ulang dan HPP
  { await call('POST', '/api/orders', { customerName: 'Uji Modal', items: [{ kode: 'M001', qty: 1 }], pay: 'Tunai' }); const r = await call('POST', '/api/admin/products/M001/remodal', { modal: 9000, month: bulan, setProduct: true }, true); const m = (await data()).products.find((p) => p.kode === 'M001');
    const neg = await call('POST', '/api/admin/products/M001/remodal', { modal: -1 }, true);
    const h = await call('POST', '/api/admin/hpp/rehitung', { month: bulan }, true);
    rec('TC-17-01', `Modal ulang Chitato Rp9.000 untuk ${bulan}: HTTP ${r.st}, ${r.j.updated} pesanan diperbarui; modal produk tetap ${m.modal} (rata-rata stok masuk); modal −1 → HTTP ${neg.st}; hitung ulang HPP ${bulan}: HTTP ${h.st}`, r.st === 200 && r.j.updated >= 1 && m.modal === 8500 && neg.st === 400 && h.st === 200); }
  // Voucher
  { const now = Date.now();
    await call('PUT', '/api/admin/promos/uji-voucher', { tipe: 'voucher', nama: 'Voucher Uji', voucher: 'HEMAT5', jenis: 'nominal', nilai: 5000, minBelanja: 20000, kuota: 1, mulai: new Date(now - 36e5).toISOString(), selesai: new Date(now + 36e5).toISOString() }, true);
    const v = await call('POST', '/api/promos/voucher', { code: 'hemat5' }); const x = await call('POST', '/api/promos/voucher', { code: 'TIDAKADA' });
    const o = await call('POST', '/api/orders', { customerName: 'Uji Voucher', items: [{ kode: 'B001', qty: 1 }, { kode: 'M001', qty: 1 }], pay: 'Tunai', voucher: 'HEMAT5' });
    const o2 = await call('POST', '/api/orders', { customerName: 'Uji Voucher 2', items: [{ kode: 'B001', qty: 1 }, { kode: 'M001', qty: 1 }], pay: 'Tunai', voucher: 'HEMAT5' });
    rec('TC-06-03', `Cek HEMAT5: HTTP ${v.st}; kode salah: HTTP ${x.st}; pesanan pertama total ${o.j.order && o.j.order.total} (HTTP ${o.st}); kedua (kuota 1): HTTP ${o2.st} "${o2.j.error}"`, v.st === 200 && x.st === 400 && o.st === 201 && o2.st === 400); }
  // Pelanggan dan kasbon
  { const a = await call('POST', '/api/admin/customers', { name: 'Uji Pelanggan', line: 'Painting' }, true); const b = await call('POST', '/api/admin/customers', { name: 'Uji Pelanggan' }, true); const k = await call('POST', '/api/admin/customers', { name: ' ' }, true);
    rec('TC-18-01', `Tambah pelanggan: HTTP ${a.st}; nama sama: HTTP ${b.st} "${b.j.error}"; nama kosong: HTTP ${k.st}`, a.st < 300 && b.st === 409 && k.st === 400); }
  { await call('POST', '/api/admin/orders', { items: [{ kode: 'G001', qty: 2 }], pay: 'Kasbon', customerName: 'Uji Pelanggan' }, true);
    const before = (await data()).orders.filter((o) => o.customerName === 'Uji Pelanggan' && !o.paid).length;
    const r = await call('POST', '/api/admin/kasbon/settle', { name: 'Uji Pelanggan' }, true);
    const after = (await data()).orders.filter((o) => o.customerName === 'Uji Pelanggan' && !o.paid).length;
    rec('TC-18-02', `Kasbon Uji Pelanggan: belum lunas ${before} → lunas semua (HTTP ${r.st}), sisa ${after}`, before >= 1 && r.st === 200 && after === 0); }
  // Pengeluaran
  { const a = await call('POST', '/api/admin/expenses', { date: today, ket: 'Plastik kresek', jumlah: 15000 }, true); const b = await call('POST', '/api/admin/expenses', { date: today, ket: 'Uji', jumlah: 0 }, true); const c = await call('POST', '/api/admin/expenses', { date: today, ket: '', jumlah: 1000 }, true);
    rec('TC-19-01', `Pengeluaran Rp15.000: HTTP ${a.st}; jumlah 0: HTTP ${b.st} "${b.j.error}"; keterangan kosong: HTTP ${c.st}`, a.st < 300 && b.st === 400 && c.st === 400); }
  // Foto produk
  { const png = 'data:image/png;base64,' + fs.readFileSync(require('path').join(__dirname, '../../frontend/favicon.png')).toString('base64');
    const p = (await data()).products.find((x) => x.kode === 'D001');
    const r = await call('PUT', '/api/admin/products/D001', { ...p, img: png }, true); const img = await fetch(B + '/api/products/D001/photo'); const bad = await call('PUT', '/api/admin/products/D001', { ...p, img: 'data:text/html;base64,PHNjcmlwdD4=' }, true);
    rec('TC-20-01', `Unggah foto PNG: HTTP ${r.st}, foto dibaca HTTP ${img.status} (${img.headers.get('content-type')}); berkas HTML disamarkan sebagai foto: HTTP ${bad.st} "${bad.j.error}"`, r.st === 200 && img.status === 200 && /image\//.test(img.headers.get('content-type')) && bad.st === 400); }
    const lulus = out.filter((x) => x.status === 'Lulus').length;
  console.log(lulus + '/' + out.length + ' lulus');
  if (lulus !== out.length) process.exitCode = 1;
})().catch((e) => { console.error('ERROR', e); process.exit(1); });
