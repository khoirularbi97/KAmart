/* Asisten AI KAmart: memanggil penyedia AI lewat API.
 * Atur di .env:  AI_PROVIDER=groq|gemini|grok|claude   AI_API_KEY=...   (opsional) AI_MODEL=...  AI_URL=...  AI_DAILY_LIMIT=30
 * Yang dikirim hanya ringkasan angka toko (tanpa nama pembeli), disusun di aplikasi admin. */

const PROVIDERS = {
  groq: { url: 'https://api.groq.com/openai/v1/chat/completions', model: 'openai/gpt-oss-120b', label: 'Groq' },
  gemini: { url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', model: 'gemini-2.5-flash', label: 'Gemini' },
  grok: { url: 'https://api.x.ai/v1/chat/completions', model: 'grok-4.3', label: 'Grok (xAI)' },
  claude: { url: 'https://api.anthropic.com/v1/messages', model: 'claude-haiku-5-5', label: 'Claude' },
};

function config() {
  const provider = String(process.env.AI_PROVIDER || '').trim().toLowerCase();
  const p = PROVIDERS[provider];
  const key = String(process.env.AI_API_KEY || '').trim();
  const limit = Math.max(1, Math.min(500, parseInt(process.env.AI_DAILY_LIMIT, 10) || 30));
  if (!p || !key) return { enabled: false, provider: provider || '', limit };
  return { enabled: true, provider, label: p.label, url: String(process.env.AI_URL || '').trim() || p.url, model: String(process.env.AI_MODEL || '').trim() || p.model, key, limit };
}

async function ask(system, user) {
  const c = config();
  if (!c.enabled) throw Object.assign(new Error('Asisten AI belum diatur. Isi AI_PROVIDER dan AI_API_KEY di file .env server.'), { status: 400 });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 90000);
  try {
    let res;
    if (c.provider === 'claude') {
      res = await fetch(c.url, {
        method: 'POST', signal: ctrl.signal,
        headers: { 'content-type': 'application/json', 'x-api-key': c.key, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: c.model, max_tokens: 2000, system, messages: [{ role: 'user', content: user }] }),
      });
    } else {
      res = await fetch(c.url, {
        method: 'POST', signal: ctrl.signal,
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + c.key },
        body: JSON.stringify({ model: c.model, temperature: 0.4, max_tokens: 2000, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
      });
    }
    let data = null;
    try { data = await res.json(); } catch (e) { /* bukan JSON */ }
    if (!res.ok) {
      const msg = (data && (data.error && (data.error.message || data.error))) || ('HTTP ' + res.status);
      const err = new Error(res.status === 429 ? 'Kuota ' + c.label + ' sedang habis atau terlalu sering dipakai. Coba lagi beberapa menit lagi.'
        : res.status === 401 || res.status === 403 ? 'API key ' + c.label + ' ditolak. Periksa AI_API_KEY di .env server.'
        : 'Penyedia AI menolak permintaan: ' + String(msg).slice(0, 200));
      err.status = 502; err.expose = true;
      throw err;
    }
    const text = c.provider === 'claude'
      ? ((data && data.content) || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n')
      : (((data && data.choices) || [])[0] || {}).message && data.choices[0].message.content;
    if (!text || !String(text).trim()) throw Object.assign(new Error('Penyedia AI tidak memberi jawaban. Coba lagi.'), { status: 502, expose: true });
    return { text: String(text).trim(), model: c.model, label: c.label };
  } catch (e) {
    if (e.name === 'AbortError') throw Object.assign(new Error('Penyedia AI terlalu lama menjawab. Coba lagi.'), { status: 504, expose: true });
    throw e;
  } finally { clearTimeout(timer); }
}

const SYSTEM = [
  'Kamu adalah konsultan bisnis untuk KAmart, toko kelontong kecil yang dijalankan satu orang (Arbi) di lingkungan pabrik.',
  'Pembeli adalah karyawan pabrik yang bekerja shift. Mereka memesan online lewat aplikasi KAmart lalu mengambil saat jam istirahat, atau membeli langsung di kasir.',
  'Modal toko kecil, jadi utamakan langkah yang murah, praktis, dan bisa langsung dijalankan minggu ini.',
  'Aplikasi KAmart punya fitur: harga coret, flash sale (dengan kuota dan hitung mundur), beli X harga khusus, beli X bonus Y, diskon minimal belanja, voucher, poster promo untuk Status WA, kasbon/bayar nanti, stok opname, tutup kasir, ulasan pembeli. Sarankan fitur ini bila cocok.',
  'Gunakan HANYA angka yang ada di data. Jangan mengarang angka. Jika data kurang untuk menjawab, katakan apa yang perlu dicatat.',
  'Jawab dalam bahasa Indonesia sederhana. Format: satu kalimat kesimpulan, lalu poin-poin bernomor yang konkret (apa, kenapa, berapa), maksimal sekitar 350 kata. Boleh pakai **tebal** dan subjudul singkat dengan ###.',
].join('\n');

module.exports = { config, ask, SYSTEM, PROVIDERS };
