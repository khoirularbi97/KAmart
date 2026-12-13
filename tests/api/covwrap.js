// Jalankan server di bawah c8; keluar rapi saat SIGINT/SIGTERM supaya data cakupan tertulis.
process.on('SIGINT', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));
require('../../backend/src/server.js');
