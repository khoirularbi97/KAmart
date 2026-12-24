const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const webpush = require('web-push');
const db = require('./db');
const { migrate, seedIfEmpty } = require('./migrate');
const storage = require('./storage');
const midtrans = require('./midtrans');
const master = require('./master');
const promo = require('./promo');
const ai = require('./ai');
const hpp = require('./hpp');
const sandi = require('./sandi');

const PORT = Number(process.env.PORT || 3000);
const JWT_SECRET = process.env.JWT_SECRET;
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const ADMIN_PASSWORD_HASH = (process.env.ADMIN_PASSWORD_HASH || '').trim();
const AUTO_SEED = (process.env.AUTO_SEED || 'true') === 'true';

if (!JWT_SECRET || JWT_SECRET === 'ganti-dengan-teks-acak-panjang') {
  console.error('JWT_SECRET wajib diisi dengan teks acak (bukan nilai contoh).');
  process.exit(1);
}
if (JWT_SECRET.length < 32) console.warn('Peringatan: JWT_SECRET sebaiknya minimal 32 karakter acak (openssl rand -hex 32).');
/* Sandi admin: utamakan ADMIN_PASSWORD_HASH (scrypt, buat dengan `npm run hash-password`).
   ADMIN_PASSWORD teks biasa masih diterima demi kompatibilitas, tetapi langsung di-hash di memori. */
let ADMIN_HASH;
if (ADMIN_PASSWORD_HASH) {
  if (!sandi.isHash(ADMIN_PASSWORD_HASH)) {
    console.error('ADMIN_PASSWORD_HASH tidak valid. Buat ulang dengan: npm run hash-password');
    process.exit(1);
  }
  ADMIN_HASH = ADMIN_PASSWORD_HASH;
} else {
  if (ADMIN_PASSWORD.length < 8) {
    console.error('Isi ADMIN_PASSWORD_HASH (disarankan) atau ADMIN_PASSWORD minimal 8 karakter.');
    process.exit(1);
  }
  if (sandi.isWeak(ADMIN_PASSWORD)) {
    console.error('ADMIN_PASSWORD masih sandi contoh/umum. Ganti dengan sandi yang kuat.');
    process.exit(1);
  }
  console.warn('Peringatan: ADMIN_PASSWORD tersimpan sebagai teks biasa di .env. Disarankan pakai ADMIN_PASSWORD_HASH (npm run hash-password).');
  ADMIN_HASH = sandi.hashPassword(ADMIN_PASSWORD);
}

const VAPID_PUBLIC = process.env.VAPID_PUBLIC_KEY || '';
const VAPID_PRIVATE = process.env.VAPID_PRIVATE_KEY || '';
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'mailto:admin@scurebot.site';
const PUSH_ON = !!(VAPID_PUBLIC && VAPID_PRIVATE);
if (PUSH_ON) webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE);
else console.log('Web Push nonaktif: VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY belum diisi.');

const STAGES_MAX = 3;

/* ---------- helpers ---------- */
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (msg) => new HttpError(400, msg);
const ah = (fn) => (req, res, next) => fn(req, res, next).catch(next);
const str = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
const int = (v) => (Number.isFinite(+v) ? Math.round(+v) : NaN);

/* Stok per gudang. "stock" = gudang toko (PT Sanly), satu-satunya yang dijual di toko online dan kasir.
   "stok_rumah" = gudang rumah (cadangan, tidak dijual). Barang pindah antar gudang lewat stock_transfer. */
const PRODUCTS_SQL = `
  SELECT p.*, (COALESCE(si.qt, 0) - COALESCE(so.q, 0) + COALESCE(aj.qt, 0) + COALESCE(tf.qt, 0))::int AS stock,
    (COALESCE(si.qr, 0) + COALESCE(aj.qr, 0) + COALESCE(tf.qr, 0))::int AS stok_rumah
  FROM products p
  LEFT JOIN (SELECT kode, SUM(qty) FILTER (WHERE gudang <> 'rumah')::int AS qt, SUM(qty) FILTER (WHERE gudang = 'rumah')::int AS qr
             FROM stockin GROUP BY kode) si ON si.kode = p.kode
  LEFT JOIN (SELECT kode, SUM(qty) FILTER (WHERE gudang <> 'rumah')::int AS qt, SUM(qty) FILTER (WHERE gudang = 'rumah')::int AS qr
             FROM adjustments GROUP BY kode) aj ON aj.kode = p.kode
  LEFT JOIN (SELECT kode, SUM(CASE WHEN ke = 'toko' THEN qty WHEN dari = 'toko' THEN -qty ELSE 0 END)::int AS qt,
                    SUM(CASE WHEN ke = 'rumah' THEN qty WHEN dari = 'rumah' THEN -qty ELSE 0 END)::int AS qr
             FROM stock_transfer GROUP BY kode) tf ON tf.kode = p.kode
  LEFT JOIN (
    SELECT it->>'kode' AS kode, SUM((it->>'qty')::int)::int AS q
    FROM orders o CROSS JOIN LATERAL jsonb_array_elements(o.items) it
    WHERE o.stage >= 0
    GROUP BY 1
  ) so ON so.kode = p.kode`;

const mapProduct = (r) => ({
  kode: r.kode, name: r.name, cat: r.cat, unit: r.unit, modal: r.modal, jual: r.jual,
  min: r.min_stock, online: r.online, img: r.img, stock: Number(r.stock || 0), stokRumah: Number(r.stok_rumah || 0),
  createdAt: r.created_at || null, archived: !!r.archived,
});
const mapPublicProduct = (r) => {
  const p = mapProduct(r);
  delete p.modal;
  return p;
};
const mapOrder = (r) => ({
  id: r.id, code: r.code, source: r.source, createdAt: new Date(r.created_at).toISOString(),
  customerName: r.customer_name, customerLine: r.customer_line, items: r.items,
  total: r.total, modalTotal: r.modal_total, pay: r.pay, paid: r.paid,
  paidAt: r.paid_at ? new Date(r.paid_at).toISOString() : null, stage: r.stage,
  slot: r.slot, note: r.note, cashIn: r.cash_in, change: r.change_amt,
  subtotal: r.subtotal == null ? r.total : r.subtotal, diskon: r.diskon || [], voucher: r.voucher || '',
  review: r.review || null,
});
const mapPublicOrder = (r) => {
  const o = mapOrder(r);
  delete o.modalTotal;
  o.items = (o.items || []).map(({ modal, ...rest }) => rest);
  return o;
};
const mapCustomer = (r) => ({ id: String(r.id), name: r.name, line: r.line, wa: r.wa });
const mapClose = (r) => ({ date: r.date, modal: r.modal, tunai: r.tunai, kasbon: r.kasbon, keluar: r.keluar, belanja: r.belanja, ketKeluar: r.ket_keluar,
  seharusnya: r.seharusnya, fisik: r.fisik, selisih: r.selisih, pecahan: r.pecahan || {}, catatan: r.catatan, updatedAt: r.updated_at });
const mapAdj = (r) => ({ id: String(r.id), batch: r.batch, date: r.date, kode: r.kode, qty: r.qty, sistem: r.sistem, modal: r.modal, alasan: r.alasan, gudang: r.gudang || 'toko', createdAt: r.created_at });
const mapStock = (r) => ({ id: String(r.id), date: r.date, kode: r.kode, qty: r.qty, harga: r.harga, tempat: r.tempat, sumber: r.sumber || '', gudang: r.gudang || 'toko', createdAt: r.created_at,
  notaId: r.purchase_id != null ? String(r.purchase_id) : '', nota: r.nota_kode || '', ref: r.nota_ref || '', ongkir: r.nota_ongkir || 0, diskon: r.nota_diskon || 0,
  catatan: r.nota_catatan || '', hargaStruk: r.harga_struk != null ? r.harga_struk : r.harga });

/* Modal produk = rata-rata bergerak dari stok masuk (lihat hpp.js). kodes kosong = semua produk. */
async function recalcModal(q, kodes) {
  const all = !kodes;
  const arg = all ? [] : [kodes];
  const si = await q.query('SELECT * FROM stockin' + (all ? '' : ' WHERE kode = ANY($1)'), arg);
  const os = await q.query(all ? 'SELECT id, created_at, stage, items FROM orders WHERE stage >= 0'
    : "SELECT id, created_at, stage, items FROM orders o WHERE stage >= 0 AND EXISTS (SELECT 1 FROM jsonb_array_elements(o.items) it WHERE it->>'kode' = ANY($1))", arg);
  const pr = await q.query('SELECT kode, modal FROM products' + (all ? '' : ' WHERE kode = ANY($1)'), arg);
  const aj = await q.query('SELECT * FROM adjustments' + (all ? '' : ' WHERE kode = ANY($1)'), arg);
  const fb = {};
  pr.rows.forEach((r) => { fb[r.kode] = r.modal; });
  const r = hpp.hppReplay(si.rows.map(mapStock), os.rows.map((o) => ({ id: o.id, createdAt: o.created_at, stage: o.stage, items: o.items })), { fallback: fb, adjust: aj.rows.map(mapAdj) });
  for (const p of pr.rows) {
    const s = r.prod[p.kode];
    if (!s || s.avg == null) continue;
    const m = Math.round(s.avg);
    if (m !== p.modal) await q.query('UPDATE products SET modal = $2, updated_at = now() WHERE kode = $1', [p.kode, m]);
  }
}

async function findCustomer(client, name) {
  const { rows } = await client.query('SELECT * FROM customers WHERE lower(name) = lower($1)', [name]);
  return rows[0] || null;
}

/* Kirim notifikasi ke semua HP admin yang berlangganan. Langganan kedaluwarsa dihapus. */
async function pushAdmins(payload) {
  if (!PUSH_ON) return;
  const { rows } = await db.query('SELECT endpoint, p256dh, auth FROM push_subs');
  await Promise.all(rows.map(async (s) => {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify(payload),
        { TTL: 3600, urgency: 'high' },
      );
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) {
        await db.query('DELETE FROM push_subs WHERE endpoint = $1', [s.endpoint]).catch(() => {});
      } else {
        console.error('Push gagal:', e.statusCode || e.message);
      }
    }
  }));
}

function orderCode() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (const b of crypto.randomBytes(4)) s += abc[b % abc.length];
  return 'KA-' + s;
}

/**
 * Membuat pesanan dalam satu transaksi: mengunci baris produk, memeriksa stok,
 * mengambil harga dari database (bukan dari browser), lalu menyimpan.
 */
async function loadPromos(q) {
  const { rows } = await q.query('SELECT id, data FROM promos ORDER BY created_at');
  const list = rows.map((r) => Object.assign({ id: r.id }, r.data));
  if (list.some((p) => p.tipe === 'flash')) await isiTerjualFlash(q, list);
  return list;
}
// Jumlah unit yang sudah terjual dengan harga flash sale (pesanan batal tidak dihitung).
async function isiTerjualFlash(q, list) {
  const { rows } = await q.query("SELECT e->>'id' AS id, sum((e->>'qty')::int)::int AS n FROM orders, jsonb_array_elements(diskon) e WHERE stage >= 0 AND e->>'tipe' = 'flash' GROUP BY 1");
  const m = new Map(rows.map((r) => [r.id, r.n]));
  list.forEach((p) => { if (p.tipe === 'flash') p.terjual = m.get(p.id) || 0; });
}
const rpTxt = (n) => 'Rp' + Number(n).toLocaleString('id-ID');

async function createOrder({ items, source, customerName, customerLine, pay, slot, note, cashIn, cashExact, allowHidden, voucher }) {
  if (!Array.isArray(items) || items.length === 0) throw bad('Keranjang masih kosong.');
  if (items.length > 30) throw bad('Terlalu banyak jenis barang dalam satu pesanan.');
  const qtyByKode = new Map();
  for (const it of items) {
    const kode = str(it && it.kode, 40);
    const qty = int(it && it.qty);
    if (!kode || !Number.isInteger(qty) || qty < 1 || qty > 100) throw bad('Jumlah barang tidak valid.');
    qtyByKode.set(kode, (qtyByKode.get(kode) || 0) + qty);
  }
  if (!master.payFor(pay, source)) throw bad('Metode bayar tidak tersedia.');

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const kodes = [...qtyByKode.keys()];
    await client.query('SELECT kode FROM products WHERE kode = ANY($1) ORDER BY kode FOR UPDATE', [kodes]);
    const { rows } = await client.query(PRODUCTS_SQL + ' WHERE p.kode = ANY($1)', [kodes]);
    const byKode = new Map(rows.map((r) => [r.kode, r]));

    const lines = [];
    for (const [kode, qty] of qtyByKode) {
      const p = byKode.get(kode);
      if (!p || p.archived || (!allowHidden && (!p.online || !master.catOnline(p.cat)))) throw bad('Produk ' + kode + ' tidak tersedia.');
      if (Number(p.stock) < qty) throw bad('Stok ' + p.name + ' tinggal ' + Math.max(0, Number(p.stock)) + '.');
      lines.push({ kode, name: p.name, qty, price: p.jual, modal: p.modal });
    }
    // Promo dihitung di server (harga dari browser tidak dipakai).
    const promos = await loadPromos(client);
    const code = str(voucher, 20).toUpperCase();
    if (code) {
      const v = promos.find((x) => x.tipe === 'voucher' && x.voucher === code);
      if (v) {
        await client.query('SELECT id FROM promos WHERE id = $1 FOR UPDATE', [v.id]);
        if (v.kuota > 0) {
          const u = await client.query('SELECT count(*)::int AS n FROM orders WHERE voucher = $1 AND stage >= 0', [code]);
          if (u.rows[0].n >= v.kuota) throw bad('Kuota voucher ' + code + ' sudah habis.');
        }
      }
    }
    const now = new Date();
    // Flash sale: kunci promonya lalu hitung ulang yang sudah terjual, supaya kuota tidak terlampaui saat banyak yang pesan bersamaan.
    const flashIds = promos.filter((x) => x.tipe === 'flash' && promo.promoAktif(x, now) && qtyByKode.has(x.kode)).map((x) => x.id);
    if (flashIds.length) {
      await client.query('SELECT id FROM promos WHERE id = ANY($1) ORDER BY id FOR UPDATE', [flashIds]);
      await isiTerjualFlash(client, promos);
    }
    // Produk bonus (promo "beli X bonus Y") ikut dikunci supaya stoknya aman.
    const bonusKodes = [...new Set(promos.filter((x) => x.tipe === 'bonus' && promo.promoAktif(x, now) && qtyByKode.has(x.kode))
      .map((x) => x.bonusKode).filter((k) => k && !byKode.has(k)))];
    if (bonusKodes.length) {
      await client.query('SELECT kode FROM products WHERE kode = ANY($1) ORDER BY kode FOR UPDATE', [bonusKodes]);
      const extra = await client.query(PRODUCTS_SQL + ' WHERE p.kode = ANY($1)', [bonusKodes]);
      extra.rows.forEach((x) => byKode.set(x.kode, x));
    }
    const hasil = promo.hitungPromo(lines, promos, {
      voucher: code, rp: rpTxt, now,
      prod: (k) => byKode.get(k) || null,
      stock: (k) => Number((byKode.get(k) || {}).stock || 0),
    });
    if (hasil.voucherErr) throw bad(hasil.voucherErr);
    const finalLines = hasil.items.map((l) => {
      const o = { kode: l.kode, name: l.name, qty: l.qty, price: l.price, modal: l.modal };
      if (l.normal !== l.price) { o.normal = l.normal; o.promoId = l.promoId; }
      if (l.bonus) o.bonus = true;
      return o;
    });
    lines.length = 0;
    lines.push(...finalLines);
    const total = hasil.total;
    const subtotal = hasil.subtotal;
    const modalTotal = lines.reduce((s, l) => s + l.qty * l.modal, 0);
    const usedVoucher = hasil.diskon.some((d) => d.tipe === 'voucher') ? code : '';

    let name = customerName;
    let line = customerLine;
    if (pay === 'Kasbon') {
      const c = name ? await findCustomer(client, name) : null;
      if (!c) throw bad('Bayar pas gajian khusus pelanggan terdaftar.');
      name = c.name;
      if (!line) line = c.line;
    }
    let cash = null;
    let change = null;
    if (source === 'kasir' && pay === 'Tunai') {
      cash = cashExact ? total : int(cashIn);
      if (!Number.isInteger(cash) || cash < total) throw bad('Uang diterima kurang dari total.');
      change = cash - total;
    }
    const paid = source === 'kasir' && pay !== 'Kasbon';
    const stage = source === 'kasir' ? STAGES_MAX : 0;
    const id = crypto.randomUUID();
    const token = crypto.randomBytes(18).toString('hex');

    const ins = await client.query(
      `INSERT INTO orders (id, code, source, customer_name, customer_line, items, total, modal_total,
         pay, paid, paid_at, stage, slot, note, cash_in, change_amt, public_token, subtotal, diskon, voucher)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,${paid ? 'now()' : 'NULL'},$11,$12,$13,$14,$15,$16,$17,$18,$19)
       RETURNING *`,
      [id, orderCode(), source, name, line, JSON.stringify(lines), total, modalTotal,
        pay, paid, stage, slot, note, cash, change, token, subtotal, JSON.stringify(hasil.diskon), usedVoucher],
    );
    await client.query('COMMIT');
    return { row: ins.rows[0], token };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/* ---------- app ---------- */
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
/* Header keamanan untuk semua respons API (K-04). API hanya mengirim JSON/gambar, jadi CSP paling ketat. */
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  });
  next();
});
app.use(express.json({ limit: '3mb' }));

const origins = (process.env.CORS_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean);
app.use(cors({ origin: origins.length ? origins : true }));

app.get('/', (req, res) => res.json({ name: 'KAmart API', ok: true }));
app.get('/api/health', ah(async (req, res) => {
  await db.query('SELECT 1');
  res.json({ ok: true, foto: storage.ENABLED ? 'neon-bucket:' + storage.BUCKET : 'database', bayar: midtrans.mode });
}));

/* Foto produk cadangan (jika bucket Neon belum diatur) */
app.get('/api/images/:kode', ah(async (req, res) => {
  const { rows } = await db.query('SELECT mime, data, updated_at FROM product_images WHERE kode = $1', [req.params.kode]);
  if (!rows[0]) return res.status(404).json({ error: 'Foto tidak ditemukan.' });
  res.set('Content-Type', rows[0].mime);
  res.set('Cache-Control', 'public, max-age=31536000, immutable');
  res.send(rows[0].data);
}));

/* Publik: foto produk lewat domain KAmart sendiri. Dipakai pembuat poster, karena browser
 * tidak mengizinkan gambar dari domain lain (bucket) digambar ke canvas lalu disimpan jadi PNG.
 * Hanya mengambil foto yang tercatat di produk (bukan URL bebas). */
app.get('/api/products/:kode/photo', ah(async (req, res) => {
  const { rows } = await db.query('SELECT img FROM products WHERE kode = $1', [String(req.params.kode || '')]);
  const img = rows[0] && rows[0].img;
  if (!img) return res.status(404).json({ error: 'Produk ini belum punya foto.' });
  if (img.startsWith('/api/images/')) return res.redirect(302, img);
  if (img.startsWith('data:')) {
    const m = /^data:(image\/[\w.+-]+);base64,(.+)$/.exec(img);
    if (!m) return res.status(404).json({ error: 'Foto tidak valid.' });
    res.set('Content-Type', m[1]);
    res.set('Cache-Control', 'public, max-age=3600');
    return res.send(Buffer.from(m[2], 'base64'));
  }
  if (!/^https?:\/\//.test(img)) return res.status(404).json({ error: 'Foto tidak valid.' });
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 10000);
  try {
    const r = await fetch(img, { signal: ctrl.signal });
    const type = r.headers.get('content-type') || '';
    if (!r.ok || !type.startsWith('image/')) return res.status(502).json({ error: 'Foto tidak bisa diambil.' });
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > 8 * 1024 * 1024) return res.status(502).json({ error: 'Foto terlalu besar.' });
    res.set('Content-Type', type);
    res.set('Cache-Control', 'public, max-age=3600');
    res.send(buf);
  } catch (e) {
    res.status(502).json({ error: 'Foto tidak bisa diambil.' });
  } finally {
    clearTimeout(t);
  }
}));

/* Batas laju permintaan publik (K-01). Karyawan bisa berbagi satu alamat IP (Wi-Fi pabrik),
   jadi batas per IP longgar, sedangkan batas per IP + nama lebih ketat. Nilai bisa diatur lewat .env. */
const envInt = (k, d) => (Number.isInteger(+process.env[k]) && +process.env[k] > 0 ? +process.env[k] : d);
function batasLaju(nama, perIp, perNama, menit, pesan) {
  const hits = new Map(), win = menit * 60 * 1000;
  const hit = (k, now) => { let h = hits.get(k); if (!h || h.reset < now) { h = { n: 0, reset: now + win }; hits.set(k, h); } h.n += 1; return h.n; };
  return (req, res, next) => {
    const now = Date.now(), ip = req.ip || 'x';
    const orang = String((req.body && req.body.customerName) || '').trim().toLowerCase().slice(0, 60);
    if (hits.size > 10000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
    const nIp = hit(nama + '|' + ip, now), nOrang = orang ? hit(nama + '|' + ip + '|' + orang, now) : 0;
    if (nIp > perIp || nOrang > perNama) {
      res.set('Retry-After', String(Math.ceil(win / 1000)));
      return res.status(429).json({ error: pesan });
    }
    next();
  };
}
const batasPesanan = batasLaju('pesanan', envInt('ORDER_LIMIT_IP', 30), envInt('ORDER_LIMIT_NAME', 5), 10,
  'Terlalu banyak pesanan dalam waktu singkat. Coba lagi beberapa menit lagi.');
const batasTunai = batasLaju('tunai', envInt('TUNAI_LIMIT_IP', 20), envInt('TUNAI_LIMIT_NAME', 3), 10,
  'Terlalu banyak pengajuan tarik/setor tunai. Coba lagi beberapa menit lagi.');

/* Publik: katalog toko */
app.get('/api/products', ah(async (req, res) => {
  const { rows } = await db.query(PRODUCTS_SQL + ' WHERE p.online AND NOT p.archived ORDER BY p.kode');
  const now = new Date();
  const promos = promo.publicView(await loadPromos(db)).filter((p) => promo.promoAktif(p, now) || (p.mulai && new Date(p.mulai) > now));
  res.json({ products: rows.filter((r) => master.catOnline(r.cat)).map(mapPublicProduct), master: master.get(), promos });
}));

/* Publik: data master (kategori, metode bayar, waktu ambil, info toko) */
app.get('/api/master', ah(async (req, res) => {
  res.json({ master: master.get() });
}));

/* Publik: apakah nama ini pelanggan terdaftar (boleh bayar pas gajian) */
app.get('/api/customers/check', ah(async (req, res) => {
  const name = str(req.query.name, 60);
  const c = name ? await findCustomer(db, name) : null;
  res.json({ registered: !!c });
}));

/* Publik: buat pesanan */
app.post('/api/orders', batasPesanan, ah(async (req, res) => {
  const b = req.body || {};
  const customerName = str(b.customerName, 60);
  if (!customerName) throw bad('Isi nama dulu.');
  const slot = master.slots().includes(b.slot) ? b.slot : master.defaultSlot();
  const { row, token } = await createOrder({
    items: b.items, source: 'online', customerName, customerLine: str(b.customerLine, 60),
    pay: b.pay, slot, note: str(b.note, 140), allowHidden: false, voucher: b.voucher,
  });
  res.status(201).json({ order: mapPublicOrder(row), token });
  const items = (row.items || []).map((i) => i.qty + '× ' + i.name).join(', ');
  pushAdmins({
    title: 'Pesanan baru · ' + row.customer_name,
    body: items + ' · Rp' + Number(row.total).toLocaleString('id-ID') + (row.slot ? ' · ' + row.slot : ''),
    tag: row.id,
    url: '/#pesanan',
  }).catch((e) => console.error('Push gagal:', e.message));
}));

/* Publik: kunci VAPID untuk berlangganan notifikasi */
app.get('/api/push/key', (req, res) => res.json({ publicKey: PUSH_ON ? VAPID_PUBLIC : null }));

/* Publik: status pesanan milik HP ini (pakai token yang disimpan di HP) */
app.post('/api/orders/lookup', ah(async (req, res) => {
  const tokens = Array.isArray(req.body && req.body.tokens) ? req.body.tokens.filter((t) => typeof t === 'string').slice(0, 50) : [];
  if (!tokens.length) return res.json({ orders: [] });
  const { rows } = await db.query('SELECT * FROM orders WHERE public_token = ANY($1) ORDER BY created_at DESC', [tokens]);
  res.json({ orders: rows.map(mapPublicOrder) });
}));

/* Publik: antrian pesanan yang masih diproses (tanpa kode, harga, atau cara bayar orang lain) */
app.get('/api/orders/queue', ah(async (req, res) => {
  const { rows } = await db.query(
    `SELECT id, created_at, customer_name, items, stage, slot FROM orders
     WHERE stage BETWEEN 0 AND 2 AND source = 'online'
     ORDER BY created_at ASC LIMIT 100`,
  );
  res.json({
    orders: rows.map((r) => ({
      id: r.id,
      createdAt: new Date(r.created_at).toISOString(),
      customerName: r.customer_name,
      items: (r.items || []).map((i) => ({ name: i.name, qty: i.qty })),
      stage: r.stage,
      slot: r.slot,
    })),
  });
}));

/* ---------- Layanan tarik/setor tunai ---------- */
const mapTunai = (r) => ({ id: r.id, code: r.code, createdAt: r.created_at, jenis: r.jenis, source: r.source, customerName: r.customer_name, customerLine: r.customer_line,
  slot: r.slot, nominal: r.nominal, fee: r.fee, biayaBank: r.biaya_bank, tujuan: r.tujuan, rekening: r.rekening || '', cara: r.cara || '', kembali: r.kembali || 0, status: r.status, gratis: r.gratis, note: r.note, doneAt: r.done_at });
const mapTunaiPublic = (r) => { const x = mapTunai(r); delete x.note; return x; };
// Gratiskan biaya jasa karena belanja. Jika uang (transfer/tunai) sudah diterima, biaya yang
// terlanjur dibayar dicatat sebagai "kembali" supaya admin mengembalikannya ke pembeli.
async function gratiskanTunai(q, cur, catatan, orderId) {
  const kembali = cur.gratis ? (cur.kembali || 0) : (cur.status >= 1 ? (cur.fee || 0) : 0);
  const r = await q.query(`UPDATE cash_services SET gratis = true, fee = 0, kembali = $2, gratis_order = $4,
      note = CASE WHEN note = '' THEN $3 ELSE note || ' · ' || $3 END WHERE id = $1 RETURNING *`, [cur.id, kembali, catatan, orderId || '']);
  return r.rows[0];
}

// BUG-09: belanja yang membuat biaya jasa gratis dibatalkan → gratisnya dibatalkan juga,
// selama uang tunai belum diserahkan. Jika sudah, admin diberi catatan untuk menagih biayanya.
async function batalkanGratis(q, order) {
  const rows = (await q.query('SELECT * FROM cash_services WHERE gratis_order = $1 AND gratis', [order.id])).rows;
  const out = [];
  for (const cur of rows) {
    if (cur.status >= 0 && cur.status < 2) {
      const fee = master.feeTunai(master.get().tunai, cur.nominal) ?? 0;
      const r = await q.query(`UPDATE cash_services SET gratis = false, fee = $2, kembali = 0, gratis_order = '',
          note = note || ' · ' || $3 WHERE id = $1 RETURNING *`, [cur.id, fee, 'Gratis dibatalkan: belanja ' + order.code + ' dibatalkan']);
      out.push(mapTunai(r.rows[0]));
    } else {
      const r = await q.query(`UPDATE cash_services SET note = note || ' · ' || $2 WHERE id = $1 RETURNING *`,
        [cur.id, 'Perhatian: belanja ' + order.code + ' dibatalkan setelah transaksi selesai']);
      out.push(mapTunai(r.rows[0]));
    }
  }
  return out;
}

async function buatTunai(q, b, source) {
  const cfg = master.get().tunai || {};
  if (source === 'online' && !cfg.aktif) throw bad('Layanan tarik/setor tunai sedang tidak tersedia.');
  const jenis = b.jenis === 'setor' ? 'setor' : b.jenis === 'tarik' ? 'tarik' : null;
  if (!jenis) throw bad('Pilih tarik atau setor tunai.');
  const nama = str(b.customerName, 60) || (source === 'kasir' ? 'Pembeli umum' : '');
  if (!nama) throw bad('Isi nama dulu.');
  const nominal = int(b.nominal);
  if (!Number.isInteger(nominal) || nominal < 10000) throw bad('Nominal minimal Rp10.000.');
  if (nominal % 1000) throw bad('Nominal harus kelipatan Rp1.000.');
  const fee = master.feeTunai(cfg, nominal);
  if (fee == null) throw bad('Nominal melebihi batas Rp' + Math.max(...cfg.tarif.map((t) => t.max)).toLocaleString('id-ID') + ' per transaksi.');
  const tujuan = str(b.tujuan, 120);
  if (jenis === 'setor' && tujuan.length < 6) throw bad('Isi rekening/e-wallet tujuan: bank, nomor, dan atas nama.');
  const bedaBank = jenis === 'setor' && b.bedaBank === true;
  // Tarik: pembeli memilih rekening tujuan dari daftar toko.
  let rekening = '', cara = '';
  if (jenis === 'tarik' && (cfg.rekeningList || []).length) {
    const pick = cfg.rekeningList.find((r) => master.rekText(r) === String(b.rekening || ''));
    if (!pick && source === 'online') throw bad('Pilih rekening tujuan transfer.');
    rekening = pick ? master.rekText(pick) : str(b.rekening, 120);
    cara = pick && pick.qr && b.cara === 'qr' ? 'qr' : 'manual';
  }
  if (nama !== 'Pembeli umum') {
    const { rows } = await q.query("SELECT COALESCE(sum(nominal),0)::int AS n FROM cash_services WHERE lower(customer_name) = lower($1) AND status >= 0 AND (created_at AT TIME ZONE 'Asia/Jakarta')::date = (now() AT TIME ZONE 'Asia/Jakarta')::date", [nama]);
    if (rows[0].n + nominal > cfg.harian) throw bad('Melebihi batas harian Rp' + cfg.harian.toLocaleString('id-ID') + ' per orang (hari ini sudah Rp' + rows[0].n.toLocaleString('id-ID') + ').');
  }
  const id = crypto.randomUUID();
  const code = 'TT-' + crypto.randomBytes(3).toString('hex').toUpperCase().slice(0, 4);
  const token = crypto.randomBytes(16).toString('hex');
  const gratis = source === 'kasir' && b.gratis === true;
  const status = source === 'kasir' && b.selesai === true ? 2 : 0;
  const slot = source === 'kasir' ? 'Kasir' : (master.slots().includes(b.slot) ? b.slot : master.defaultSlot());
  const r = await q.query(`INSERT INTO cash_services (id, code, jenis, source, customer_name, customer_line, slot, nominal, fee, biaya_bank, tujuan, status, gratis, note, public_token, done_at, rekening, cara)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING *`,
    [id, code, jenis, source, nama, str(b.customerLine, 60), slot, nominal, gratis ? 0 : fee, bedaBank ? cfg.biayaBeda : 0, tujuan, status, gratis, str(b.note, 140), token, status === 2 ? new Date() : null, rekening, cara]);
  return { row: r.rows[0], token };
}
app.post('/api/tunai', batasTunai, ah(async (req, res) => {
  const { row, token } = await buatTunai(db, req.body || {}, 'online');
  res.status(201).json({ item: mapTunaiPublic(row), token });
  pushAdmins({ title: (row.jenis === 'tarik' ? 'Tarik tunai ' : 'Setor tunai ') + rp(row.nominal) + ' · ' + row.customer_name, body: 'Ambil: ' + row.slot + (row.jenis === 'tarik' ? ' · cek transfer masuk ' + rp(row.nominal + row.fee) : ''), tag: 'tt-' + row.code, url: '/#tunai' })
    .catch((e) => console.error('Push gagal:', e.message));
}));
app.post('/api/tunai/lookup', ah(async (req, res) => {
  const tokens = Array.isArray(req.body && req.body.tokens) ? req.body.tokens.filter((t) => typeof t === 'string').slice(0, 50) : [];
  if (!tokens.length) return res.json({ items: [] });
  const { rows } = await db.query('SELECT * FROM cash_services WHERE public_token = ANY($1) ORDER BY created_at DESC LIMIT 30', [tokens]);
  res.json({ items: rows.map(mapTunaiPublic) });
}));

/* Publik: ulasan untuk pesanan online milik HP ini yang sudah selesai (dibuktikan dengan token pesanan). */
const ULASAN_TAGS = ['Barang lengkap', 'Siap tepat waktu', 'Harga pas', 'Pelayanan ramah', 'Stok sering habis', 'Antre lama', 'Harga kemahalan', 'Pesanan kurang/salah'];
app.post('/api/orders/:id/review', ah(async (req, res) => {
  const b = req.body || {};
  const tokens = Array.isArray(b.tokens) ? b.tokens.filter((t) => typeof t === 'string').slice(0, 50) : [];
  const bintang = Math.round(Number(b.bintang));
  if (!(bintang >= 1 && bintang <= 5)) throw bad('Pilih bintang 1 sampai 5.');
  const tags = [...new Set((Array.isArray(b.tags) ? b.tags : []).filter((t) => ULASAN_TAGS.includes(t)))];
  const saran = str(b.saran, 200);
  const { rows } = await db.query('SELECT * FROM orders WHERE id = $1 AND public_token = ANY($2)', [req.params.id, tokens]);
  const o = rows[0];
  if (!o) throw new HttpError(404, 'Pesanan tidak ditemukan.');
  if (o.stage !== 3) throw bad('Ulasan bisa diberikan setelah pesanan selesai.');
  if (Date.now() - new Date(o.created_at).getTime() > 14 * 864e5) throw bad('Batas memberi ulasan pesanan ini sudah lewat.');
  const pertama = !o.review;
  const review = { bintang, tags, saran, at: new Date().toISOString() };
  const r = await db.query('UPDATE orders SET review = $2 WHERE id = $1 RETURNING *', [o.id, JSON.stringify(review)]);
  res.json({ order: mapPublicOrder(r.rows[0]) });
  if (pertama && bintang <= 2) {
    pushAdmins({ title: 'Ulasan ' + bintang + ' bintang · ' + o.customer_name, body: [tags.join(', '), saran].filter(Boolean).join(' · ') || 'Tanpa keterangan', tag: 'rv-' + o.id, url: '/#dashboard' })
      .catch((e) => console.error('Push gagal:', e.message));
  }
}));

/* ---------- Pembayaran QRIS Midtrans ---------- */
const rp = (n) => 'Rp' + Number(n).toLocaleString('id-ID');

/* Publik: QRIS dinamis untuk pesanan milik HP ini (dibuktikan dengan token pesanan). */
app.post('/api/orders/:id/qris', ah(async (req, res) => {
  if (!midtrans.ENABLED) return res.status(501).json({ error: 'QRIS otomatis belum aktif.', fallback: true });
  const tokens = Array.isArray(req.body && req.body.tokens) ? req.body.tokens.filter((t) => typeof t === 'string').slice(0, 50) : [];
  const { rows } = await db.query('SELECT * FROM orders WHERE id = $1 AND public_token = ANY($2)', [req.params.id, tokens]);
  const o = rows[0];
  if (!o) throw new HttpError(404, 'Pesanan tidak ditemukan.');
  if (o.paid) return res.json({ paid: true });
  if (o.stage < 0) throw bad('Pesanan sudah dibatalkan.');
  if (o.pay !== 'QRIS') throw bad('Pesanan ini tidak memakai QRIS.');
  // Pakai QR yang masih berlaku (minimal 2 menit lagi) supaya tidak membuat transaksi baru terus.
  const cur = await db.query(
    `SELECT * FROM payments WHERE order_id = $1 AND status = 'pending' AND amount = $2 AND expires_at > now() + interval '2 minutes'
     ORDER BY created_at DESC LIMIT 1`, [o.id, o.total]);
  if (cur.rowCount) {
    const p = cur.rows[0];
    return res.json({ qr: p.qr_string, expiresAt: p.expires_at, amount: p.amount, mode: midtrans.mode, testUrl: midtrans.IS_PRODUCTION ? undefined : p.qr_url });
  }
  const n = await db.query('SELECT count(*)::int AS n FROM payments WHERE order_id = $1', [o.id]);
  if (n.rows[0].n >= 20) throw bad('Terlalu banyak QR dibuat untuk pesanan ini. Hubungi penjual.');
  const mtId = o.code + '-' + Date.now().toString(36).toUpperCase();
  let ch;
  try {
    ch = await midtrans.chargeQris(mtId, o.total);
  } catch (e) {
    console.error('Midtrans charge gagal:', e.message);
    return res.status(502).json({ error: 'QRIS otomatis sedang bermasalah.', fallback: true });
  }
  await db.query('INSERT INTO payments (mt_order_id, order_id, amount, qr_string, qr_url, expires_at) VALUES ($1,$2,$3,$4,$5,$6)',
    [mtId, o.id, o.total, ch.qr, ch.qrUrl, ch.expiresAt]);
  // URL gambar QR hanya dikirim di sandbox, untuk ditempel di simulator Midtrans.
  res.json({ qr: ch.qr, expiresAt: ch.expiresAt, amount: o.total, mode: midtrans.mode, testUrl: midtrans.IS_PRODUCTION ? undefined : ch.qrUrl });
}));

/* Webhook Midtrans: Settings > Payment > Notification URL = https://api-kamart.scurebot.site/api/payment/midtrans */
app.post('/api/payment/midtrans', ah(async (req, res) => {
  const n = req.body || {};
  if (!midtrans.ENABLED) return res.status(503).json({ error: 'Midtrans belum diatur.' });
  if (!midtrans.validSignature(n)) return res.status(403).json({ error: 'Signature tidak valid.' });
  const pay = await db.query('SELECT * FROM payments WHERE mt_order_id = $1', [String(n.order_id)]);
  if (!pay.rowCount) return res.json({ ok: true, note: 'order_id tidak dikenal' }); // mis. tes dari dashboard
  // Pastikan langsung ke Midtrans, jangan hanya percaya isi notifikasi.
  const st = await midtrans.getStatus(n.order_id);
  const status = String(st.transaction_status || n.transaction_status || 'unknown').slice(0, 30);
  await db.query('UPDATE payments SET status = $2, updated_at = now() WHERE mt_order_id = $1', [n.order_id, status]);
  if (midtrans.isPaidStatus(st) && Math.round(Number(st.gross_amount)) === pay.rows[0].amount) {
    const r = await db.query(
      'UPDATE orders SET paid = TRUE, paid_at = now() WHERE id = $1 AND NOT paid RETURNING code, customer_name, total',
      [pay.rows[0].order_id]);
    if (r.rowCount) {
      const o = r.rows[0];
      console.log('QRIS lunas:', o.code, rp(o.total));
      pushAdmins({ title: 'QRIS diterima · ' + o.code, body: o.customer_name + ' membayar ' + rp(o.total) + ' (lunas otomatis)', tag: 'pay-' + o.code, url: '/#pesanan' })
        .catch((e) => console.error('Push gagal:', e.message));
    }
  }
  res.json({ ok: true });
}));

/* Publik: cek kode voucher. Dibatasi 20 kali per 5 menit per IP supaya kode tidak ditebak. */
const vHits = new Map();
app.post('/api/promos/voucher', ah(async (req, res) => {
  const ip = req.ip || 'x';
  const now = Date.now();
  const h = vHits.get(ip) || { n: 0, t: now };
  if (now - h.t > 5 * 60 * 1000) { h.n = 0; h.t = now; }
  h.n += 1;
  vHits.set(ip, h);
  if (h.n > 20) throw new HttpError(429, 'Terlalu banyak percobaan voucher. Coba lagi beberapa menit lagi.');
  const code = str(req.body && req.body.code, 20).toUpperCase();
  const all = await loadPromos(db);
  const v = all.find((x) => x.tipe === 'voucher' && x.voucher === code);
  if (!code || !v || !promo.promoAktif(v, new Date())) throw bad('Kode voucher tidak berlaku.');
  if (v.kuota > 0) {
    const u = await db.query('SELECT count(*)::int AS n FROM orders WHERE voucher = $1 AND stage >= 0', [code]);
    if (u.rows[0].n >= v.kuota) throw bad('Kuota voucher ' + code + ' sudah habis.');
  }
  res.json({ promo: promo.voucherView(v) });
}));

/* Login admin */
const attempts = new Map();
function sameSecret(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}
app.post('/api/auth/login', ah(async (req, res) => {
  const ip = req.ip || 'x';
  const now = Date.now();
  const a = attempts.get(ip) || { n: 0, until: 0 };
  if (a.until > now) throw new HttpError(429, 'Terlalu banyak percobaan. Coba lagi dalam beberapa menit.');
  const { username, password } = req.body || {};
  const okUser = sameSecret(username || '', ADMIN_USERNAME);
  const okPass = sandi.verifyPassword(String(password || '').slice(0, 200), ADMIN_HASH);
  const ok = okUser && okPass;
  if (!ok) {
    a.n += 1;
    if (a.n >= 5) { a.n = 0; a.until = now + 5 * 60 * 1000; }
    attempts.set(ip, a);
    throw new HttpError(401, 'Username atau password salah.');
  }
  attempts.delete(ip);
  const token = jwt.sign({ role: 'admin', sub: ADMIN_USERNAME }, JWT_SECRET, { expiresIn: '7d' });
  res.json({ token });
}));

function requireAdmin(req, res, next) {
  const h = req.headers.authorization || '';
  const t = h.startsWith('Bearer ') ? h.slice(7) : '';
  try {
    const p = jwt.verify(t, JWT_SECRET);
    if (p.role !== 'admin') throw new Error('role');
    next();
  } catch (e) {
    res.status(401).json({ error: 'Sesi admin berakhir, silakan masuk lagi.' });
  }
}
const admin = express.Router();
admin.use(requireAdmin);

admin.get('/data', ah(async (req, res) => {
  const [p, c, o, s] = await Promise.all([
    db.query(PRODUCTS_SQL + ' ORDER BY p.kode'),
    db.query('SELECT * FROM customers ORDER BY lower(name)'),
    db.query('SELECT * FROM orders ORDER BY created_at DESC LIMIT 5000'),
    db.query(`SELECT s.*, n.kode AS nota_kode, n.ref AS nota_ref, n.ongkir AS nota_ongkir, n.diskon AS nota_diskon, n.catatan AS nota_catatan
      FROM stockin s LEFT JOIN purchases n ON n.id = s.purchase_id ORDER BY s.date DESC, s.id DESC LIMIT 5000`),
  ]);
  res.json({
    products: p.rows.map(mapProduct),
    customers: c.rows.map(mapCustomer),
    orders: o.rows.map(mapOrder),
    stockin: s.rows.map(mapStock),
    master: master.get(),
    promos: await adminPromos(),
    rutin: (await db.query("SELECT k FROM routine_done WHERE at > now() - interval '400 days'")).rows.map((x) => x.k),
    pengingat: await getSetting('pengingat', PENGINGAT_DEF),
    cashclose: (await db.query('SELECT * FROM cashclose ORDER BY date DESC LIMIT 400')).rows.map(mapClose),
    adjust: (await db.query('SELECT * FROM adjustments ORDER BY created_at DESC, id DESC LIMIT 5000')).rows.map(mapAdj),
    ...(await modalAset.data()),
    transfers: (await db.query('SELECT * FROM stock_transfer ORDER BY date DESC, id DESC LIMIT 3000')).rows.map((r) => ({ id: String(r.id), batch: r.batch, date: r.date, kode: r.kode, qty: r.qty, dari: r.dari, ke: r.ke, ket: r.ket, createdAt: r.created_at })),
    expenses: (await db.query('SELECT * FROM expenses ORDER BY date DESC, id DESC LIMIT 2000')).rows
      .map((x) => ({ id: String(x.id), date: x.date, ket: x.ket, jumlah: x.jumlah, sumber: x.sumber || '' })),
    tunai: (await db.query('SELECT * FROM cash_services ORDER BY created_at DESC LIMIT 3000')).rows.map(mapTunai),
  });
}));

async function adminPromos() {
  const list = await loadPromos(db);
  const u = await db.query("SELECT voucher, count(*)::int AS n FROM orders WHERE voucher <> '' AND stage >= 0 GROUP BY voucher");
  const used = new Map(u.rows.map((x) => [x.voucher, x.n]));
  const d = await db.query("SELECT e->>'id' AS id, count(*)::int AS n, sum((e->>'nilai')::int)::int AS total FROM orders, jsonb_array_elements(diskon) e WHERE stage >= 0 GROUP BY 1");
  const stat = new Map(d.rows.map((x) => [x.id, x]));
  return list.map((p) => Object.assign({}, p, {
    dipakai: p.tipe === 'voucher' ? (used.get(p.voucher) || 0) : ((stat.get(p.id) || {}).n || 0),
    totalPotongan: (stat.get(p.id) || {}).total || 0,
  }));
}

admin.put('/promos/:id', ah(async (req, res) => {
  const id = String(req.params.id || '').replace(/[^\w-]/g, '').slice(0, 40);
  if (!id) throw bad('ID promo tidak valid.');
  const kodes = new Set((await db.query('SELECT kode FROM products')).rows.map((r) => r.kode));
  let p;
  try { p = promo.sanitize(req.body, kodes); } catch (e) { throw bad(e.message); }
  if (p.tipe === 'voucher') {
    const dup = (await loadPromos(db)).find((x) => x.id !== id && x.tipe === 'voucher' && x.voucher === p.voucher);
    if (dup) throw bad('Kode voucher ' + p.voucher + ' sudah dipakai promo lain.');
  }
  await db.query(
    `INSERT INTO promos (id, data) VALUES ($1, $2)
     ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`, [id, JSON.stringify(p)]);
  res.json({ promo: Object.assign({ id }, p) });
}));

admin.delete('/promos/:id', ah(async (req, res) => {
  await db.query('DELETE FROM promos WHERE id = $1', [String(req.params.id || '')]);
  res.json({ ok: true });
}));

/* Simpan data master. renames: [{dari, ke}] untuk kategori yang diganti nama (produk ikut dipindah). */
admin.put('/master', ah(async (req, res) => {
  let next;
  try { next = master.sanitize(req.body && req.body.master); } catch (e) { throw bad(e.message); }
  const names = new Set(next.kategori.map((k) => k.nama));
  const renames = (Array.isArray(req.body && req.body.renames) ? req.body.renames : [])
    .map((x) => ({ dari: str(x && x.dari, 30), ke: str(x && x.ke, 30) }))
    .filter((x) => x.dari && x.ke && x.dari !== x.ke && names.has(x.ke));
  const client = await db.pool.connect();
  let moved = 0;
  try {
    await client.query('BEGIN');
    for (const x of renames) {
      const u = await client.query('UPDATE products SET cat = $2 WHERE cat = $1', [x.dari, x.ke]);
      moved += u.rowCount;
    }
    const used = await client.query('SELECT cat, count(*)::int AS n FROM products WHERE NOT (cat = ANY($1)) GROUP BY cat', [[...names]]);
    if (used.rowCount) {
      const u = used.rows[0];
      throw bad('Kategori "' + u.cat + '" masih dipakai ' + u.n + ' produk. Pindahkan produknya dulu.');
    }
    await master.save(client, next);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  res.json({ master: next, moved });
}));

admin.put('/products/:kode', ah(async (req, res) => {
  const kode = str(req.params.kode, 40).toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  const b = req.body || {};
  const name = str(b.name, 80);
  if (!kode || !name) throw bad('Kode dan nama wajib diisi.');
  const cats = master.catNames();
  const cat = cats.includes(b.cat) ? b.cat : (cats.includes('Lainnya') ? 'Lainnya' : cats[0]);
  const modal = int(b.modal); const jual = int(b.jual); const min = int(b.min || 0);
  if (![modal, jual, min].every((n) => Number.isInteger(n) && n >= 0)) throw bad('Harga dan stok minimum harus angka 0 atau lebih.');
  const online = master.catOnline(cat) ? !!b.online : false;
  const cur = await db.query('SELECT img, archived FROM products WHERE kode = $1', [kode]);
  if (b.isNew && cur.rowCount) throw new HttpError(409, 'Kode ' + kode + ' sudah dipakai' + (cur.rows[0].archived ? ' oleh produk di arsip. Pulihkan produk itu atau pakai kode lain.' : '.'));
  const oldImg = cur.rowCount ? cur.rows[0].img : '';
  // Foto baru dikirim sebagai data URL -> disimpan ke bucket Neon (atau database). '' = hapus foto.
  const incoming = typeof b.img === 'string' ? b.img : oldImg;
  let img = oldImg;
  if (incoming.startsWith('data:')) {
    try {
      img = await storage.saveImage(db, kode, incoming, oldImg);
    } catch (e) {
      if (e.status === 400) throw e;
      console.error('Upload foto gagal:', e.message);
      throw new HttpError(502, 'Foto gagal diunggah ke penyimpanan. Coba lagi.');
    }
  } else if (incoming === '') {
    if (oldImg) await storage.removeImage(db, kode, oldImg);
    img = '';
  }
  await db.query(
    `INSERT INTO products (kode, name, cat, unit, modal, jual, min_stock, online, img, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, now())
     ON CONFLICT (kode) DO UPDATE SET name=$2, cat=$3, unit=$4,
       modal=CASE WHEN EXISTS (SELECT 1 FROM stockin s WHERE s.kode = $1) THEN products.modal ELSE $5 END, jual=$6, min_stock=$7, online=$8, img=$9, updated_at=now()`,
    [kode, name, cat, str(b.unit, 20) || 'pcs', modal, jual, min, online, img],
  );
  res.json({ ok: true });
}));

admin.post('/stockin', ah(async (req, res) => {
  const b = req.body || {};
  const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date) ? b.date : new Date().toISOString().slice(0, 10);
  const kode = str(b.kode, 40);
  const qty = int(b.qty); const harga = int(b.harga);
  if (!Number.isInteger(qty) || qty < 1) throw bad('Jumlah harus 1 atau lebih.');
  if (!Number.isInteger(harga) || harga < 1) throw bad('Isi harga beli per unit.');
  const ex = await db.query('SELECT 1 FROM products WHERE kode = $1', [kode]);
  if (!ex.rowCount) throw bad('Produk tidak ditemukan.');
  const out = await nota.buatNota(nota.notaBody({ date, supplier: b.tempat, sumber: b.sumber, items: [{ kode, qty, harga }] }));
  res.status(201).json({ ok: true, ...out });
}));

/* Pengeluaran operasional */
function expenseBody(b) {
  b = b || {};
  const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date) ? b.date : null;
  const ket = str(b.ket, 80);
  const jumlah = int(b.jumlah);
  if (!date) throw bad('Tanggal tidak valid.');
  if (!ket) throw bad('Isi keterangan pengeluaran.');
  if (!Number.isInteger(jumlah) || jumlah < 1) throw bad('Jumlah harus lebih dari 0.');
  // Dibayar dari: 'laci' (ikut dikurangkan di tutup kasir), 'w:<id>' (dompet), atau '' (tidak dicatat di dompet).
  const sumber = b.sumber === 'laci' || /^w:\d{1,9}$/.test(String(b.sumber || '')) ? String(b.sumber) : '';
  return { date, ket, jumlah, sumber };
}
admin.post('/expenses', ah(async (req, res) => {
  const e = expenseBody(req.body);
  await db.query('INSERT INTO expenses (date, ket, jumlah, sumber) VALUES ($1,$2,$3,$4)', [e.date, e.ket, e.jumlah, e.sumber]);
  res.status(201).json({ ok: true });
}));
admin.put('/expenses/:id', ah(async (req, res) => {
  const e = expenseBody(req.body);
  if (!Number.isInteger(int(req.params.id))) throw bad('Data tidak valid.');
  const r = await db.query('UPDATE expenses SET date = $2, ket = $3, jumlah = $4, sumber = $5 WHERE id = $1', [int(req.params.id), e.date, e.ket, e.jumlah, e.sumber]);
  if (!r.rowCount) throw new HttpError(404, 'Pengeluaran tidak ditemukan.');
  res.json({ ok: true });
}));
admin.delete('/expenses/:id', ah(async (req, res) => {
  if (!Number.isInteger(int(req.params.id))) throw bad('Data tidak valid.');
  await db.query('DELETE FROM expenses WHERE id = $1', [int(req.params.id)]);
  res.json({ ok: true });
}));

/* Koreksi modal di transaksi yang sudah terjadi (mis. salah tulis modal).
 * body: { modal, month?: 'YYYY-MM' (kosong = semua), setProduct?: bool } */
// Arsipkan / pulihkan produk. Riwayat pesanan, stok masuk, dan laporan tidak berubah.
admin.post('/products/:kode/archive', ah(async (req, res) => {
  const kode = str(req.params.kode, 40);
  const archived = !!(req.body && req.body.archived);
  const r = await db.query('UPDATE products SET archived = $2, updated_at = now() WHERE kode = $1 RETURNING kode', [kode, archived]);
  if (!r.rowCount) throw new HttpError(404, 'Produk tidak ditemukan.');
  res.json({ kode, archived });
}));

// Hapus permanen hanya untuk produk yang belum pernah dipakai (salah input).
admin.delete('/products/:kode', ah(async (req, res) => {
  const kode = str(req.params.kode, 40);
  const cur = await db.query('SELECT img FROM products WHERE kode = $1', [kode]);
  if (!cur.rowCount) throw new HttpError(404, 'Produk tidak ditemukan.');
  const pakai = (await db.query(
    `SELECT (SELECT count(*) FROM orders WHERE items @> $2::jsonb)::int AS pesanan,
            (SELECT count(*) FROM stockin WHERE kode = $1)::int AS stok,
            (SELECT count(*) FROM adjustments WHERE kode = $1)::int + (SELECT count(*) FROM stock_transfer WHERE kode = $1)::int AS opname,
            (SELECT count(*) FROM promos WHERE data::text LIKE '%' || to_json($1::text)::text || '%')::int AS promo`,
    [kode, JSON.stringify([{ kode }])],
  )).rows[0];
  const alasan = [pakai.pesanan && pakai.pesanan + ' pesanan', pakai.stok && pakai.stok + ' stok masuk', pakai.opname && pakai.opname + ' penyesuaian stok', pakai.promo && pakai.promo + ' promo'].filter(Boolean);
  if (alasan.length) throw new HttpError(409, 'Produk sudah dipakai di ' + alasan.join(', ') + '. Arsipkan saja supaya riwayatnya tetap utuh.');
  if (cur.rows[0].img) await storage.removeImage(db, kode, cur.rows[0].img).catch((e) => console.error('Hapus foto gagal:', e.message));
  await db.query('DELETE FROM products WHERE kode = $1', [kode]);
  res.json({ deleted: kode });
}));

admin.post('/products/:kode/remodal', ah(async (req, res) => {
  const kode = str(req.params.kode, 40);
  const b = req.body || {};
  const modal = int(b.modal);
  if (!Number.isInteger(modal) || modal < 0) throw bad('Modal tidak valid.');
  const month = /^\d{4}-\d{2}$/.test(b.month || '') ? b.month : null;
  const client = await db.pool.connect();
  let updated = 0;
  try {
    await client.query('BEGIN');
    const ex = await client.query('SELECT 1 FROM products WHERE kode = $1 FOR UPDATE', [kode]);
    if (!ex.rowCount) throw bad('Produk tidak ditemukan.');
    const q = await client.query(
      `SELECT id, items FROM orders WHERE items @> $1::jsonb
         AND ($2::text IS NULL OR to_char(created_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM') = $2)
       FOR UPDATE`, [JSON.stringify([{ kode }]), month]);
    for (const o of q.rows) {
      const items = (o.items || []).map((i) => (i.kode === kode ? Object.assign({}, i, { modal }) : i));
      const modalTotal = items.reduce((t, i) => t + (Number(i.qty) || 0) * (Number(i.modal) || 0), 0);
      await client.query('UPDATE orders SET items = $2, modal_total = $3 WHERE id = $1', [o.id, JSON.stringify(items), modalTotal]);
      updated += 1;
    }
    if (b.setProduct) await client.query('UPDATE products SET modal = $2, updated_at = now() WHERE kode = $1', [kode, modal]);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  await recalcModal(db, [kode]);
  res.json({ ok: true, updated });
}));

/* ---------- Checklist rutin & pengingat ---------- */
const PENGINGAT_DEF = { kasir: true, jamKasir: '21:00', opname: true, bulanan: true, domain: '', vps: '' };
/* Pengaturan di-cache di memori: hanya server ini yang menulis tabel settings (lewat setSetting),
   jadi cache selalu sama dengan database. Tanpa cache, pengecekan pengingat tiap menit membuat
   database Neon tidak pernah tidur (scale to zero) dan kuota compute gratis habis di pertengahan bulan. */
const settingCache = new Map();
async function getSetting(key, def) {
  if (!settingCache.has(key)) {
    const r = await db.query('SELECT value FROM settings WHERE key = $1', [key]);
    settingCache.set(key, r.rows[0] ? r.rows[0].value : {});
  }
  return Object.assign({}, def, JSON.parse(JSON.stringify(settingCache.get(key))));
}
async function setSetting(key, value) {
  settingCache.delete(key);
  await db.query('INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, now()) ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = now()', [key, JSON.stringify(value)]);
  settingCache.set(key, JSON.parse(JSON.stringify(value)));
}
// Buku panduan admin (PDF) hanya untuk admin yang sudah masuk.
admin.get('/panduan', (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.download(require('path').join(__dirname, '..', 'assets', 'panduan-admin.pdf'), 'KAmart-panduan-admin.pdf', (err) => {
    if (err && !res.headersSent) res.status(404).json({ error: 'File panduan admin tidak ditemukan di server.' });
  });
});

/* ---------- Asisten AI ---------- */
const AI_MODES = { keuangan: 'Analisa keuangan toko', penjualan: 'Langkah menaikkan penjualan', pemasaran: 'Ide promo dan pemasaran', stok: 'Evaluasi stok dan produk', strategi: 'Strategi 3 bulan ke depan', bebas: 'Pertanyaan bebas' };
const aiUsedToday = async () => (await db.query("SELECT count(*)::int AS n FROM ai_log WHERE (at AT TIME ZONE 'Asia/Jakarta')::date = (now() AT TIME ZONE 'Asia/Jakarta')::date")).rows[0].n;
admin.get('/ai', ah(async (req, res) => {
  const c = ai.config();
  const h = await db.query('SELECT id, at, mode, question, answer, model FROM ai_log ORDER BY at DESC LIMIT 20');
  res.json({ enabled: c.enabled, provider: c.provider, label: c.label || '', model: c.model || '', limit: c.limit, used: await aiUsedToday(), history: h.rows });
}));
admin.post('/ai', ah(async (req, res) => {
  const b = req.body || {};
  const mode = AI_MODES[b.mode] ? b.mode : 'bebas';
  const question = str(b.question, 500);
  const snapshot = typeof b.snapshot === 'string' ? b.snapshot.slice(0, 16000) : '';
  if (!snapshot) throw bad('Data ringkasan toko kosong.');
  if (mode === 'bebas' && !question) throw bad('Tulis pertanyaannya dulu.');
  const c = ai.config();
  if (c.enabled && await aiUsedToday() >= c.limit) throw bad('Batas ' + c.limit + ' pertanyaan AI hari ini sudah tercapai. Coba lagi besok.');
  const user = 'Tugas: ' + AI_MODES[mode] + (question ? '\nPertanyaan pemilik toko: ' + question : '') + '\n\nDATA TOKO:\n' + snapshot;
  const r = await ai.ask(ai.SYSTEM, user);
  const ins = await db.query('INSERT INTO ai_log (mode, question, answer, model) VALUES ($1, $2, $3, $4) RETURNING id, at, mode, question, answer, model',
    [mode, question, r.text, r.label + ' · ' + r.model]);
  res.json({ item: ins.rows[0], used: await aiUsedToday(), limit: c.limit });
}));
admin.delete('/ai/:id', ah(async (req, res) => {
  await db.query('DELETE FROM ai_log WHERE id = $1', [parseInt(req.params.id, 10) || 0]);
  res.json({ ok: true });
}));

admin.post('/tunai', ah(async (req, res) => {
  const { row } = await buatTunai(db, req.body || {}, 'kasir');
  res.status(201).json({ item: mapTunai(row) });
}));
admin.patch('/tunai/:id', ah(async (req, res) => {
  const b = req.body || {};
  const cur = (await db.query('SELECT * FROM cash_services WHERE id = $1', [req.params.id])).rows[0];
  if (!cur) throw new HttpError(404, 'Transaksi tidak ditemukan.');
  const sets = []; const vals = [cur.id];
  if (b.status !== undefined) {
    const st = int(b.status);
    if (![-1, 0, 1, 2].includes(st)) throw bad('Status tidak valid.');
    if (cur.status === -1 && st !== -1) throw bad('Transaksi yang dibatalkan tidak bisa dibuka lagi.');
    vals.push(st); sets.push('status = $' + vals.length);
    sets.push(st === 2 ? 'done_at = COALESCE(done_at, now())' : 'done_at = NULL');
  }
  if (b.gratis !== undefined) {
    const g = b.gratis === true;
    const cfg = master.get().tunai;
    if (g && cur.status < 0) throw bad('Transaksi sudah dibatalkan.');
    vals.push(g); sets.push('gratis = $' + vals.length);
    vals.push(g ? 0 : (master.feeTunai(cfg, cur.nominal) ?? cur.fee)); sets.push('fee = $' + vals.length);
    vals.push(g ? (cur.gratis ? (cur.kembali || 0) : (cur.status >= 1 ? (cur.fee || 0) : 0)) : 0); sets.push('kembali = $' + vals.length);
    if (!g) sets.push("gratis_order = ''");
  }
  const tambah = str(b.note, 140);
  if (tambah) { vals.push(tambah); sets.push("note = CASE WHEN note = '' THEN $" + vals.length + " ELSE note || ' · ' || $" + vals.length + ' END'); }
  if (!sets.length) throw bad('Tidak ada perubahan.');
  const r = await db.query('UPDATE cash_services SET ' + sets.join(', ') + ' WHERE id = $1 RETURNING *', vals);
  res.json({ item: mapTunai(r.rows[0]) });
}));

admin.put('/rutin', ah(async (req, res) => {
  const k = str((req.body || {}).k, 80);
  if (!/^[HWMQY]:[\w-]+\|[\w-]+$/.test(k)) throw bad('Data tidak valid.');
  if (req.body.done) await db.query('INSERT INTO routine_done (k) VALUES ($1) ON CONFLICT (k) DO UPDATE SET at = now()', [k]);
  else await db.query('DELETE FROM routine_done WHERE k = $1', [k]);
  res.json({ ok: true });
}));
admin.put('/pengingat', ah(async (req, res) => {
  const b = req.body || {}; const d = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : '');
  const v = { kasir: b.kasir !== false, jamKasir: /^([01]\d|2[0-3]):[0-5]\d$/.test(b.jamKasir || '') ? b.jamKasir : '21:00',
    opname: b.opname !== false, bulanan: b.bulanan !== false, domain: d(b.domain), vps: d(b.vps) };
  await setSetting('pengingat', v);
  res.json({ pengingat: v });
}));
/* Penjadwal sederhana (cek tiap menit, waktu WIB). Catatan kirim disimpan supaya tidak dobel setelah restart. */
function wib() { const d = new Date(Date.now() + 7 * 3600e3); return { ymd: d.toISOString().slice(0, 10), ym: d.toISOString().slice(0, 7), hm: d.toISOString().slice(11, 16), day: d.getUTCDate(), last: new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate() }; }
let kasirDicek = '';
async function cekPengingat() {
  if (!PUSH_ON) return;
  const p = await getSetting('pengingat', PENGINGAT_DEF); const log = await getSetting('pengingat_log', {}); const t = wib(); const kirim = [];
  const once = (id, key, payload) => { if (log[id] !== key) { log[id] = key; kirim.push(payload); } };
  // Cek tutup kasir paling banyak sekali sehari (bukan tiap menit), supaya database bisa tidur.
  if (p.kasir && t.hm >= p.jamKasir && t.hm < '23:59' && log.kasir !== t.ymd && kasirDicek !== t.ymd) {
    kasirDicek = t.ymd;
    const r = await db.query('SELECT 1 FROM cashclose WHERE date = $1', [t.ymd]);
    if (!r.rowCount) once('kasir', t.ymd, { title: 'Belum tutup kasir hari ini', body: 'Hitung uang di laci dan cocokkan dengan catatan penjualan tunai.', tag: 'rutin-kasir', url: '/#kasir' });
  }
  if (p.opname && t.day === t.last && t.hm >= '19:00') once('opname', t.ym, { title: 'Akhir bulan: waktunya stok opname', body: 'Hitung semua produk di rak hari ini supaya Rekap bulan ini akurat.', tag: 'rutin-opname', url: '/#stok' });
  if (p.bulanan && t.day === 1 && t.hm >= '08:00') once('bulanan', t.ym, { title: 'Rutinitas awal bulan', body: 'Cek Rekap bulan lalu (Arus stok seimbang?), export Excel/PDF, dan tinjau harga jual.', tag: 'rutin-bulanan', url: '/#rutin' });
  for (const [id, nama] of [['domain', 'Domain scurebot.site'], ['vps', 'VPS Rumahweb']]) {
    if (!p[id] || t.hm < '09:00') continue;
    const sisa = Math.round((Date.parse(p[id]) - Date.parse(t.ymd)) / 864e5);
    if ([30, 7, 1].includes(sisa)) once(id, p[id] + ':' + sisa, { title: nama + ' habis ' + sisa + ' hari lagi', body: 'Perpanjang sebelum ' + p[id] + ' supaya toko tetap online.', tag: 'rutin-' + id, url: '/#rutin' });
  }
  if (kirim.length) { await setSetting('pengingat_log', log); for (const k of kirim) await pushAdmins(k); }
}

/* Tutup kasir harian: hitung uang di laci vs catatan. Satu catatan per tanggal (disimpan ulang = diperbarui). */
admin.put('/cashclose/:date', ah(async (req, res) => {
  const date = req.params.date;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw bad('Tanggal tidak valid.');
  const b = req.body || {};
  const n = (k) => { const v = int(b[k]); if (!Number.isInteger(v) || v < 0 || v > 1e9) throw bad('Angka ' + k + ' tidak valid.'); return v; };
  const modal = n('modal'); const tunai = n('tunai'); const kasbon = n('kasbon'); const keluar = n('keluar'); const fisik = n('fisik'); const belanja = b.belanja == null ? 0 : n('belanja');
  const seharusnya = modal + tunai + kasbon - keluar - belanja;
  const pec = {};
  // Pecahan uang kertas: jumlah lembar per nominal. 'koin': total rupiah uang logam.
  Object.keys(b.pecahan || {}).slice(0, 20).forEach((k) => { const v = int(b.pecahan[k]); if (/^\d{1,6}$/.test(k) && Number.isInteger(v) && v > 0 && v < 1e6) pec[k] = v; else if (k === 'koin' && Number.isInteger(v) && v > 0 && v < 1e9) pec.koin = v; });
  const r = await db.query(`INSERT INTO cashclose (date, modal, tunai, kasbon, keluar, ket_keluar, seharusnya, fisik, selisih, pecahan, catatan, belanja, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, now())
     ON CONFLICT (date) DO UPDATE SET modal=$2, tunai=$3, kasbon=$4, keluar=$5, ket_keluar=$6, seharusnya=$7, fisik=$8, selisih=$9, pecahan=$10, catatan=$11, belanja=$12, updated_at=now()
     RETURNING *`, [date, modal, tunai, kasbon, keluar, str(b.ketKeluar, 140), seharusnya, fisik, fisik - seharusnya, JSON.stringify(pec), str(b.catatan, 200), belanja]);
  res.json({ close: mapClose(r.rows[0]) });
}));
admin.delete('/cashclose/:date', ah(async (req, res) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(req.params.date)) throw bad('Tanggal tidak valid.');
  await db.query('DELETE FROM cashclose WHERE date = $1', [req.params.date]);
  res.json({ ok: true });
}));

/* Stok opname: body { date, items: [{kode, fisik, alasan}] }.
 * Selisih (fisik − stok sistem) dicatat sebagai penyesuaian dengan modal rata-rata saat ini. */
const ALASAN = ['rusak', 'hilang', 'pakai', 'salah'];
admin.post('/opname', ah(async (req, res) => {
  const b = req.body || {};
  const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date) ? b.date : null;
  if (!date) throw bad('Tanggal tidak valid.');
  const items = Array.isArray(b.items) ? b.items.slice(0, 1000) : [];
  if (!items.length) throw bad('Belum ada produk yang dihitung.');
  const seen = new Set();
  for (const i of items) {
    i.kode = str(i.kode, 40); i.fisik = int(i.fisik);
    if (!i.kode || seen.has(i.kode)) throw bad('Data produk tidak valid.');
    seen.add(i.kode);
    if (!Number.isInteger(i.fisik) || i.fisik < 0) throw bad('Stok fisik harus angka 0 atau lebih.');
  }
  const gudang = b.gudang === 'rumah' ? 'rumah' : 'toko';
  const batch = 'OP' + Date.now().toString(36).toUpperCase();
  const client = await db.pool.connect();
  let n = 0;
  try {
    await client.query('BEGIN');
    const kodes = items.map((i) => i.kode);
    await client.query('SELECT kode FROM products WHERE kode = ANY($1) ORDER BY kode FOR UPDATE', [kodes]);
    const cur = await client.query(PRODUCTS_SQL + ' WHERE p.kode = ANY($1)', [kodes]);
    const by = {};
    cur.rows.forEach((r) => { by[r.kode] = r; });
    for (const i of items) {
      const p = by[i.kode];
      if (!p) throw bad('Produk ' + i.kode + ' tidak ditemukan.');
      const sistem = gudang === 'rumah' ? Number(p.stok_rumah) : Number(p.stock);
      const diff = i.fisik - sistem;
      if (!diff) continue;
      const alasan = ALASAN.includes(i.alasan) ? i.alasan : '';
      if (!alasan) throw bad('Pilih alasan selisih untuk ' + p.name + '.');
      await client.query('INSERT INTO adjustments (batch, date, kode, qty, sistem, modal, alasan, gudang) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [batch, date, i.kode, diff, sistem, p.modal, alasan, gudang]);
      n += 1;
    }
    if (n) await recalcModal(client, kodes);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  res.status(201).json({ ok: true, batch: n ? batch : null, adjusted: n });
}));
admin.delete('/opname/:batch', ah(async (req, res) => {
  const batch = str(req.params.batch, 40);
  const r = await db.query('DELETE FROM adjustments WHERE batch = $1 RETURNING kode', [batch]);
  if (!r.rowCount) throw new HttpError(404, 'Opname tidak ditemukan.');
  await recalcModal(db, [...new Set(r.rows.map((x) => x.kode))]);
  res.json({ ok: true, removed: r.rowCount });
}));

/* Samakan modal transaksi (per bulan / semua) dengan modal rata-rata dari stok masuk saat barang terjual.
 * body: { month?: 'YYYY-MM' } */
admin.post('/hpp/rehitung', ah(async (req, res) => {
  const month = /^\d{4}-\d{2}$/.test((req.body || {}).month || '') ? req.body.month : null;
  const client = await db.pool.connect();
  let updated = 0;
  try {
    await client.query('BEGIN');
    await client.query('LOCK TABLE orders IN SHARE ROW EXCLUSIVE MODE');
    const si = await client.query('SELECT * FROM stockin');
    const os = await client.query("SELECT id, created_at, stage, items, to_char(created_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM') AS mo FROM orders WHERE stage >= 0");
    const pr = await client.query('SELECT kode, modal FROM products');
    const aj = await client.query('SELECT * FROM adjustments');
    const fb = {};
    pr.rows.forEach((r) => { fb[r.kode] = r.modal; });
    const r = hpp.hppReplay(si.rows.map(mapStock), os.rows.map((o) => ({ id: o.id, createdAt: o.created_at, stage: o.stage, items: o.items })), { fallback: fb, adjust: aj.rows.map(mapAdj) });
    for (const o of os.rows) {
      if (month && o.mo !== month) continue;
      const m = r.jual[o.id] || {};
      let ch = false;
      const items = (o.items || []).map((i) => {
        if (m[i.kode] == null) return i;
        const nm = Math.round(m[i.kode]);
        if (nm === Number(i.modal)) return i;
        ch = true;
        return Object.assign({}, i, { modal: nm });
      });
      if (!ch) continue;
      const modalTotal = items.reduce((t, i) => t + (Number(i.qty) || 0) * (Number(i.modal) || 0), 0);
      await client.query('UPDATE orders SET items = $2, modal_total = $3 WHERE id = $1', [o.id, JSON.stringify(items), modalTotal]);
      updated += 1;
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  res.json({ ok: true, updated });
}));

/* Transfer stok antar gudang (rumah <-> toko). Stok gudang asal tidak boleh minus. */
const NAMA_GUDANG = { toko: 'Sanly (toko)', rumah: 'Rumah' };
admin.post('/transfers', ah(async (req, res) => {
  const b = req.body || {};
  const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date) ? b.date : null;
  if (!date) throw bad('Tanggal tidak valid.');
  const dari = b.dari === 'toko' ? 'toko' : 'rumah', ke = dari === 'toko' ? 'rumah' : 'toko';
  const raw = Array.isArray(b.items) ? b.items.slice(0, 200) : [];
  const qty = {};
  raw.forEach((x, i) => {
    const kode = str(x && x.kode, 40), q = int(x && x.qty);
    if (!kode) throw bad('Baris ' + (i + 1) + ': pilih produk.');
    if (!Number.isInteger(q) || q < 1) throw bad('Baris ' + (i + 1) + ': jumlah harus 1 atau lebih.');
    qty[kode] = (qty[kode] || 0) + q;
  });
  const kodes = Object.keys(qty);
  if (!kodes.length) throw bad('Tambahkan minimal satu produk.');
  const batch = 'TF' + Date.now().toString(36).toUpperCase();
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT kode FROM products WHERE kode = ANY($1) ORDER BY kode FOR UPDATE', [kodes]);
    const cur = await client.query(PRODUCTS_SQL + ' WHERE p.kode = ANY($1)', [kodes]);
    const by = Object.fromEntries(cur.rows.map((r) => [r.kode, r]));
    for (const k of kodes) {
      const p = by[k];
      if (!p) throw bad('Produk ' + k + ' tidak ditemukan.');
      const ada = Number(dari === 'rumah' ? p.stok_rumah : p.stock);
      if (ada < qty[k]) throw bad('Stok ' + p.name + ' di gudang ' + NAMA_GUDANG[dari] + ' tinggal ' + Math.max(0, ada) + '.');
      await client.query('INSERT INTO stock_transfer (batch, date, kode, qty, dari, ke, ket) VALUES ($1,$2,$3,$4,$5,$6,$7)', [batch, date, k, qty[k], dari, ke, str(b.ket, 120)]);
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  res.status(201).json({ ok: true, batch });
}));
admin.delete('/transfers/:batch', ah(async (req, res) => {
  const batch = str(req.params.batch, 40);
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const rows = (await client.query('SELECT * FROM stock_transfer WHERE batch = $1', [batch])).rows;
    if (!rows.length) throw new HttpError(404, 'Transfer tidak ditemukan.');
    const kodes = [...new Set(rows.map((r) => r.kode))];
    await client.query('SELECT kode FROM products WHERE kode = ANY($1) ORDER BY kode FOR UPDATE', [kodes]);
    const by = Object.fromEntries((await client.query(PRODUCTS_SQL + ' WHERE p.kode = ANY($1)', [kodes])).rows.map((r) => [r.kode, r]));
    for (const r of rows) {
      // Membatalkan transfer = barang kembali dari gudang tujuan; stok tujuan tidak boleh jadi minus (mis. sudah terjual).
      const p = by[r.kode], ada = Number(r.ke === 'rumah' ? p.stok_rumah : p.stock);
      if (ada < r.qty) throw bad('Tidak bisa dibatalkan: ' + p.name + ' di gudang ' + NAMA_GUDANG[r.ke] + ' tinggal ' + Math.max(0, ada) + ' (sudah terjual/terpakai).');
    }
    await client.query('DELETE FROM stock_transfer WHERE batch = $1', [batch]);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  res.json({ ok: true });
}));

/* Nota pembelian (lihat nota.js): POST/PUT/DELETE /api/admin/purchases */
const nota = require('./nota')({ admin, db, ah, bad, str, int, HttpError, recalcModal, PRODUCTS_SQL });
/* Dompet (lihat dompet.js): GET /api/admin/dompet, /wallets, /wallet-tx, /dompet-setting */
require('./dompet')({ admin, db, ah, bad, str, int, HttpError, master, getSetting, setSetting });
/* Modal & aset untuk BEP (lihat modal.js): /api/admin/capital, /api/admin/assets */
const modalAset = require('./modal')({ admin, db, ah, bad, str, int, HttpError });

/* Ubah / hapus catatan stok masuk. Stok = stok masuk − terjual, jadi dicek supaya tidak minus. */
async function stockOfKode(client, kode, gudang) {
  const r = await client.query(PRODUCTS_SQL + ' WHERE p.kode = $1', [kode]);
  return r.rows[0] ? { name: r.rows[0].name, stock: Number(gudang === 'rumah' ? r.rows[0].stok_rumah : r.rows[0].stock) } : null;
}
admin.put('/stockin/:id', ah(async (req, res) => {
  const id = int(req.params.id);
  const b = req.body || {};
  const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date) ? b.date : null;
  const kode = str(b.kode, 40);
  const qty = int(b.qty); const harga = int(b.harga);
  if (!Number.isInteger(id)) throw bad('Catatan tidak valid.');
  if (!date) throw bad('Tanggal tidak valid.');
  if (!Number.isInteger(qty) || qty < 1) throw bad('Jumlah harus 1 atau lebih.');
  if (!Number.isInteger(harga) || harga < 1) throw bad('Isi harga beli per unit.');
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const cur = await client.query('SELECT * FROM stockin WHERE id = $1 FOR UPDATE', [id]);
    if (!cur.rowCount) throw new HttpError(404, 'Catatan stok tidak ditemukan.');
    const old = cur.rows[0];
    await client.query('SELECT kode FROM products WHERE kode = ANY($1) ORDER BY kode FOR UPDATE', [[old.kode, kode]]);
    const np = await stockOfKode(client, kode, old.gudang);
    if (!np) throw bad('Produk tidak ditemukan.');
    const op = old.kode === kode ? np : await stockOfKode(client, old.kode, old.gudang);
    const sisaLama = op.stock - old.qty + (old.kode === kode ? qty : 0);
    if (sisaLama < 0) throw bad('Stok ' + op.name + ' akan minus ' + (-sisaLama) + ' karena sudah terjual. Kurangi perubahan atau batalkan pesanannya dulu.');
    await client.query('UPDATE stockin SET date = $2, kode = $3, qty = $4, harga = $5, harga_struk = $5, tempat = $6, sumber = $7 WHERE id = $1',
      [id, date, kode, qty, harga, str(b.tempat, 60), b.sumber === 'laci' ? 'laci' : '']);
    if (old.purchase_id != null) {
      const n = await client.query('SELECT count(*)::int AS n FROM stockin WHERE purchase_id = $1', [old.purchase_id]);
      if (n.rows[0].n === 1) await client.query('UPDATE purchases SET date = $2, supplier = $3, sumber = $4, updated_at = now() WHERE id = $1',
        [old.purchase_id, date, str(b.tempat, 60), b.sumber === 'laci' ? 'laci' : '']);
      await nota.susunUlang(client, old.purchase_id);
    }
    await recalcModal(client, [...new Set([old.kode, kode])]);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  res.json({ ok: true });
}));
admin.delete('/stockin/:id', ah(async (req, res) => {
  const id = int(req.params.id);
  if (!Number.isInteger(id)) throw bad('Catatan tidak valid.');
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const cur = await client.query('SELECT * FROM stockin WHERE id = $1 FOR UPDATE', [id]);
    if (!cur.rowCount) throw new HttpError(404, 'Catatan stok tidak ditemukan.');
    const old = cur.rows[0];
    await client.query('SELECT kode FROM products WHERE kode = $1 FOR UPDATE', [old.kode]);
    const op = await stockOfKode(client, old.kode, old.gudang);
    if (op && op.stock - old.qty < 0) throw bad('Tidak bisa dihapus: ' + op.name + ' sudah terjual, stok akan minus ' + (old.qty - op.stock) + '.');
    await client.query('DELETE FROM stockin WHERE id = $1', [id]);
    if (old.purchase_id != null) await nota.susunUlang(client, old.purchase_id);
    await recalcModal(client, [old.kode]);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  res.json({ ok: true });
}));

admin.post('/customers', ah(async (req, res) => {
  const b = req.body || {};
  const name = str(b.name, 60);
  if (!name) throw bad('Isi nama pelanggan.');
  try {
    await db.query('INSERT INTO customers (name, line, wa) VALUES ($1,$2,$3)', [name, str(b.line, 60), str(b.wa, 30)]);
  } catch (e) {
    if (e.code === '23505') throw new HttpError(409, name + ' sudah terdaftar.');
    throw e;
  }
  res.status(201).json({ ok: true });
}));

admin.post('/orders', ah(async (req, res) => {
  const b = req.body || {};
  const buyer = str(b.customerName, 60);
  const c = buyer ? await findCustomer(db, buyer) : null;
  const { row } = await createOrder({
    items: b.items, source: 'kasir', customerName: c ? c.name : 'Pembeli umum', customerLine: c ? c.line : '',
    pay: b.pay, slot: 'Kasir', note: str(b.note, 140), cashIn: b.cashIn, cashExact: b.cashExact === true, allowHidden: true, voucher: b.voucher,
  });
  // Belanja untuk pengajuan tarik/setor tunai: gratiskan biaya jasa jika total memenuhi syarat.
  let tunai = null;
  const tid = str(b.tunaiId, 40);
  if (tid) {
    const min = +master.get().tunai.gratisBelanja || 0;
    const cur = (await db.query('SELECT * FROM cash_services WHERE id = $1', [tid])).rows[0];
    if (cur && cur.status >= 0 && cur.status < 2) {
      const total = +row.total || 0;
      if (cur.gratis) tunai = { item: mapTunai(cur), gratis: true, baru: false };
      else if (min > 0 && total >= min) tunai = { item: mapTunai(await gratiskanTunai(db, cur, 'Gratis biaya: belanja ' + row.code, row.id)), gratis: true, baru: true };
      else tunai = { item: mapTunai(cur), gratis: false, kurang: Math.max(0, min - total) };
    }
  }
  res.status(201).json({ order: mapOrder(row), tunai });
}));

admin.patch('/orders/:id', ah(async (req, res) => {
  const b = req.body || {};
  const sets = []; const vals = [req.params.id];
  if (b.stage !== undefined) {
    const st = int(b.stage);
    if (!Number.isInteger(st) || st < -1 || st > STAGES_MAX) throw bad('Tahap tidak valid.');
    vals.push(st); sets.push('stage = $' + vals.length);
  }
  if (b.paid === true) sets.push('paid = TRUE, paid_at = COALESCE(paid_at, now())');
  // Catatan tambahan (mis. alasan batal / koreksi kasir) ditambahkan ke catatan yang sudah ada.
  const tambah = str(b.note, 140);
  if (tambah) { vals.push(tambah); sets.push("note = CASE WHEN COALESCE(note, '') = '' THEN $" + vals.length + " ELSE note || ' · ' || $" + vals.length + ' END'); }
  if (!sets.length) throw bad('Tidak ada perubahan.');
  const r = await db.query('UPDATE orders SET ' + sets.join(', ') + ' WHERE id = $1 RETURNING *', vals);
  if (!r.rowCount) throw new HttpError(404, 'Pesanan tidak ditemukan.');
  if (b.stage !== undefined) await recalcModal(db, [...new Set((r.rows[0].items || []).map((i) => i.kode))]).catch((e) => console.error('Hitung modal gagal:', e.message));
  const tunai = r.rows[0].stage === -1 ? await batalkanGratis(db, r.rows[0]) : [];
  res.json({ order: mapOrder(r.rows[0]), tunai });
}));

admin.post('/kasbon/settle', ah(async (req, res) => {
  const name = str(req.body && req.body.name, 60);
  if (!name) throw bad('Nama pelanggan kosong.');
  const r = await db.query(
    `UPDATE orders SET paid = TRUE, paid_at = now()
     WHERE NOT paid AND stage >= 0 AND (pay = 'Kasbon' OR stage = 3) AND lower(customer_name) = lower($1)`,
    [name],
  );
  res.json({ updated: r.rowCount });
}));

admin.post('/push/subscribe', ah(async (req, res) => {
  const sub = (req.body && req.body.subscription) || {};
  const endpoint = String(sub.endpoint || '');
  const keys = sub.keys || {};
  if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000 || typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string') {
    throw bad('Data langganan notifikasi tidak valid.');
  }
  await db.query(
    `INSERT INTO push_subs (endpoint, p256dh, auth) VALUES ($1,$2,$3)
     ON CONFLICT (endpoint) DO UPDATE SET p256dh = $2, auth = $3`,
    [endpoint, keys.p256dh.slice(0, 200), keys.auth.slice(0, 100)],
  );
  res.status(201).json({ ok: true, enabled: PUSH_ON });
}));

admin.post('/push/unsubscribe', ah(async (req, res) => {
  await db.query('DELETE FROM push_subs WHERE endpoint = $1', [String((req.body && req.body.endpoint) || '')]);
  res.json({ ok: true });
}));

admin.post('/push/test', ah(async (req, res) => {
  if (!PUSH_ON) throw bad('Web Push belum aktif di server. Isi VAPID_PUBLIC_KEY dan VAPID_PRIVATE_KEY.');
  await pushAdmins({ title: 'Tes notifikasi KAmart', body: 'Notifikasi HP sudah aktif.', tag: 'tes', url: '/#pesanan' });
  res.json({ ok: true });
}));

app.use('/api/admin', admin);

app.use((req, res) => res.status(404).json({ error: 'Alamat API tidak ditemukan.' }));
app.use((err, req, res, next) => {
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Data terlalu besar.' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Format data tidak valid.' });
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 && !err.expose ? 'Terjadi kesalahan di server.' : err.message });
});

(async () => {
  try {
    await migrate(db);
    await master.load(db);
    if (AUTO_SEED && (await seedIfEmpty(db))) console.log('Data awal KAmart dimasukkan.');
    console.log('Pembayaran QRIS: ' + midtrans.mode);
    console.log('Penyimpanan foto: ' + (storage.ENABLED ? 'Neon Object Storage (bucket ' + storage.BUCKET + ')' : 'database (bucket belum diatur)'));
    // Pindahkan foto lama (data URL di kolom img) ke penyimpanan baru.
    const legacy = await db.query("SELECT kode, img FROM products WHERE img LIKE 'data:%'");
    for (const r of legacy.rows) {
      try {
        const url = await storage.saveImage(db, r.kode, r.img, '');
        await db.query('UPDATE products SET img = $2 WHERE kode = $1', [r.kode, url]);
        console.log('Foto ' + r.kode + ' dipindahkan.');
      } catch (e) { console.error('Pindah foto ' + r.kode + ' gagal:', e.message); }
    }
    // Modal produk mengikuti rata-rata stok masuk.
    await recalcModal(db, null).catch((e) => console.error('Hitung modal rata-rata gagal:', e.message));
    app.listen(PORT, () => console.log('KAmart API berjalan di port ' + PORT));
    setInterval(() => cekPengingat().catch((e) => console.error('Pengingat gagal:', e.message)), 60e3);
  } catch (e) {
    console.error('Gagal menyiapkan database:', e.message);
    process.exit(1);
  }
})();
