// Uji API dompet: dompet bawaan, tambah/ubah dompet, satu metode bayar hanya di satu dompet,
// catatan manual (pindah, masuk, keluar, koreksi) dan validasinya, aturan hapus dompet.
const fs = require('fs');
const B = process.env.API || 'http://localhost:3999', tok = fs.readFileSync(process.env.TOK || 'tok.txt', 'utf8').trim();
const H = { authorization: 'Bearer ' + tok, 'content-type': 'application/json' };
const call = async (m, u, b) => { const r = await fetch(B + u, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
const out = []; const rec = (id, ok, info) => { out.push(ok); console.log((ok ? 'LULUS ' : 'GAGAL ') + id + ' :: ' + info); };
(async () => {
  let d = (await call('GET', '/api/admin/dompet')).j;
  const laci = d.wallets.find((w) => w.laci), kas = d.wallets.find((w) => w.nama === 'Kas layanan tunai');
  rec('DW-01 dompet bawaan', !!laci && !!kas && d.setting.tunaiCash === kas.id && d.wallets.some((w) => w.metode.includes('QRIS')), d.wallets.map((w) => w.nama).join(', '));
  const bank = await call('POST', '/api/admin/wallets', { nama: 'Bank Uji', jenis: 'bank', nomor: '9988 7766', saldoAwal: 100000, metode: ['QRIS'] });
  d = (await call('GET', '/api/admin/dompet')).j;
  const qrisDi = d.wallets.filter((w) => w.metode.includes('QRIS')).map((w) => w.nama);
  rec('DW-02 tambah dompet, metode bayar pindah ke dompet baru', bank.s === 201 && bank.j.wallet.nomor === '99887766' && qrisDi.length === 1 && qrisDi[0] === 'Bank Uji', `HTTP ${bank.s}, QRIS di: ${qrisDi.join(', ')}`);
  const id = bank.j.wallet.id, tgl = '2026-12-20';
  const v = await Promise.all([
    call('POST', '/api/admin/wallet-tx', { jenis: 'pindah', date: tgl, dari: laci.id, ke: laci.id, nominal: 1000 }),
    call('POST', '/api/admin/wallet-tx', { jenis: 'keluar', date: tgl, dari: id, nominal: 5000 }),
    call('POST', '/api/admin/wallet-tx', { jenis: 'masuk', date: tgl, ke: id, nominal: -5, ket: 'x' }),
    call('POST', '/api/admin/wallet-tx', { jenis: 'hapus', date: tgl, ke: id, nominal: 5 }),
  ]);
  rec('DW-03 validasi catatan', v.every((x) => x.s === 400), v.map((x) => x.s + ' ' + x.j.error).join(' | '));
  const ok = await Promise.all([
    call('POST', '/api/admin/wallet-tx', { jenis: 'pindah', date: tgl, dari: laci.id, ke: id, nominal: 50000, biaya: 2500, ket: 'setor bank' }),
    call('POST', '/api/admin/wallet-tx', { jenis: 'keluar', date: tgl, dari: id, nominal: 20000, ket: 'bayar listrik' }),
    call('POST', '/api/admin/wallet-tx', { jenis: 'koreksi', date: tgl, ke: id, nominal: -700, ket: 'MDR' }),
  ]);
  rec('DW-04 catatan pindah, keluar, koreksi (minus) tersimpan', ok.every((x) => x.s === 201) && ok[0].j.tx.biaya === 2500 && ok[2].j.tx.nominal === -700, ok.map((x) => x.s).join(', '));
  const delBank = await call('DELETE', '/api/admin/wallets/' + id), delLaci = await call('DELETE', '/api/admin/wallets/' + laci.id);
  rec('DW-05 dompet yang punya catatan / laci tidak bisa dihapus', delBank.s === 409 && delLaci.s === 400, `bank ${delBank.s}: ${delBank.j.error} | laci ${delLaci.s}`);
  await call('DELETE', '/api/admin/wallet-tx/' + ok[1].j.tx.id);
  const set = await call('PUT', '/api/admin/dompet-setting', { setorDari: id, tunaiCash: kas.id });
  d = (await call('GET', '/api/admin/dompet')).j;
  rec('DW-06 hapus catatan dan simpan pengaturan', d.tx.length === 2 && set.s === 200 && d.setting.setorDari === id, `${d.tx.length} catatan, setorDari ${d.setting.setorDari}`);
  // Pengeluaran dengan sumber dompet: dompet itu tidak bisa dihapus; sumber tidak valid diabaikan
  const w2 = await call('POST', '/api/admin/wallets', { nama: 'Dompet Peng', jenis: 'ewallet' });
  const e1 = await call('POST', '/api/admin/expenses', { date: tgl, ket: 'Pulsa', jumlah: 10000, sumber: 'w:' + w2.j.wallet.id });
  const e2 = await call('POST', '/api/admin/expenses', { date: tgl, ket: 'Aneh', jumlah: 1000, sumber: 'bukan-sumber' });
  const ex = (await call('GET', '/api/admin/data')).j.expenses;
  const del2 = await call('DELETE', '/api/admin/wallets/' + w2.j.wallet.id);
  rec('DW-07 pengeluaran menyimpan dompet sumbernya', e1.s === 201 && e2.s === 201 && ex.find((x) => x.ket === 'Pulsa').sumber === 'w:' + w2.j.wallet.id && ex.find((x) => x.ket === 'Aneh').sumber === '' && del2.s === 409,
    `Pulsa ${ex.find((x) => x.ket === 'Pulsa').sumber}, Aneh "${ex.find((x) => x.ket === 'Aneh').sumber}", hapus dompet ${del2.s}`);
  const n = out.filter(Boolean).length; console.log(n + '/' + out.length + ' lulus'); if (n !== out.length) process.exitCode = 1;
})();
