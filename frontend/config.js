// Alamat API KAmart.
// Biarkan kosong ('') jika memakai rewrite /api di vercel.json (disarankan).
// Isi dengan URL Render (mis. 'https://kamart-api.onrender.com') jika frontend memanggil API langsung.
// Domain yang diawali "demo" (mis. demo-kamart.securebot.cloud) memakai API demo berisi data fiktif
// untuk dosen dan penguji, terpisah dari database toko asli. Lihat docs/AKUN-UJI.md.
window.KAMART_API_BASE = /^demo[.-]/.test(location.hostname) ? 'https://api-demo-kamart.scurebot.site' : '';
