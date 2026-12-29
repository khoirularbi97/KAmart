# Rencana dan formulir UAT KAmart v1.0.0

**Status: belum dilaksanakan.** Kolom hasil di bawah sengaja kosong dan diisi saat sesi UAT berlangsung. Jangan diisi dengan angka perkiraan.

## Peserta

Minimal 3 calon pengguna nyata, bukan anggota kelompok.

| Kode | Peran | Contoh peserta | Perangkat |
| --- | --- | --- | --- |
| P1 | Pembeli | Karyawan pabrik yang biasa jajan saat istirahat | HP sendiri |
| P2 | Pembeli | Karyawan bagian lain / shift lain | HP sendiri |
| P3 | Pembeli | Karyawan yang jarang memakai aplikasi belanja | HP sendiri |
| P4 (disarankan) | Admin | Partner pemilik toko | Laptop atau HP |

Pakai instans demo ([AKUN-UJI.md](AKUN-UJI.md)) supaya pesanan uji tidak masuk ke toko asli. Peserta memakai nama samaran.

## Cara menjalankan

1. Jelaskan tujuan dalam satu kalimat; jangan tunjukkan caranya.
2. Bacakan skenario satu per satu. Peserta mengerjakan sendiri; pengamat hanya mencatat.
3. Catat **berhasil/gagal**, **waktu** (stopwatch), dan **kendala** dengan kata-kata peserta.
4. Setelah semua skenario, peserta mengisi kuesioner SUS ([SUS.md](SUS.md)).
5. Peserta menandatangani lembar persetujuan hasil.

## Skenario

| ID | Kebutuhan | Peran | Tugas untuk peserta | Kriteria berhasil | Target waktu |
| --- | --- | --- | --- | --- | --- |
| UAT-01 | F-02 | Pembeli | Cari "Good Day", masukkan 2 sachet ke keranjang | 2 Good Day di keranjang | ≤ 1 menit |
| UAT-02 | F-03 | Pembeli | Pesan isi keranjang untuk diambil Istirahat 12.00, bayar Tunai | Muncul kode pesanan | ≤ 2 menit |
| UAT-03 | F-04 | Pembeli | Cek status pesanan yang baru dibuat | Menyebut tahap pesanan dengan benar | ≤ 30 detik |
| UAT-04 | F-05 | Admin | Proses pesanan baru sampai Selesai dan lunas | Pesanan di kolom Selesai, status lunas | ≤ 2 menit |
| UAT-05 | F-06 | Admin | Catat penjualan langsung 1 Teh Pucuk lewat Kasir, uang Rp5.000 | Kembalian Rp1.000, transaksi tersimpan | ≤ 1 menit |
| UAT-06 | F-07 | Admin | Catat nota pembelian 2 produk ke gudang Rumah, lalu transfer 5 pcs ke Sanly | Stok Sanly bertambah 5 | ≤ 4 menit |
| UAT-07 | F-09 | Admin | Sebutkan untung bersih bulan ini dan persen balik modal | Menyebut angka yang tampil di Rekap | ≤ 1 menit |

## Lembar hasil (diisi saat sesi)

| ID | P1 | P2 | P3 | P4 | Kendala yang diucapkan peserta |
| --- | --- | --- | --- | --- | --- |
| UAT-01 | | | | | |
| UAT-02 | | | | | |
| UAT-03 | | | | | |
| UAT-04 | | | | | |
| UAT-05 | | | | | |
| UAT-06 | | | | | |
| UAT-07 | | | | | |

Isi tiap sel dengan **B/G + waktu**, mis. `B 0:48`.

## Rekap dan keputusan

- Tingkat keberhasilan tugas = jumlah B ÷ jumlah percobaan × 100%. Target ≥ 90%.
- Rata-rata SUS (dari SUS.md). Target ≥ 68.
- Temuan dicatat sebagai GitHub Issue dengan label `uat`, lalu diprioritaskan.
- Keputusan: **Diterima** (target tercapai, tanpa temuan kritis) / **Diterima bersyarat** / **Ditolak**.

| Peserta | Tanda tangan | Tanggal |
| --- | --- | --- |
| P1 | | |
| P2 | | |
| P3 | | |
| P4 | | |
