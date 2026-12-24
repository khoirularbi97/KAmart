/* Modal & aset untuk hitungan BEP (balik modal).
   - capital: setoran modal (investasi masuk) dan prive (uang diambil pemilik). Tidak dihitung sebagai untung/rugi.
   - assets : barang yang dipakai usaha bertahun-tahun (HP, etalase, kulkas). Harganya disusutkan garis lurus per bulan
              selama umur pakai; penyusutan menjadi biaya di untung bersih Rekap. Bisa ditandai dilepas (dijual/rusak).
   Keduanya bisa memakai dompet (wallets) sebagai sumber/tujuan uang. */
const mapCap = (r) => ({ id: String(r.id), date: r.date, jenis: r.jenis, ket: r.ket, nominal: r.nominal, dompet: r.dompet != null ? String(r.dompet) : '', createdAt: r.created_at });
const mapAset = (r) => ({ id: String(r.id), nama: r.nama, date: r.date, harga: r.harga, umurBulan: r.umur_bulan, nilaiSisa: r.nilai_sisa,
  dompet: r.dompet != null ? String(r.dompet) : '', ket: r.ket, dilepas: r.dilepas, tglLepas: r.tgl_lepas, nilaiLepas: r.nilai_lepas, createdAt: r.created_at });

module.exports = function daftarModal({ admin, db, ah, bad, str, int, HttpError }) {
  const tgl = (v, nama) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v || ''))) throw bad(nama + ' tidak valid.'); return v; };
  const rupiah = (v, nama, min) => { const n = int(v); if (!Number.isInteger(n) || n < min || n > 2e9) throw bad('Isi ' + nama + '.'); return n; };
  async function dompet(v) {
    if (v == null || v === '') return null;
    const id = int(v);
    if (!Number.isInteger(id)) throw bad('Dompet tidak valid.');
    const r = await db.query('SELECT id FROM wallets WHERE id = $1', [id]);
    if (!r.rowCount) throw bad('Dompet tidak ditemukan.');
    return id;
  }
  async function capBody(b) {
    b = b || {};
    const jenis = b.jenis === 'prive' ? 'prive' : 'setor';
    const ket = str(b.ket, 100);
    if (!ket) throw bad(jenis === 'setor' ? 'Isi dari siapa / keterangan modal.' : 'Isi keterangan, mis. "ambil untuk pribadi".');
    return { date: tgl(b.date, 'Tanggal'), jenis, ket, nominal: rupiah(b.nominal, 'nominal', 1), dompet: await dompet(b.dompet) };
  }
  async function asetBody(b) {
    b = b || {};
    const nama = str(b.nama, 60);
    if (!nama) throw bad('Isi nama aset.');
    const harga = rupiah(b.harga, 'harga beli', 1);
    const umur = int(b.umurBulan);
    if (!Number.isInteger(umur) || umur < 1 || umur > 600) throw bad('Umur pakai 1–600 bulan.');
    const sisa = b.nilaiSisa === '' || b.nilaiSisa == null ? 0 : rupiah(b.nilaiSisa, 'nilai sisa', 0);
    if (sisa > harga) throw bad('Nilai sisa tidak boleh lebih besar dari harga beli.');
    const date = tgl(b.date, 'Tanggal beli');
    const dilepas = b.dilepas === true;
    let tglLepas = null, nilaiLepas = 0;
    if (dilepas) {
      tglLepas = tgl(b.tglLepas, 'Tanggal dilepas');
      if (tglLepas < date) throw bad('Tanggal dilepas tidak boleh sebelum tanggal beli.');
      nilaiLepas = b.nilaiLepas === '' || b.nilaiLepas == null ? 0 : rupiah(b.nilaiLepas, 'nilai jual', 0);
    }
    return { nama, date, harga, umur, sisa, dompet: await dompet(b.dompet), ket: str(b.ket, 120), dilepas, tglLepas, nilaiLepas };
  }

  admin.post('/capital', ah(async (req, res) => {
    const c = await capBody(req.body);
    const r = await db.query('INSERT INTO capital (date, jenis, ket, nominal, dompet) VALUES ($1,$2,$3,$4,$5) RETURNING *', [c.date, c.jenis, c.ket, c.nominal, c.dompet]);
    res.status(201).json({ item: mapCap(r.rows[0]) });
  }));
  admin.put('/capital/:id', ah(async (req, res) => {
    const c = await capBody(req.body);
    const r = await db.query('UPDATE capital SET date=$2, jenis=$3, ket=$4, nominal=$5, dompet=$6 WHERE id=$1 RETURNING *', [int(req.params.id), c.date, c.jenis, c.ket, c.nominal, c.dompet]);
    if (!r.rowCount) throw new HttpError(404, 'Catatan modal tidak ditemukan.');
    res.json({ item: mapCap(r.rows[0]) });
  }));
  admin.delete('/capital/:id', ah(async (req, res) => {
    const r = await db.query('DELETE FROM capital WHERE id = $1', [int(req.params.id)]);
    if (!r.rowCount) throw new HttpError(404, 'Catatan modal tidak ditemukan.');
    res.json({ ok: true });
  }));

  admin.post('/assets', ah(async (req, res) => {
    const a = await asetBody(req.body);
    const r = await db.query(`INSERT INTO assets (nama, date, harga, umur_bulan, nilai_sisa, dompet, ket, dilepas, tgl_lepas, nilai_lepas)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`, [a.nama, a.date, a.harga, a.umur, a.sisa, a.dompet, a.ket, a.dilepas, a.tglLepas, a.nilaiLepas]);
    res.status(201).json({ item: mapAset(r.rows[0]) });
  }));
  admin.put('/assets/:id', ah(async (req, res) => {
    const a = await asetBody(req.body);
    const r = await db.query(`UPDATE assets SET nama=$2, date=$3, harga=$4, umur_bulan=$5, nilai_sisa=$6, dompet=$7, ket=$8, dilepas=$9, tgl_lepas=$10, nilai_lepas=$11
      WHERE id=$1 RETURNING *`, [int(req.params.id), a.nama, a.date, a.harga, a.umur, a.sisa, a.dompet, a.ket, a.dilepas, a.tglLepas, a.nilaiLepas]);
    if (!r.rowCount) throw new HttpError(404, 'Aset tidak ditemukan.');
    res.json({ item: mapAset(r.rows[0]) });
  }));
  admin.delete('/assets/:id', ah(async (req, res) => {
    const r = await db.query('DELETE FROM assets WHERE id = $1', [int(req.params.id)]);
    if (!r.rowCount) throw new HttpError(404, 'Aset tidak ditemukan.');
    res.json({ ok: true });
  }));

  return {
    async data() {
      const [c, a] = await Promise.all([db.query('SELECT * FROM capital ORDER BY date DESC, id DESC'), db.query('SELECT * FROM assets ORDER BY date DESC, id DESC')]);
      return { capital: c.rows.map(mapCap), assets: a.rows.map(mapAset) };
    },
  };
};
