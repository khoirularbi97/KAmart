-- Skema database KAmart (PostgreSQL / Neon). Aman dijalankan berulang kali.

CREATE TABLE IF NOT EXISTS products (
  kode        TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  cat         TEXT NOT NULL DEFAULT 'Lainnya',
  unit        TEXT NOT NULL DEFAULT 'pcs',
  modal       INTEGER NOT NULL DEFAULT 0,
  jual        INTEGER NOT NULL DEFAULT 0,
  min_stock   INTEGER NOT NULL DEFAULT 0,
  online      BOOLEAN NOT NULL DEFAULT TRUE,
  img         TEXT NOT NULL DEFAULT '',
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS customers (
  id          SERIAL PRIMARY KEY,
  name        TEXT NOT NULL,
  line        TEXT NOT NULL DEFAULT '',
  wa          TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS customers_name_lower ON customers (lower(name));

CREATE TABLE IF NOT EXISTS stockin (
  id          SERIAL PRIMARY KEY,
  date        DATE NOT NULL,
  kode        TEXT NOT NULL REFERENCES products(kode) ON UPDATE CASCADE,
  qty         INTEGER NOT NULL CHECK (qty > 0),
  harga       INTEGER NOT NULL DEFAULT 0,
  tempat      TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS stockin_kode ON stockin (kode);

-- items: [{kode, name, qty, price, modal}] disimpan sebagai salinan harga saat transaksi.
-- stage: 0 Baru, 1 Disiapkan, 2 Siap diambil, 3 Selesai, -1 Dibatalkan (stok kembali).
CREATE TABLE IF NOT EXISTS orders (
  id            TEXT PRIMARY KEY,
  code          TEXT NOT NULL,
  source        TEXT NOT NULL CHECK (source IN ('online', 'kasir')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  customer_name TEXT NOT NULL,
  customer_line TEXT NOT NULL DEFAULT '',
  items         JSONB NOT NULL,
  total         INTEGER NOT NULL,
  modal_total   INTEGER NOT NULL,
  pay           TEXT NOT NULL,
  paid          BOOLEAN NOT NULL DEFAULT FALSE,
  paid_at       TIMESTAMPTZ,
  stage         INTEGER NOT NULL DEFAULT 0 CHECK (stage BETWEEN -1 AND 3),
  slot          TEXT NOT NULL DEFAULT '',
  note          TEXT NOT NULL DEFAULT '',
  cash_in       INTEGER,
  change_amt    INTEGER,
  public_token  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS orders_created ON orders (created_at DESC);
CREATE INDEX IF NOT EXISTS orders_token ON orders (public_token);

-- Langganan Web Push untuk HP admin (notifikasi pesanan masuk walau aplikasi ditutup).
CREATE TABLE IF NOT EXISTS push_subs (
  endpoint    TEXT PRIMARY KEY,
  p256dh      TEXT NOT NULL,
  auth        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Cadangan penyimpanan foto produk jika bucket Neon Object Storage belum diatur.
CREATE TABLE IF NOT EXISTS product_images (
  kode        TEXT PRIMARY KEY,
  mime        TEXT NOT NULL,
  data        BYTEA NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Transaksi QRIS Midtrans per pesanan (satu pesanan bisa punya beberapa QR jika yang lama kedaluwarsa).
CREATE TABLE IF NOT EXISTS payments (
  mt_order_id TEXT PRIMARY KEY,
  order_id    TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  amount      INTEGER NOT NULL,
  qr_string   TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'pending',
  expires_at  TIMESTAMPTZ NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payments_order ON payments (order_id, created_at DESC);
ALTER TABLE payments ADD COLUMN IF NOT EXISTS qr_url TEXT NOT NULL DEFAULT '';

-- Pengaturan / data master (kategori, metode bayar, waktu ambil, dll.) dalam bentuk JSON.
CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Metode bayar kini diatur lewat Kelola Master, jadi batasan lama dilepas.
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_pay_check;

-- Promo & diskon (harga coret, beli X, minimal belanja, voucher). Isi promo disimpan sebagai JSON.
CREATE TABLE IF NOT EXISTS promos (
  id         TEXT PRIMARY KEY,
  data       JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS subtotal INTEGER;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS diskon JSONB NOT NULL DEFAULT '[]';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS voucher TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS orders_voucher ON orders (voucher) WHERE voucher <> '';

-- Pengeluaran operasional (kantong plastik, bensin, dll.) untuk menghitung untung bersih.
CREATE TABLE IF NOT EXISTS expenses (
  id          SERIAL PRIMARY KEY,
  date        DATE NOT NULL,
  ket         TEXT NOT NULL,
  jumlah      INTEGER NOT NULL CHECK (jumlah >= 0),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS expenses_date ON expenses (date);

-- Stok opname: penyesuaian stok (qty + lebih, - kurang). modal = modal rata-rata saat opname.
CREATE TABLE IF NOT EXISTS adjustments (
  id          SERIAL PRIMARY KEY,
  batch       TEXT NOT NULL,
  date        DATE NOT NULL,
  kode        TEXT NOT NULL REFERENCES products(kode) ON UPDATE CASCADE,
  qty         INTEGER NOT NULL CHECK (qty <> 0),
  sistem      INTEGER NOT NULL DEFAULT 0,
  modal       INTEGER NOT NULL DEFAULT 0,
  alasan      TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS adjustments_kode ON adjustments (kode);
CREATE INDEX IF NOT EXISTS adjustments_batch ON adjustments (batch);

-- Tutup kasir: uang di laci vs catatan penjualan tunai, satu baris per hari.
CREATE TABLE IF NOT EXISTS cashclose (
  date        DATE PRIMARY KEY,
  modal       INTEGER NOT NULL DEFAULT 0,
  tunai       INTEGER NOT NULL DEFAULT 0,
  kasbon      INTEGER NOT NULL DEFAULT 0,
  keluar      INTEGER NOT NULL DEFAULT 0,
  ket_keluar  TEXT NOT NULL DEFAULT '',
  seharusnya  INTEGER NOT NULL DEFAULT 0,
  fisik       INTEGER NOT NULL DEFAULT 0,
  selisih     INTEGER NOT NULL DEFAULT 0,
  pecahan     JSONB NOT NULL DEFAULT '{}',
  catatan     TEXT NOT NULL DEFAULT '',
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Belanja stok dibayar dari laci kasir ('laci') atau uang lain ('').
ALTER TABLE stockin ADD COLUMN IF NOT EXISTS sumber TEXT NOT NULL DEFAULT '';
ALTER TABLE cashclose ADD COLUMN IF NOT EXISTS belanja INTEGER NOT NULL DEFAULT 0;

-- Checklist rutin: k = '<periode>|<item>' (mis. 'H:2026-11-26|kasir'). Ada baris = sudah dicentang.
CREATE TABLE IF NOT EXISTS routine_done (
  k   TEXT PRIMARY KEY,
  at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Ulasan pembeli (bintang 1-5, pilihan cepat, saran) disimpan di pesanannya; hanya dilihat admin.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS review JSONB;

-- Riwayat Asisten AI (jawaban disimpan supaya bisa dibaca ulang; dipakai juga untuk batas harian).
CREATE TABLE IF NOT EXISTS ai_log (
  id SERIAL PRIMARY KEY,
  at TIMESTAMPTZ NOT NULL DEFAULT now(),
  mode TEXT NOT NULL DEFAULT 'bebas',
  question TEXT NOT NULL DEFAULT '',
  answer TEXT NOT NULL,
  model TEXT NOT NULL DEFAULT ''
);

-- Layanan tarik/setor tunai. status: 0 diajukan, 1 uang masuk terverifikasi, 2 selesai, -1 batal.
CREATE TABLE IF NOT EXISTS cash_services (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  jenis TEXT NOT NULL CHECK (jenis IN ('tarik', 'setor')),
  source TEXT NOT NULL DEFAULT 'online',
  customer_name TEXT NOT NULL,
  customer_line TEXT NOT NULL DEFAULT '',
  slot TEXT NOT NULL DEFAULT '',
  nominal INTEGER NOT NULL CHECK (nominal > 0),
  fee INTEGER NOT NULL DEFAULT 0,
  biaya_bank INTEGER NOT NULL DEFAULT 0,
  tujuan TEXT NOT NULL DEFAULT '',
  status SMALLINT NOT NULL DEFAULT 0,
  gratis BOOLEAN NOT NULL DEFAULT FALSE,
  note TEXT NOT NULL DEFAULT '',
  public_token TEXT,
  done_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS cash_services_created ON cash_services (created_at DESC);
ALTER TABLE cash_services ADD COLUMN IF NOT EXISTS rekening TEXT NOT NULL DEFAULT '';
-- Cara bayar tarik tunai: 'manual' (transfer ke nomor rekening) atau 'qr' (scan QR Terima Transfer dari admin, nominal otomatis).
ALTER TABLE cash_services ADD COLUMN IF NOT EXISTS cara TEXT NOT NULL DEFAULT '';
-- Biaya jasa yang sudah dibayar lalu digratiskan (karena belanja) dan harus dikembalikan tunai ke pembeli.
ALTER TABLE cash_services ADD COLUMN IF NOT EXISTS kembali INT NOT NULL DEFAULT 0;
-- Pesanan kasir yang membuat biaya jasa gratis; jika pesanan itu dibatalkan, gratisnya ikut dibatalkan (BUG-09).
ALTER TABLE cash_services ADD COLUMN IF NOT EXISTS gratis_order TEXT NOT NULL DEFAULT '';

-- Tanggal produk pertama kali dibuat (untuk poster "Produk baru"). Produk lama diisi dari stok masuk pertama.
ALTER TABLE products ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ;
UPDATE products p SET created_at = COALESCE((SELECT MIN(s.date)::timestamptz FROM stockin s WHERE s.kode = p.kode), p.updated_at)
  WHERE p.created_at IS NULL;
ALTER TABLE products ALTER COLUMN created_at SET DEFAULT now();

-- Produk diarsipkan: hilang dari toko, kasir, dan daftar produk, tetapi riwayatnya tetap.
ALTER TABLE products ADD COLUMN IF NOT EXISTS archived BOOLEAN NOT NULL DEFAULT FALSE;

-- Nota pembelian: satu struk belanja = satu nota berisi satu atau lebih baris stok masuk.
-- Ongkir dan diskon nota dibagi ke baris sesuai nilainya; stockin.harga = harga modal per unit sesudah
-- pembagian itu, stockin.harga_struk = harga per unit yang tertulis di struk.
CREATE TABLE IF NOT EXISTS purchases (
  id          SERIAL PRIMARY KEY,
  kode        TEXT NOT NULL UNIQUE,
  date        DATE NOT NULL,
  supplier    TEXT NOT NULL DEFAULT '',
  ref         TEXT NOT NULL DEFAULT '',
  ongkir      INTEGER NOT NULL DEFAULT 0 CHECK (ongkir >= 0),
  diskon      INTEGER NOT NULL DEFAULT 0 CHECK (diskon >= 0),
  sumber      TEXT NOT NULL DEFAULT '',
  catatan     TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS purchases_date ON purchases (date DESC);
ALTER TABLE stockin ADD COLUMN IF NOT EXISTS purchase_id INTEGER REFERENCES purchases(id) ON DELETE SET NULL;
ALTER TABLE stockin ADD COLUMN IF NOT EXISTS harga_struk INTEGER;
CREATE INDEX IF NOT EXISTS stockin_purchase ON stockin (purchase_id);
-- Penghitung nomor nota per tanggal, supaya nomor nota yang dihapus tidak dipakai ulang.
CREATE TABLE IF NOT EXISTS nota_seq (date DATE PRIMARY KEY, n INTEGER NOT NULL);

-- Data lama: stok masuk yang belum punya nota dikelompokkan per (tanggal, tempat beli, sumber uang) menjadi satu nota.
DO $$
DECLARE g RECORD; pid INTEGER; pre TEXT; n INTEGER;
BEGIN
  FOR g IN SELECT date, tempat, sumber, MIN(id) AS mid FROM stockin WHERE purchase_id IS NULL
           GROUP BY date, tempat, sumber ORDER BY date, MIN(id) LOOP
    pre := 'NB-' || to_char(g.date, 'YYYYMMDD') || '-';
    INSERT INTO nota_seq (date, n)
      VALUES (g.date, (SELECT COALESCE(MAX(NULLIF(regexp_replace(substr(kode, length(pre) + 1), '\D', '', 'g'), '')::int), 0) + 1
                       FROM purchases WHERE kode LIKE pre || '%'))
      ON CONFLICT (date) DO UPDATE SET n = nota_seq.n + 1 RETURNING nota_seq.n INTO n;
    INSERT INTO purchases (kode, date, supplier, sumber) VALUES (pre || lpad(n::text, 2, '0'), g.date, g.tempat, g.sumber)
      RETURNING id INTO pid;
    UPDATE stockin SET purchase_id = pid, harga_struk = COALESCE(harga_struk, harga)
      WHERE purchase_id IS NULL AND date = g.date AND tempat = g.tempat AND sumber = g.sumber;
  END LOOP;
END $$;

-- Dompet: tempat uang toko berada. Saldo dihitung di aplikasi dari transaksi toko + catatan manual di wallet_tx.
CREATE TABLE IF NOT EXISTS wallets (
  id          SERIAL PRIMARY KEY,
  nama        TEXT NOT NULL,
  jenis       TEXT NOT NULL CHECK (jenis IN ('cash', 'merchant', 'bank', 'ewallet')),
  nomor       TEXT NOT NULL DEFAULT '',
  saldo_awal  INTEGER NOT NULL DEFAULT 0,
  tgl_awal    DATE NOT NULL DEFAULT CURRENT_DATE,
  metode      TEXT[] NOT NULL DEFAULT '{}',   -- kode metode bayar yang uangnya masuk ke dompet ini
  laci        BOOLEAN NOT NULL DEFAULT FALSE, -- dompet laci kasir (saldo ikut hasil hitung tutup kasir)
  aktif       BOOLEAN NOT NULL DEFAULT TRUE,
  urut        INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Catatan manual: pindah dana antar dompet, uang masuk/keluar lain, koreksi saldo (nominal bisa minus).
CREATE TABLE IF NOT EXISTS wallet_tx (
  id          SERIAL PRIMARY KEY,
  date        DATE NOT NULL,
  jenis       TEXT NOT NULL CHECK (jenis IN ('pindah', 'masuk', 'keluar', 'koreksi')),
  dari        INTEGER REFERENCES wallets(id) ON DELETE CASCADE,
  ke          INTEGER REFERENCES wallets(id) ON DELETE CASCADE,
  nominal     INTEGER NOT NULL,
  biaya       INTEGER NOT NULL DEFAULT 0,
  ket         TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS wallet_tx_date ON wallet_tx (date DESC);

-- Pengeluaran dibayar dari: 'laci' (dikurangkan di tutup kasir), 'w:<id>' (dompet), atau '' (tidak tercatat di dompet).
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS sumber TEXT NOT NULL DEFAULT '';

-- Dua gudang: 'toko' = stok di PT Sanly (yang dijual di toko & kasir), 'rumah' = stok cadangan di rumah (tidak dijual).
-- Data lama dianggap ada di gudang toko.
ALTER TABLE stockin ADD COLUMN IF NOT EXISTS gudang TEXT NOT NULL DEFAULT 'toko';
ALTER TABLE purchases ADD COLUMN IF NOT EXISTS gudang TEXT NOT NULL DEFAULT 'toko';
ALTER TABLE adjustments ADD COLUMN IF NOT EXISTS gudang TEXT NOT NULL DEFAULT 'toko';
-- Transfer stok antar gudang (mis. barang dibawa dari rumah ke PT). Satu kali transfer = satu batch berisi beberapa produk.
CREATE TABLE IF NOT EXISTS stock_transfer (
  id          SERIAL PRIMARY KEY,
  batch       TEXT NOT NULL,
  date        DATE NOT NULL,
  kode        TEXT NOT NULL REFERENCES products(kode) ON UPDATE CASCADE,
  qty         INTEGER NOT NULL CHECK (qty > 0),
  dari        TEXT NOT NULL CHECK (dari IN ('toko', 'rumah')),
  ke          TEXT NOT NULL CHECK (ke IN ('toko', 'rumah') AND ke <> dari),
  ket         TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS stock_transfer_batch ON stock_transfer (batch);
CREATE INDEX IF NOT EXISTS stock_transfer_kode ON stock_transfer (kode);

-- Modal & aset (BEP). capital: setoran modal ('setor') dan uang diambil pemilik ('prive').
CREATE TABLE IF NOT EXISTS capital (
  id          SERIAL PRIMARY KEY,
  date        DATE NOT NULL,
  jenis       TEXT NOT NULL CHECK (jenis IN ('setor', 'prive')),
  ket         TEXT NOT NULL DEFAULT '',
  nominal     INTEGER NOT NULL CHECK (nominal > 0),
  dompet      INTEGER REFERENCES wallets(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- assets: disusutkan garis lurus (harga − nilai_sisa) / umur_bulan per bulan mulai bulan beli.
CREATE TABLE IF NOT EXISTS assets (
  id          SERIAL PRIMARY KEY,
  nama        TEXT NOT NULL,
  date        DATE NOT NULL,
  harga       INTEGER NOT NULL CHECK (harga > 0),
  umur_bulan  INTEGER NOT NULL CHECK (umur_bulan > 0),
  nilai_sisa  INTEGER NOT NULL DEFAULT 0 CHECK (nilai_sisa >= 0),
  dompet      INTEGER REFERENCES wallets(id) ON DELETE SET NULL,
  ket         TEXT NOT NULL DEFAULT '',
  dilepas     BOOLEAN NOT NULL DEFAULT FALSE,
  tgl_lepas   DATE,
  nilai_lepas INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
