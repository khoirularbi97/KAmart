/* Nota pembelian (belanja stok): satu struk = satu nota berisi satu atau lebih baris produk.
   Baris tetap disimpan di tabel stockin (stok, modal, dan laporan memakai tabel itu), dan tanggal,
   pemasok, serta sumber uang tiap baris selalu disamakan dengan notanya.
   Ongkir dan diskon dibagi ke baris sesuai nilai belanjanya, lalu masuk ke harga modal per unit. */

/* Bagi (ongkir − diskon) ke tiap baris sesuai nilai baris. Mengembalikan harga modal per unit (bulat, minimal 1). */
function alokasi(items, ongkir, diskon) {
  const tambah = (ongkir || 0) - (diskon || 0);
  const nilai = items.map((x) => x.qty * x.hargaStruk);
  const total = nilai.reduce((a, b) => a + b, 0);
  if (!tambah || !total) return items.map((x) => x.hargaStruk);
  // Bagian tiap baris dalam rupiah; sisa pembulatan diberikan ke baris bernilai terbesar.
  const bagian = nilai.map((v) => Math.floor((tambah * v) / total));
  let sisa = tambah - bagian.reduce((a, b) => a + b, 0);
  const urut = nilai.map((v, i) => i).sort((a, b) => nilai[b] - nilai[a]);
  for (let k = 0; sisa !== 0; k = (k + 1) % urut.length) { const s = Math.sign(sisa); bagian[urut[k]] += s; sisa -= s; }
  return items.map((x, i) => Math.max(1, Math.round((x.qty * x.hargaStruk + bagian[i]) / x.qty)));
}

/* Nomor nota berikutnya untuk tanggal tertentu: NB-YYYYMMDD-01, -02, ... Nomor tidak pernah dipakai ulang,
   juga setelah nota dihapus (penghitung per tanggal di tabel nota_seq). */
async function nextKode(q, date) {
  const d = String(date).slice(0, 10), pre = 'NB-' + d.replace(/-/g, '') + '-';
  const r = await q.query(`INSERT INTO nota_seq (date, n)
      VALUES ($1, (SELECT COALESCE(MAX(NULLIF(regexp_replace(substr(kode, $3), '\\D', '', 'g'), '')::int), 0) + 1 FROM purchases WHERE kode LIKE $2))
      ON CONFLICT (date) DO UPDATE SET n = nota_seq.n + 1 RETURNING n`, [d, pre + '%', pre.length + 1]);
  return pre + String(r.rows[0].n).padStart(2, '0');
}

module.exports = function daftarNota({ admin, db, ah, bad, str, int, HttpError, recalcModal, PRODUCTS_SQL }) {
  /* Validasi isi nota dari form. */
  function notaBody(b) {
    b = b || {};
    const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date) ? b.date : null;
    if (!date) throw bad('Tanggal tidak valid.');
    const ongkir = b.ongkir === '' || b.ongkir == null ? 0 : int(b.ongkir);
    const diskon = b.diskon === '' || b.diskon == null ? 0 : int(b.diskon);
    if (!Number.isInteger(ongkir) || ongkir < 0) throw bad('Ongkir tidak valid.');
    if (!Number.isInteger(diskon) || diskon < 0) throw bad('Diskon tidak valid.');
    const raw = Array.isArray(b.items) ? b.items : [];
    if (!raw.length) throw bad('Tambahkan minimal satu produk.');
    if (raw.length > 100) throw bad('Maksimal 100 baris per nota.');
    const items = raw.map((x, i) => {
      const kode = str(x && x.kode, 40), qty = int(x && x.qty), hargaStruk = int(x && x.harga);
      if (!kode) throw bad('Baris ' + (i + 1) + ': pilih produk.');
      if (!Number.isInteger(qty) || qty < 1) throw bad('Baris ' + (i + 1) + ': jumlah harus 1 atau lebih.');
      if (!Number.isInteger(hargaStruk) || hargaStruk < 1) throw bad('Baris ' + (i + 1) + ': isi harga beli per unit.');
      return { kode, qty, hargaStruk };
    });
    const sub = items.reduce((a, x) => a + x.qty * x.hargaStruk, 0);
    if (diskon > sub + ongkir) throw bad('Diskon lebih besar dari total belanja.');
    return { date, supplier: str(b.supplier, 60), ref: str(b.ref, 60), catatan: str(b.catatan, 200), ongkir, diskon, gudang: b.gudang === 'rumah' ? 'rumah' : 'toko',
      sumber: b.sumber === 'laci' || /^w:\d{1,9}$/.test(String(b.sumber || '')) ? String(b.sumber) : '', items };
  }

  async function kunciProduk(client, kodes) {
    const r = await client.query('SELECT kode, name FROM products WHERE kode = ANY($1) ORDER BY kode FOR UPDATE', [kodes]);
    return Object.fromEntries(r.rows.map((x) => [x.kode, x.name]));
  }
  async function stokSaatIni(client, kodes) {
    const r = await client.query(PRODUCTS_SQL + ' WHERE p.kode = ANY($1)', [kodes]);
    return Object.fromEntries(r.rows.map((x) => [x.kode, { name: x.name, toko: Number(x.stock), rumah: Number(x.stok_rumah) }]));
  }
  /* Stok tidak boleh minus: per produk dan per gudang, stok sekarang − qty lama di nota + qty baru ≥ 0 (hanya jika berkurang).
     Baris lama/baru membawa gudangnya masing-masing (nota bisa dipindah gudang saat diubah). */
  async function cekMinus(client, lama, baru, kataKerja) {
    const qtyOf = (rows) => rows.reduce((m, x) => { const k = x.kode + '|' + (x.gudang === 'rumah' ? 'rumah' : 'toko'); m[k] = (m[k] || 0) + x.qty; return m; }, {});
    const ql = qtyOf(lama), qb = qtyOf(baru);
    const keys = [...new Set([...Object.keys(ql), ...Object.keys(qb)])];
    const st = await stokSaatIni(client, [...new Set(keys.map((k) => k.split('|')[0]))]);
    for (const key of keys) {
      const [k, g] = key.split('|');
      const delta = (qb[key] || 0) - (ql[key] || 0);
      if (delta >= 0 || !st[k]) continue;
      const sisa = st[k][g] + delta;
      if (sisa < 0) throw bad(kataKerja + ': ' + st[k].name + (g === 'rumah' ? ' di gudang Rumah sudah dipakai/dipindah' : ' sudah terjual') + ', stok akan minus ' + (-sisa) + '.');
    }
  }
  /* Tulis ulang semua baris nota dari daftar items (harga modal sesudah ongkir/diskon). */
  async function tulisBaris(client, pid, n) {
    const harga = alokasi(n.items, n.ongkir, n.diskon);
    for (let i = 0; i < n.items.length; i++) {
      const x = n.items[i];
      await client.query('INSERT INTO stockin (date, kode, qty, harga, tempat, sumber, purchase_id, harga_struk, gudang) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [n.date, x.kode, x.qty, harga[i], n.supplier, n.sumber, pid, x.hargaStruk, n.gudang]);
    }
  }
  async function dalamTransaksi(fn) {
    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      const out = await fn(client);
      await client.query('COMMIT');
      return out;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  }
  async function buatNota(n) {
    return dalamTransaksi(async (client) => {
      const kodes = [...new Set(n.items.map((x) => x.kode))];
      const ada = await kunciProduk(client, kodes);
      const hilang = kodes.find((k) => !ada[k]);
      if (hilang) throw bad('Produk ' + hilang + ' tidak ditemukan.');
      const kode = await nextKode(client, n.date);
      const r = await client.query('INSERT INTO purchases (kode, date, supplier, ref, ongkir, diskon, sumber, catatan, gudang) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id',
        [kode, n.date, n.supplier, n.ref, n.ongkir, n.diskon, n.sumber, n.catatan, n.gudang]);
      await tulisBaris(client, r.rows[0].id, n);
      await recalcModal(client, kodes);
      return { id: String(r.rows[0].id), kode };
    });
  }
  /* Hitung ulang harga modal baris setelah satu baris diubah/dihapus lewat endpoint stok masuk lama. */
  async function susunUlang(client, pid) {
    const h = await client.query('SELECT * FROM purchases WHERE id = $1', [pid]);
    if (!h.rowCount) return [];
    const rows = (await client.query('SELECT * FROM stockin WHERE purchase_id = $1 ORDER BY id', [pid])).rows;
    if (!rows.length) { await client.query('DELETE FROM purchases WHERE id = $1', [pid]); return []; }
    const n = h.rows[0];
    const items = rows.map((x) => ({ qty: x.qty, hargaStruk: x.harga_struk || x.harga }));
    const harga = alokasi(items, n.ongkir, n.diskon);
    for (let i = 0; i < rows.length; i++) {
      await client.query('UPDATE stockin SET harga = $2, harga_struk = $3, date = $4, tempat = $5, sumber = $6, gudang = $7 WHERE id = $1',
        [rows[i].id, harga[i], items[i].hargaStruk, n.date, n.supplier, n.sumber, n.gudang || 'toko']);
    }
    return rows.map((x) => x.kode);
  }

  admin.post('/purchases', ah(async (req, res) => {
    const out = await buatNota(notaBody(req.body));
    res.status(201).json({ ok: true, ...out });
  }));

  admin.put('/purchases/:id', ah(async (req, res) => {
    const id = int(req.params.id);
    if (!Number.isInteger(id)) throw bad('Nota tidak valid.');
    const n = notaBody(req.body);
    await dalamTransaksi(async (client) => {
      const h = await client.query('SELECT * FROM purchases WHERE id = $1 FOR UPDATE', [id]);
      if (!h.rowCount) throw new HttpError(404, 'Nota tidak ditemukan.');
      const lama = (await client.query('SELECT kode, qty, gudang FROM stockin WHERE purchase_id = $1', [id])).rows;
      const kodes = [...new Set([...lama.map((x) => x.kode), ...n.items.map((x) => x.kode)])];
      const ada = await kunciProduk(client, kodes);
      const hilang = n.items.find((x) => !ada[x.kode]);
      if (hilang) throw bad('Produk ' + hilang.kode + ' tidak ditemukan.');
      await cekMinus(client, lama, n.items.map((x) => ({ ...x, gudang: n.gudang })), 'Tidak bisa disimpan');
      await client.query('DELETE FROM stockin WHERE purchase_id = $1', [id]);
      await client.query('UPDATE purchases SET date = $2, supplier = $3, ref = $4, ongkir = $5, diskon = $6, sumber = $7, catatan = $8, gudang = $9, updated_at = now() WHERE id = $1',
        [id, n.date, n.supplier, n.ref, n.ongkir, n.diskon, n.sumber, n.catatan, n.gudang]);
      await tulisBaris(client, id, n);
      await recalcModal(client, kodes);
    });
    res.json({ ok: true });
  }));

  admin.delete('/purchases/:id', ah(async (req, res) => {
    const id = int(req.params.id);
    if (!Number.isInteger(id)) throw bad('Nota tidak valid.');
    await dalamTransaksi(async (client) => {
      const h = await client.query('SELECT * FROM purchases WHERE id = $1 FOR UPDATE', [id]);
      if (!h.rowCount) throw new HttpError(404, 'Nota tidak ditemukan.');
      const lama = (await client.query('SELECT kode, qty, gudang FROM stockin WHERE purchase_id = $1', [id])).rows;
      const kodes = [...new Set(lama.map((x) => x.kode))];
      await kunciProduk(client, kodes);
      await cekMinus(client, lama, [], 'Tidak bisa dihapus');
      await client.query('DELETE FROM stockin WHERE purchase_id = $1', [id]);
      await client.query('DELETE FROM purchases WHERE id = $1', [id]);
      if (kodes.length) await recalcModal(client, kodes);
    });
    res.json({ ok: true });
  }));

  return { notaBody, buatNota, susunUlang, alokasi };
};
module.exports.alokasi = alokasi;
