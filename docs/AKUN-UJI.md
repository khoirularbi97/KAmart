# Akun uji coba untuk dosen (instans demo)

Dosen dan penguji memakai **instans demo** yang berisi data fiktif. Database toko asli dan sandi admin pemilik tidak dibagikan.

| | Toko asli | Demo untuk dosen |
| --- | --- | --- |
| Alamat aplikasi | https://kamart.securebot.cloud | https://demo-kamart.securebot.cloud |
| Alamat API | https://api-kamart.scurebot.site | https://api-demo-kamart.scurebot.site |
| Database | `kamart` (data toko) | `kamart_demo` (data fiktif) |
| Proses pm2 | `kamart-api` (port 3005) | `kamart-demo` (port 3006) |

Frontend yang sama melayani keduanya: `frontend/config.js` memakai API demo bila nama domain diawali `demo`.

## Akun yang diberikan ke dosen

| Peran | Cara masuk | Username | Sandi |
| --- | --- | --- | --- |
| Pembeli | Buka alamat demo, langsung belanja (tanpa akun) | — | — |
| Admin | Alamat demo → tombol **Masuk admin** | `dosen` | Dosen123 |

Sandi admin demo dibuat khusus untuk demo, jangan sama dengan sandi toko asli. Tulis sandinya di lembar pengumpulan, bukan di repositori.

## Menyiapkan instans demo di VPS (sekali saja)

1. **Database kosong.** Di Neon buat database baru `kamart_demo` pada proyek yang sama (atau branch terpisah). Salin connection string-nya.
2. **Folder dan .env demo.**
   ```bash
   cd ~/apps && cp -r kamart kamart-demo && cd kamart-demo/backend
   npm ci --omit=dev
   npm run hash-password -- '<sandi-demo>'   # salin ADMIN_PASSWORD_HASH yang keluar
   ```
   Buat `~/apps/kamart-demo/backend/.env`:
   ```
   PORT=3006
   DATABASE_URL=<connection string kamart_demo>
   JWT_SECRET=<acak 32+ karakter, beda dari toko asli>
   ADMIN_USERNAME=dosen
   ADMIN_PASSWORD_HASH=<hasil hash-password>
   AUTO_SEED=false
   CORS_ORIGIN=https://demo-kamart.securebot.cloud
   ```
   Jangan isi kunci Midtrans, AI, atau VAPID di demo.
3. **Jalankan** (dari `~/apps/kamart-demo/backend`; `--env-file` wajib supaya `.env` terbaca):
   ```bash
   pm2 start src/server.js --name kamart-demo --node-args="--env-file=.env" --time && pm2 save
   curl -s http://127.0.0.1:3006/api/health   # harus membalas JSON
   ```
   Jangan pakai `ecosystem.config.js` hasil salinan: isinya `kamart-api` port 3005 dan bisa menimpa API toko asli.
4. **Subdomain API.** Tambah record DNS `A` `api-demo-kamart` → IP VPS. Port 80/443 VPS dipegang container `nginx_proxy` (nginx-proxy + acme-companion), bukan nginx host, jadi buat jembatan socat seperti `kamart-bridge`; sertifikat HTTPS dibuat otomatis:
   ```bash
   docker run -d --name kamart-demo-bridge --restart unless-stopped \
     --network smart-parking_app-network \
     --add-host host.docker.internal:host-gateway \
     --expose 3006 \
     -e VIRTUAL_HOST=api-demo-kamart.scurebot.site \
     -e VIRTUAL_PORT=3006 \
     -e LETSENCRYPT_HOST=api-demo-kamart.scurebot.site \
     alpine/socat tcp-listen:3006,fork,reuseaddr tcp-connect:host.docker.internal:3006
   curl -s https://api-demo-kamart.scurebot.site/api/health   # tunggu ±1 menit
   ```
5. **Subdomain frontend.** Di Vercel (proyek KAmart yang sama) tambahkan domain `demo-kamart.securebot.cloud`.
6. **Isi data fiktif.**
   ```bash
   cd ~/apps/kamart-demo
   DEMO_API=https://api-demo-kamart.scurebot.site DEMO_USER=dosen DEMO_PASS='<sandi-demo>' node backend/scripts/isi-demo.js
   ```
   Skrip menolak berjalan bila alamatnya bukan instans demo atau database sudah berisi pesanan.
7. **Cek.** Buka https://demo-kamart.securebot.cloud, pesan satu barang sebagai pembeli, lalu masuk admin dengan akun `dosen` dan pastikan pesanan muncul.

## Isi data demo

12 produk fiktif di 4 kategori, 2 nota pembelian (gudang Sanly dan Rumah), 9 pesanan (5 kasir, 4 online dari pembeli fiktif: 2 selesai, 2 masih di antrean), 1 pengeluaran, 1 setoran modal, 1 aset (HP kasir) dengan penyusutan, dan 2 rekening contoh dengan nomor karangan.

Untuk mengulang dari awal: kosongkan database `kamart_demo`, `pm2 restart kamart-demo`, lalu jalankan langkah 6 lagi.
