# Panduan pengguna singkat KAmart v1.0.0

KAmart adalah toko kelontong online untuk karyawan pabrik: pembeli memesan dari HP lalu mengambil barang saat istirahat, dan pemilik toko mengelola pesanan, kasir, stok, dan keuangan dari satu aplikasi. Aplikasi berjalan di browser HP dan laptop, dan bisa dipasang sebagai aplikasi (PWA).

Untuk uji coba, pakai alamat dan akun di [AKUN-UJI.md](AKUN-UJI.md).

## Pembeli (tanpa akun)

1. **Buka toko.** Buka alamat KAmart di HP. Cari produk atau pilih kategori.
2. **Isi keranjang.** Tekan **+** pada produk, lalu buka **Keranjang** di menu bawah.
3. **Pesan.** Isi nama dan bagian/line, pilih waktu ambil (mis. Istirahat 12.00) dan cara bayar (QRIS, Tunai, atau Bayar pas gajian), lalu tekan **Pesan**.
4. **Pantau status.** Menu **Pesanan** menampilkan tahap pesanan: Baru → Disiapkan → Siap diambil → Selesai. Status hanya bisa dilihat dari HP yang memesan.
5. **Ambil dan bayar.** Ambil barang di titik ambil sesuai waktu yang dipilih. Setelah selesai, pembeli bisa memberi ulasan.
6. **Tarik/setor tunai (opsional).** Kartu **Tarik & setor tunai** di halaman toko untuk mengajukan tarik tunai tanpa ke ATM.

## Admin (pemilik toko)

Masuk lewat tombol **Masuk admin**.

| Menu / fitur | Untuk apa | Langkah utama |
| --- | --- | --- |
| Dashboard | Ringkasan hari ini dan 30 hari | Lihat penjualan, pesanan menunggu, produk perlu restock |
| Pesanan | Memproses pesanan online | Tekan **Lanjut** untuk memindahkan tahap; **Tandai lunas** saat dibayar; **Batal** dengan alasan |
| Kasir | Transaksi langsung di tempat | Pilih produk, isi uang diterima, simpan; struk bisa dibagikan |
| Produk | Harga, margin, stok, foto | Tambah/ubah produk; arsipkan produk yang tidak dijual |
| Stok Masuk | Belanja stok dan opname | Buat **nota pembelian** (banyak produk, ongkir, diskon, pilih gudang); **transfer** stok Rumah → Sanly; opname per gudang |
| Belum Bayar | Kasbon dan bayar pas gajian | Tandai lunas per pelanggan |
| Layanan Tunai | Tarik/setor tunai | Proses antrean pengajuan; kas terpisah dari laci |
| Rekap | Laporan bulanan | Penjualan, untung kotor/bersih, nilai sisa stok, **Modal & BEP** (setoran modal, aset, penyusutan) |
| Dompet | Posisi uang | Saldo laci, merchant QRIS, rekening, e-wallet; koreksi saldo |
| Tutup kasir | Hitung uang di laci tiap hari | Modal awal otomatis dari hitungan kemarin; isi uang fisik; selisih dihitung otomatis |

## Alur demo yang disarankan (±3 menit)

1. Pembeli (HP): pesan 2 produk, pilih Istirahat 12.00, bayar Tunai.
2. Admin (laptop): pesanan baru muncul di **Pesanan** → **Lanjut** sampai *Siap diambil*.
3. Pembeli: status berubah menjadi *Siap diambil*.
4. Admin: **Tandai lunas** dan **Lanjut** ke *Selesai*; stok produk berkurang.
5. Admin: buka **Rekap** dan **Dompet**, perlihatkan penjualan dan uang di laci bertambah.

## Bantuan

Kendala teknis: hubungi pengembang lewat repositori https://github.com/khoirularbi97/KAmart (Issues).
