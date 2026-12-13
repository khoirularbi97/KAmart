/* Hash sandi admin dengan scrypt (bawaan Node, bergaram, lambat dihitung).
   Format: scrypt$N$r$p$<garam base64>$<hash base64>
   Buat hash:  npm run hash-password   (sandi diketik, tidak masuk riwayat shell) */
const crypto = require('crypto');

const N = 16384, R = 8, P = 1, LEN = 64;
const MAXMEM = 64 * 1024 * 1024;

function hashPassword(plain) {
  const salt = crypto.randomBytes(16);
  const out = crypto.scryptSync(String(plain), salt, LEN, { N, r: R, p: P, maxmem: MAXMEM });
  return ['scrypt', N, R, P, salt.toString('base64'), out.toString('base64')].join('$');
}

function isHash(s) {
  return /^scrypt\$\d+\$\d+\$\d+\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/.test(String(s || ''));
}

function verifyPassword(plain, stored) {
  if (!isHash(stored)) return false;
  const [, n, r, p, salt, hash] = stored.split('$');
  const want = Buffer.from(hash, 'base64');
  const got = crypto.scryptSync(String(plain), Buffer.from(salt, 'base64'), want.length,
    { N: +n, r: +r, p: +p, maxmem: MAXMEM });
  return crypto.timingSafeEqual(got, want);
}

/* Sandi bawaan/umum yang ditolak agar server tidak berjalan dengan sandi contoh. */
const WEAK = new Set(['ganti-password-kuat', 'password', 'password123', '12345678', '123456789',
  'admin123', 'admin1234', 'kamart123', 'qwerty123', 'rahasia123']);
const isWeak = (plain) => WEAK.has(String(plain).toLowerCase());

module.exports = { hashPassword, verifyPassword, isHash, isWeak };

if (require.main === module) {
  const done = (pw) => {
    if (String(pw).length < 8) { console.error('Sandi minimal 8 karakter.'); process.exit(1); }
    if (isWeak(pw)) { console.error('Sandi terlalu umum, pilih yang lain.'); process.exit(1); }
    console.log('\nSalin baris ini ke backend/.env, lalu hapus baris ADMIN_PASSWORD:\n');
    console.log('ADMIN_PASSWORD_HASH=' + hashPassword(pw));
  };
  if (process.argv[2]) done(process.argv[2]);
  else {
    const rl = require('readline').createInterface({ input: process.stdin, output: process.stdout });
    rl.stdoutMuted = true;
    rl._writeToOutput = (s) => { if (!rl.stdoutMuted || /Sandi admin baru/.test(s)) rl.output.write(s); };
    rl.question('Sandi admin baru: ', (pw) => { rl.close(); done(pw); });
  }
}
