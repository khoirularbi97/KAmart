// Standar kode KAmart (disepakati tim): eslint:recommended + aturan tambahan.
const js = require('@eslint/js');
const globals = require('globals');
const rules = {
  ...js.configs.recommended.rules,
  eqeqeq: ['error', 'smart'],
  'no-var': 'error',
  'prefer-const': 'warn',
  'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none' }],
  'no-empty': ['warn', { allowEmptyCatch: true }],
};
module.exports = [
  { files: ['backend/**/*.js'], languageOptions: { ecmaVersion: 2023, sourceType: 'commonjs', globals: { ...globals.node } }, rules },
  { files: ['frontend/app.js', 'frontend/sw.js', 'frontend/config.js'], languageOptions: { ecmaVersion: 2023, sourceType: 'script', globals: { ...globals.browser, ...globals.serviceworker, qrcode: 'readonly', XLSX: 'readonly', jspdf: 'readonly', KAMART_CONFIG: 'readonly' } }, rules },
];
