/* Dompet: tempat uang toko berada (laci kasir, merchant QRIS, rekening bank, e-wallet).
   Server hanya menyimpan daftar dompet dan catatan manual (pindah dana, uang masuk/keluar, koreksi saldo).
   Saldo dihitung di aplikasi admin dari penjualan, nota belanja, tutup kasir, dan layanan tarik/setor tunai. */
const JENIS = ['cash', 'merchant', 'bank', 'ewallet'];
const TX = ['pindah', 'masuk', 'keluar', 'koreksi'];
const EWALLET = /\b(dana|ovo|gopay|go-pay|shopeepay|linkaja|isaku|sakuku)\b/i;

const mapWallet = (r) => ({ id: String(r.id), nama: r.nama, jenis: r.jenis, nomor: r.nomor, saldoAwal: r.saldo_awal,
  tglAwal: r.tgl_awal, metode: r.metode || [], laci: r.laci, aktif: r.aktif, urut: r.urut });
const mapTx = (r) => ({ id: String(r.id), date: r.date, jenis: r.jenis, dari: r.dari != null ? String(r.dari) : '', ke: r.ke != null ? String(r.ke) : '',
  nominal: r.nominal, biaya: r.biaya, ket: r.ket, createdAt: r.created_at });

module.exports = function daftarDompet({ admin, db, ah, bad, str, int, HttpError, master, getSetting, setSetting }) {
  const hariIni = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10); // WIB

  /* Dompet bawaan dibuat sekali saat halaman Dompet pertama kali dibuka. */
  async function siapkan() {
    const n = await db.query('SELECT count(*)::int AS n FROM wallets');
    if (n.rows[0].n) return;
    const m = master.get(), tgl = hariIni();
    const rows = [
      { nama: 'Laci kasir', jenis: 'cash', nomor: '', metode: ['Tunai', 'Kasbon'], laci: true },
      { nama: 'Kas layanan tunai', jenis: 'cash', nomor: '', metode: [], laci: false, kasTunai: true },
      { nama: 'Merchant QRIS', jenis: 'merchant', nomor: '', metode: ['QRIS'], laci: false },
      ...((m.tunai && m.tunai.rekeningList) || []).map((r) => ({ nama: r.label || 'Rekening', jenis: EWALLET.test(r.label) ? 'ewallet' : 'bank',
        nomor: String(r.nomor || '').replace(/\s+/g, ''), metode: [], laci: false })),
    ];
    for (let i = 0; i < rows.length; i++) {
      const w = rows[i];
      const r = await db.query('INSERT INTO wallets (nama, jenis, nomor, metode, laci, tgl_awal, urut) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', [w.nama, w.jenis, w.nomor, w.metode, w.laci, tgl, i]);
      // Layanan tarik/setor tunai memakai kas terpisah dari laci toko.
      if (w.kasTunai) await setSetting('dompet', { setorDari: '', tunaiCash: String(r.rows[0].id) });
    }
  }

  function walletBody(b) {
    b = b || {};
    const nama = str(b.nama, 40);
    if (!nama) throw bad('Isi nama dompet.');
    const jenis = JENIS.includes(b.jenis) ? b.jenis : null;
    if (!jenis) throw bad('Pilih jenis dompet.');
    const saldoAwal = b.saldoAwal === '' || b.saldoAwal == null ? 0 : int(b.saldoAwal);
    if (!Number.isInteger(saldoAwal) || Math.abs(saldoAwal) > 2e9) throw bad('Saldo awal tidak valid.');
    const tglAwal = /^\d{4}-\d{2}-\d{2}$/.test(b.tglAwal) ? b.tglAwal : hariIni();
    const kodeBayar = (master.get().bayar || []).map((p) => p.kode);
    const metode = [...new Set((Array.isArray(b.metode) ? b.metode : []).map((x) => String(x)).filter((x) => kodeBayar.includes(x)))];
    return { nama, jenis, nomor: str(b.nomor, 40).replace(/\s+/g, ''), saldoAwal, tglAwal, metode, aktif: b.aktif !== false };
  }
  /* Satu metode bayar hanya masuk ke satu dompet: lepaskan dari dompet lain. */
  async function lepasMetode(q, id, metode) {
    if (metode.length) await q.query('UPDATE wallets SET metode = ARRAY(SELECT unnest(metode) EXCEPT SELECT unnest($2::text[])) WHERE id <> $1', [id, metode]);
  }
  async function walletAda(id) {
    if (id == null || id === '') return null;
    const n = int(id);
    if (!Number.isInteger(n)) throw bad('Dompet tidak valid.');
    const r = await db.query('SELECT id FROM wallets WHERE id = $1', [n]);
    if (!r.rowCount) throw bad('Dompet tidak ditemukan.');
    return n;
  }

  admin.get('/dompet', ah(async (req, res) => {
    await siapkan();
    const [w, t, set] = await Promise.all([
      db.query('SELECT * FROM wallets ORDER BY urut, id'),
      db.query('SELECT * FROM wallet_tx ORDER BY date DESC, id DESC LIMIT 3000'),
      getSetting('dompet', { setorDari: '', tunaiCash: '' }),
    ]);
    const m = master.get();
    res.json({ wallets: w.rows.map(mapWallet), tx: t.rows.map(mapTx), setting: set,
      bayar: (m.bayar || []).map((p) => ({ kode: p.kode, label: p.label, tipe: p.tipe })),
      rekening: ((m.tunai && m.tunai.rekeningList) || []).map((r) => ({ label: r.label, nomor: r.nomor, text: master.rekText(r) })) });
  }));

  admin.post('/wallets', ah(async (req, res) => {
    const w = walletBody(req.body);
    const r = await db.query(`INSERT INTO wallets (nama, jenis, nomor, saldo_awal, tgl_awal, metode, aktif, urut)
      VALUES ($1,$2,$3,$4,$5,$6,$7,(SELECT COALESCE(MAX(urut),0)+1 FROM wallets)) RETURNING *`, [w.nama, w.jenis, w.nomor, w.saldoAwal, w.tglAwal, w.metode, w.aktif]);
    await lepasMetode(db, r.rows[0].id, w.metode);
    res.status(201).json({ wallet: mapWallet(r.rows[0]) });
  }));

  admin.put('/wallets/:id', ah(async (req, res) => {
    const id = await walletAda(req.params.id);
    const w = walletBody(req.body);
    const cur = (await db.query('SELECT laci FROM wallets WHERE id = $1', [id])).rows[0];
    if (cur.laci && (w.jenis !== 'cash' || !w.aktif)) throw bad('Dompet laci kasir harus tetap jenis cash dan aktif.');
    const r = await db.query('UPDATE wallets SET nama=$2, jenis=$3, nomor=$4, saldo_awal=$5, tgl_awal=$6, metode=$7, aktif=$8 WHERE id=$1 RETURNING *',
      [id, w.nama, w.jenis, w.nomor, w.saldoAwal, w.tglAwal, w.metode, w.aktif]);
    await lepasMetode(db, id, w.metode);
    res.json({ wallet: mapWallet(r.rows[0]) });
  }));

  admin.delete('/wallets/:id', ah(async (req, res) => {
    const id = await walletAda(req.params.id);
    const cur = (await db.query('SELECT laci FROM wallets WHERE id = $1', [id])).rows[0];
    if (cur.laci) throw bad('Dompet laci kasir tidak bisa dihapus.');
    const pakai = await db.query("SELECT (SELECT count(*) FROM wallet_tx WHERE dari = $1 OR ke = $1)::int + (SELECT count(*) FROM stockin WHERE sumber = 'w:' || $1::text)::int + (SELECT count(*) FROM expenses WHERE sumber = 'w:' || $1::text)::int + (SELECT count(*) FROM capital WHERE dompet = $1)::int + (SELECT count(*) FROM assets WHERE dompet = $1)::int AS n", [id]);
    if (pakai.rows[0].n) throw new HttpError(409, 'Dompet ini sudah punya catatan. Nonaktifkan saja supaya riwayatnya tetap ada.');
    await db.query('DELETE FROM wallets WHERE id = $1', [id]);
    res.json({ ok: true });
  }));

  admin.post('/wallet-tx', ah(async (req, res) => {
    const b = req.body || {};
    const jenis = TX.includes(b.jenis) ? b.jenis : null;
    if (!jenis) throw bad('Jenis catatan tidak valid.');
    const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date) ? b.date : null;
    if (!date) throw bad('Tanggal tidak valid.');
    const nominal = int(b.nominal), biaya = b.biaya === '' || b.biaya == null ? 0 : int(b.biaya);
    if (!Number.isInteger(nominal) || nominal === 0 || Math.abs(nominal) > 2e9) throw bad('Isi nominal.');
    if (jenis !== 'koreksi' && nominal < 0) throw bad('Nominal harus lebih dari 0.');
    if (!Number.isInteger(biaya) || biaya < 0) throw bad('Biaya admin tidak valid.');
    const dari = jenis === 'pindah' || jenis === 'keluar' ? await walletAda(b.dari) : null;
    const ke = jenis === 'pindah' || jenis === 'masuk' || jenis === 'koreksi' ? await walletAda(b.ke) : null;
    if ((jenis === 'pindah' || jenis === 'keluar') && !dari) throw bad('Pilih dompet asal.');
    if (jenis !== 'keluar' && !ke) throw bad('Pilih dompet tujuan.');
    if (jenis === 'pindah' && dari === ke) throw bad('Dompet asal dan tujuan harus berbeda.');
    const ket = str(b.ket, 120);
    if ((jenis === 'masuk' || jenis === 'keluar') && !ket) throw bad('Isi keterangan, mis. "modal tambahan" atau "bayar listrik".');
    const r = await db.query('INSERT INTO wallet_tx (date, jenis, dari, ke, nominal, biaya, ket) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',
      [date, jenis, dari, ke, nominal, jenis === 'pindah' || jenis === 'keluar' ? biaya : 0, ket]);
    res.status(201).json({ tx: mapTx(r.rows[0]) });
  }));

  admin.delete('/wallet-tx/:id', ah(async (req, res) => {
    const id = int(req.params.id);
    if (!Number.isInteger(id)) throw bad('Catatan tidak valid.');
    const r = await db.query('DELETE FROM wallet_tx WHERE id = $1', [id]);
    if (!r.rowCount) throw new HttpError(404, 'Catatan tidak ditemukan.');
    res.json({ ok: true });
  }));

  admin.put('/dompet-setting', ah(async (req, res) => {
    const b = req.body || {};
    const setorDari = b.setorDari ? String(await walletAda(b.setorDari)) : '';
    const tunaiCash = b.tunaiCash ? String(await walletAda(b.tunaiCash)) : '';
    await setSetting('dompet', { setorDari, tunaiCash });
    res.json({ ok: true, setting: { setorDari, tunaiCash } });
  }));
};
