// Mengisi instans DEMO KAmart dengan data fiktif untuk dosen/penguji.
// Semua nama, nomor rekening, dan transaksi di sini karangan, bukan data toko asli.
//
// Pakai (di VPS, sesudah API demo jalan dengan database kosong dan AUTO_SEED=false):
//   DEMO_API=https://api-demo-kamart.scurebot.site DEMO_USER=dosen DEMO_PASS='<sandi demo>' node backend/scripts/isi-demo.js
//
// Pengaman: skrip menolak berjalan bila alamat API tidak memuat "demo" atau "localhost",
// atau bila database sudah berisi pesanan, supaya tidak pernah mengisi toko asli.
const API = (process.env.DEMO_API || '').replace(/\/$/, '');
const USER = process.env.DEMO_USER || '';
const PASS = process.env.DEMO_PASS || '';

if (!/demo|localhost|127\.0\.0\.1/.test(API)) {
  console.error('Ditolak: DEMO_API harus alamat instans demo (memuat "demo") atau localhost.');
  process.exit(1);
}
if (!USER || !PASS) {
  console.error('Isi DEMO_USER dan DEMO_PASS sesuai ADMIN_USERNAME dan sandi instans demo.');
  process.exit(1);
}

let H = { 'content-type': 'application/json' };
const j = async (m, u, b) => {
  const r = await fetch(API + u, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined });
  const t = await r.json().catch(() => ({}));
  if (r.status >= 300) throw new Error(m + ' ' + u + ' → ' + r.status + ' ' + (t.error || JSON.stringify(t)));
  return t;
};
const hari = (n) => { const d = new Date(Date.now() - n * 864e5); return d.toISOString().slice(0, 10); };

const PRODUK = [
  // kode, nama, kategori, satuan, modal, jual, stok toko, stok rumah
  ['M001', 'Pop Mie Ayam', 'Makanan', 'cup', 5000, 6000, 24, 24],
  ['M002', 'Mie Sedap Goreng', 'Makanan', 'pcs', 2800, 3500, 30, 40],
  ['M003', 'Chitato 68g', 'Makanan', 'pcs', 8500, 11000, 12, 0],
  ['M004', 'Roti Sobek Coklat', 'Makanan', 'pcs', 7000, 9000, 8, 0],
  ['D001', 'Good Day Cappuccino', 'Minuman', 'sachet', 1500, 2000, 40, 60],
  ['D002', 'Le Minerale 600ml', 'Minuman', 'botol', 3000, 4000, 24, 48],
  ['D003', 'Teh Pucuk 350ml', 'Minuman', 'botol', 3000, 4000, 24, 24],
  ['D004', 'Kopi Kapal Api Mix', 'Minuman', 'sachet', 1700, 2000, 30, 30],
  ['S001', 'Gula Pasir 1kg', 'Sembako', 'pcs', 16000, 18000, 5, 5],
  ['S002', 'Minyak Goreng 1L', 'Sembako', 'pcs', 17000, 19000, 6, 6],
  ['K001', 'Sabun Mandi Batang', 'Kebutuhan', 'pcs', 3500, 5000, 10, 0],
  ['K002', 'Tisu Wajah 250s', 'Kebutuhan', 'pcs', 9000, 12000, 6, 0],
];
const PEMBELI = ['Budi (Line 1)', 'Sari (QC)', 'Andre (Gudang)', 'Rina (Painting)', 'Yoga (Molding)', 'Dewi (Admin)'];

(async () => {
  const login = await j('POST', '/api/auth/login', { username: USER, password: PASS });
  H = { ...H, authorization: 'Bearer ' + login.token };
  const awal = await j('GET', '/api/admin/data');
  if ((awal.orders || []).length) {
    console.error('Ditolak: database ini sudah berisi ' + awal.orders.length + ' pesanan. Isi demo hanya untuk database kosong.');
    process.exit(1);
  }

  for (const [kode, name, cat, unit, modal, jual] of PRODUK) {
    await j('PUT', '/api/admin/products/' + kode, { name, cat, unit, modal, jual, min: 3, online: true, isNew: true });
  }
  // Satu nota pembelian ke gudang Sanly (toko) dan satu ke gudang Rumah (cadangan).
  const baris = (i) => PRODUK.filter((p) => p[i] > 0).map((p) => ({ kode: p[0], qty: p[i], harga: p[4] }));
  await j('POST', '/api/admin/purchases', { date: hari(20), supplier: 'Grosir Maju Jaya', ref: 'GMJ-0101', ongkir: 10000, diskon: 0, gudang: 'toko', items: baris(6) });
  await j('POST', '/api/admin/purchases', { date: hari(20), supplier: 'Grosir Maju Jaya', ref: 'GMJ-0102', ongkir: 0, diskon: 5000, gudang: 'rumah', items: baris(7) });

  // Rekening contoh layanan tunai (nomor karangan).
  const m = (await j('GET', '/api/admin/data')).master;
  m.tunai = { ...m.tunai, aktif: true, rekeningList: [
    { label: 'Bank Mandiri', nomor: '1112223334445', atas: 'KAMART DEMO', qr: true },
    { label: 'DANA', nomor: '081200001111', atas: 'KAMART DEMO', qr: true },
  ] };
  await j('PUT', '/api/admin/master', { master: m });

  // Pesanan contoh: belanja kasir (lunas) dan pesanan online dari pembeli fiktif.
  const pilih = (k, q) => ({ kode: k, qty: q });
  const kasir = [[pilih('M001', 2), pilih('D001', 3)], [pilih('D002', 2)], [pilih('M003', 1), pilih('D003', 1)], [pilih('S001', 1)], [pilih('D004', 4), pilih('M002', 2)]];
  for (const items of kasir) await j('POST', '/api/admin/orders', { customerName: '', pay: 'Tunai', cashExact: true, items });
  const online = [];
  for (let i = 0; i < 4; i++) {
    const [nama, line] = PEMBELI[i].replace(')', '').split(' (');
    const r = await j('POST', '/api/orders', { customerName: nama, customerLine: line, pay: 'Tunai', items: [pilih(PRODUK[i % 8][0], 1 + (i % 2)), pilih('D001', 1)] });
    online.push(r.order.id);
  }
  // Dua pesanan online sudah selesai dan lunas, dua masih di antrean untuk dicoba dosen.
  for (const id of online.slice(0, 2)) await j('PATCH', '/api/admin/orders/' + id, { stage: 3, paid: true }); // 3 = Selesai

  await j('POST', '/api/admin/expenses', { date: hari(3), ket: 'Kantong plastik', jumlah: 15000, sumber: 'laci' });
  await j('POST', '/api/admin/capital', { date: hari(25), jenis: 'setor', ket: 'Modal awal (contoh)', nominal: 1500000 });
  await j('POST', '/api/admin/assets', { nama: 'HP kasir (contoh)', date: hari(25), harga: 1800000, umurBulan: 36, nilaiSisa: 300000 });

  const d = await j('GET', '/api/admin/data');
  console.log('Isi demo selesai: ' + d.products.length + ' produk, ' + d.orders.length + ' pesanan, 2 nota pembelian (Sanly dan Rumah).');
})().catch((e) => { console.error('Gagal:', e.message); process.exit(1); });
