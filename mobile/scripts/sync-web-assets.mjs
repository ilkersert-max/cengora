#!/usr/bin/env node
/* Web varlıklarını repo kökünden www/ altına kopyalar ve sözlük manifesti üretir.
   Mini kapı: kodlu sözlük çözülüp temel regresyonlar doğrulanır; hata varsa
   süreç 1 ile çıkar ve paketleme durur. Bağımlılık: yalnızca Node stdlib. */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const mobileDir = path.resolve(here, '..');
const repoRoot = path.resolve(mobileDir, '..');
const wwwDir = path.join(mobileDir, 'www');

const RUNTIME_FILES = [
  'index.html',
  'scoring.js',
  'cengora-dictionary.js',
  'cengora-answers.js',
  'cengora-images.js',
  'cengora-data-decoder.js',
  'firebase-config.js',
  'firebase-service.js',
  'leaderboard-service.js',
  'match-service.js',
  'cengora-hero.jpg',
  'cengora-bg.jpg',
  'cengora-banner.jpg'
];

function decodeEncoded(file) {
  const code = fs.readFileSync(file, 'utf8');
  const start = code.indexOf('{');
  const end = code.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error(`Kodlu yük bulunamadı: ${file}`);
  const payload = JSON.parse(code.slice(start, end + 1));
  const data = Buffer.from(payload.data, 'base64');
  const key = Buffer.from(payload.key, 'utf8');
  const out = Buffer.allocUnsafe(data.length);
  for (let i = 0; i < data.length; i++) out[i] = data[i] ^ key[i % key.length];
  return JSON.parse(out.toString('utf8'));
}

const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const trU = (s) => String(s ?? '').toLocaleUpperCase('tr-TR').trim();

// --- Mini kapı: temel regresyon kontrolleri ---
const dictFile = path.join(repoRoot, 'cengora-dictionary.js');
const answersFile = path.join(repoRoot, 'cengora-answers.js');
const records = decodeEncoded(dictFile);
const answers = decodeEncoded(answersFile);
if (!Array.isArray(records)) throw new Error('Sözlük kayıt listesi değil.');

const problems = [];
const ROMAN_ONLY = /^[IVXLCDM]+(?:[-\s]+[IVXLCDM]+)+$/;
for (const r of records) {
  const a = trU(r.answer);
  const c = trU(r.clue);
  if (a.length > 8) problems.push(`E1 uzunluk: ${a} (${a.length})`);
  if (ROMAN_ONLY.test(c)) problems.push(`E4 garip ipucu: ${a} | ${c}`);
  if (a === 'TI' || a === 'Tİ') problems.push(`Yasaklı/ikiz: ${a} | ${c}`);
  if (a === 'RUN' && c === 'III-XIII') problems.push('Regresyon: RUN|III-XIII geri geldi');
}
if (problems.length) {
  console.error('SÖZLÜK KAPISI HATA:\n' + problems.slice(0, 20).join('\n'));
  process.exit(1);
}

// --- Kopyala + bütünlük doğrula ---
fs.mkdirSync(wwwDir, { recursive: true });
for (const name of RUNTIME_FILES) {
  const src = path.join(repoRoot, name);
  if (!fs.existsSync(src)) { console.error(`Eksik runtime dosyası: ${name}`); process.exit(1); }
  const dst = path.join(wwwDir, name);
  fs.copyFileSync(src, dst);
  if (sha256(src) !== sha256(dst)) { console.error(`Kopya bütünlüğü bozuk: ${name}`); process.exit(1); }
}

const pkg = JSON.parse(fs.readFileSync(path.join(mobileDir, 'package.json'), 'utf8'));
const manifest = {
  appVersion: pkg.version,
  dictionaryRecords: records.length,
  allowedAnswers: Array.isArray(answers.allowedAnswers) ? answers.allowedAnswers.length : null,
  dictionarySha256: sha256(dictFile),
  exportedAt: new Date().toISOString()
};
fs.writeFileSync(path.join(wwwDir, 'dict-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log(`www senkron OK (${RUNTIME_FILES.length} dosya) | Sözlük: ${manifest.dictionaryRecords} kayıt | allowedAnswers: ${manifest.allowedAnswers}`);
