# Catatan rilis KAmart v1.0.0

Tanggal: 29 Desember 2026 · Kelompok 6, kelas I233C, Proyek Sistem Informasi (TIF708)

Versi 1.0.0 adalah versi final proyek. Fitur dibekukan (feature freeze) sejak PR #18; perubahan sesudah tag ini hanya perbaikan bug.

## Isi rilis

- **Pembeli:** katalog dan pencarian, keranjang, pesan dengan waktu ambil dan cara bayar (QRIS, tunai, bayar pas gajian), lacak status, ulasan, tarik/setor tunai, PWA dan notifikasi.
- **Admin:** dashboard, pesanan (Baru → Disiapkan → Siap diambil → Selesai), kasir, produk dan arsip, stok masuk per nota pembelian, dua gudang (Rumah dan Sanly) dengan transfer dan opname, belum bayar/kasbon, layanan tunai, promo dan voucher, rekap bulanan dengan Modal & BEP (modal, prive, aset, penyusutan), dompet, tutup kasir, asisten AI, rutinitas.
- **Keamanan:** sandi admin hash scrypt, batas laju endpoint publik, header keamanan (CSP, HSTS, anti-clickjacking), query berparameter, escape HTML.
- **Instans demo** untuk dosen dengan data fiktif: [AKUN-UJI.md](AKUN-UJI.md).

## Hasil regresi menyeluruh (29 Desember 2026, kode main sebelum tag)

| Rangkaian uji | Jumlah | Hasil |
| --- | --- | --- |
| Uji API (CI): tambahan, nota, dompet, gudang, modal | 39 | 39 lulus |
| Uji akses: 36 rute admin × 2 (tanpa token, token palsu) | 72 permintaan | 72 ditolak 401 |
| Uji batas laju pesanan dan tunai | 3 skenario | sesuai harapan |
| Uji UI end-to-end (run.js) | 32 | 32 lulus |
| Uji UI fitur: nota 9, dompet 10, pengeluaran-dompet 7, modal laci 3, gudang 11, baris ganda 5, Modal & BEP 7, arsip 5 | 57 | 57 lulus |
| Uji XSS tersimpan (14 halaman) | 1 | 0 skrip tereksekusi |
| Cakupan baris backend (c8, uji API) | target ≥ 70% | 75,98% |
| Linter (ESLint) dan npm audit | — | 0 temuan, 0 kerentanan |

## Belum termasuk

- UAT dengan calon pengguna dan skor SUS belum dilaksanakan ([UAT.md](UAT.md), [SUS.md](SUS.md)).
- Backup harian dan pemantau uptime produksi masih rencana (lihat laporan Pertemuan 13).
