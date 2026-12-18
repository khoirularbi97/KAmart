// Uji nota pembelian (NB-*): buat, nomor urut, alokasi ongkir/diskon, ubah, hapus, validasi, kompatibilitas stok masuk lama.
const fs = require('fs');
const B = process.env.API || 'http://localhost:3999', tok = fs.readFileSync(process.env.TOK || 'tok.txt', 'utf8').trim();
const H = { authorization: 'Bearer ' + tok, 'content-type': 'application/json' };
const call = async (m, u, b) => { const r = await fetch(B + u, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
const data = () => call('GET', '/api/admin/data').then((r) => r.j);
const stok = (d, k) => d.products.find((p) => p.kode === k).stock;
const out = []; const rec = (id, ok, info) => { out.push({ id, ok }); console.log((ok ? 'LULUS ' : 'GAGAL ') + id + ' :: ' + info); };
const tgl = '2026-12-18';
(async () => {
  let d = await data(); const s0 = { D001: stok(d, 'D001'), D002: stok(d, 'D002'), M001: stok(d, 'M001') };
  // NB-01: 3 produk, ongkir 5.000, diskon 3.000 (contoh Shopee)
  const body = { date: tgl, supplier: 'Shopee', ref: '2412180ABC', ongkir: 5000, diskon: 3000, sumber: '', items: [{ kode: 'D001', qty: 24, harga: 2500 }, { kode: 'D002', qty: 12, harga: 3000 }, { kode: 'M001', qty: 5, harga: 9000 }] };
  let r = await call('POST', '/api/purchases'.replace('/api/', '/api/admin/'), body);
  const nb1 = r.j;
  d = await data();
  const baris = d.stockin.filter((x) => x.notaId === nb1.id);
  const totalModal = baris.reduce((a, x) => a + x.qty * x.harga, 0), totalStruk = 24 * 2500 + 12 * 3000 + 5 * 9000 + 5000 - 3000;
  rec('NB-01 buat nota 3 produk', r.s === 201 && /^NB-20261218-\d\d$/.test(nb1.kode) && baris.length === 3 && stok(d, 'D001') === s0.D001 + 24 && stok(d, 'D002') === s0.D002 + 12 && stok(d, 'M001') === s0.M001 + 5,
    `HTTP ${r.s}, ${nb1.kode}, ${baris.length} baris, stok D001 ${s0.D001}→${stok(d, 'D001')}`);
  rec('NB-02 ongkir−diskon masuk modal', baris.every((x) => x.harga >= x.hargaStruk && x.ref === '2412180ABC' && x.ongkir === 5000 && x.diskon === 3000 && x.tempat === 'Shopee') && Math.abs(totalModal - totalStruk) <= baris.reduce((a, x) => a + x.qty, 0) / 2,
    `total struk ${totalStruk}, Σ qty×modal ${totalModal}, harga struk→modal: ${baris.map((x) => x.hargaStruk + '→' + x.harga).join(', ')}`);
  // NB-03: nomor urut nota kedua di tanggal sama
  r = await call('POST', '/api/admin/purchases', { date: tgl, supplier: 'Agen Sinar', ref: 'F-0451', items: [{ kode: 'D003', qty: 10, harga: 2000 }], sumber: 'laci' });
  const nb2 = r.j;
  rec('NB-03 nomor nota berurutan', r.s === 201 && nb2.kode.slice(0, -2) === nb1.kode.slice(0, -2) && +nb2.kode.slice(-2) === +nb1.kode.slice(-2) + 1, `${nb1.kode} lalu ${nb2.kode}`);
  // NB-04: ubah nota (D001 24→30, hapus M001, ongkir jadi 0)
  r = await call('PUT', '/api/admin/purchases/' + nb1.id, { ...body, ongkir: 0, diskon: 0, items: [{ kode: 'D001', qty: 30, harga: 2500 }, { kode: 'D002', qty: 12, harga: 3000 }] });
  d = await data();
  const b2 = d.stockin.filter((x) => x.notaId === nb1.id);
  rec('NB-04 ubah isi nota', r.s === 200 && b2.length === 2 && stok(d, 'D001') === s0.D001 + 30 && stok(d, 'M001') === s0.M001 && b2.every((x) => x.harga === x.hargaStruk),
    `HTTP ${r.s}, ${b2.length} baris, stok D001 ${stok(d, 'D001')}, M001 ${stok(d, 'M001')}`);
  // NB-05: jual 29 Good Day lewat kasir, lalu nota tidak boleh dikurangi/dihapus sampai stok minus
  const so = await call('POST', '/api/admin/orders', { customerName: '', pay: 'Tunai', cashExact: true, items: [{ kode: 'D001', qty: s0.D001 + 29 }] });
  const turun = await call('PUT', '/api/admin/purchases/' + nb1.id, { ...body, ongkir: 0, diskon: 0, items: [{ kode: 'D001', qty: 10, harga: 2500 }, { kode: 'D002', qty: 12, harga: 3000 }] });
  const hapus = await call('DELETE', '/api/admin/purchases/' + nb1.id);
  rec('NB-05 tolak ubah/hapus yang membuat stok minus', so.s === 201 && turun.s === 400 && hapus.s === 400 && /minus/.test(turun.j.error) && /minus/.test(hapus.j.error), `ubah: ${turun.j.error} | hapus: ${hapus.j.error}`);
  // NB-06: hapus nota yang barangnya belum terjual
  const s3 = stok(await data(), 'D003');
  r = await call('DELETE', '/api/admin/purchases/' + nb2.id); d = await data();
  rec('NB-06 hapus nota', r.s === 200 && stok(d, 'D003') === s3 - 10 && !d.stockin.some((x) => x.notaId === nb2.id), `HTTP ${r.s}, stok D003 ${s3}→${stok(d, 'D003')}`);
  // NB-07: validasi
  const v = await Promise.all([
    call('POST', '/api/admin/purchases', { date: tgl, items: [] }),
    call('POST', '/api/admin/purchases', { date: tgl, items: [{ kode: 'TIDAKADA', qty: 1, harga: 1000 }] }),
    call('POST', '/api/admin/purchases', { date: tgl, diskon: 99999, items: [{ kode: 'D001', qty: 1, harga: 1000 }] }),
    call('POST', '/api/admin/purchases', { date: tgl, items: [{ kode: 'D001', qty: 0, harga: 1000 }] }),
    call('POST', '/api/admin/purchases', { date: 'kemarin', items: [{ kode: 'D001', qty: 1, harga: 1000 }] }),
  ]);
  rec('NB-07 validasi nota', v.every((x) => x.s === 400), v.map((x) => x.s + ' ' + x.j.error).join(' | '));
  // NB-08: endpoint stok masuk lama tetap jalan dan membuat nota satu baris
  r = await call('POST', '/api/admin/stockin', { date: tgl, kode: 'B001', qty: 6, harga: 4000, tempat: 'Warung Bu Siti' }); d = await data();
  const lama = d.stockin.find((x) => x.nota === r.j.kode);
  rec('NB-08 stok masuk lama jadi nota 1 baris (nomor nota yang dihapus tidak dipakai ulang)', r.s === 201 && r.j.kode !== nb2.kode && lama && lama.kode === 'B001' && lama.tempat === 'Warung Bu Siti', `HTTP ${r.s}, ${r.j.kode}`);
  const lulus = out.filter((x) => x.ok).length; console.log(lulus + '/' + out.length + ' lulus'); if (lulus !== out.length) process.exitCode = 1;
})();
