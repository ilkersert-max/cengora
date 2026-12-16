/* Çengora — M2 teşhis aracı: `events` koleksiyonunun durumunu raporlar.
 *
 * Kullanım: node tools/inspect-events.mjs
 * Kimlik: GOOGLE_SERVICE_ACCOUNT_JSON ortam değişlamı (repo secret).
 * Sadece OKUMA yapar; hiçbir belge yazmaz/silmez.
 *
 * Neden var: 15.12.2026'da iki agregatör koşusu aynı gün (2026-12-14) için
 * farklı sayılar üretti (79 event / dau=14 → sonra 24 event / dau=0). Bu araç
 * (1) TTL politikasını, (2) toplam belge sayısını, (3) ts alanının tipini ve
 * dağılımını, (4) günlük pencere sayılarını raporlar.
 */
import crypto from 'node:crypto';

const PROJECT = 'cengora-oyun';
const FS_BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const DOC_PREFIX = `projects/${PROJECT}/databases/(default)/documents`;
const DAY_MS = 86400000;

function b64url(input) { return Buffer.from(input).toString('base64url'); }

async function accessToken(sa) {
  const now = Math.floor(Date.now() / 1000);
  const unsigned = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' })) + '.' + b64url(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  }));
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  const jwt = unsigned + '.' + signer.sign(sa.private_key).toString('base64url');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }),
  });
  if (!res.ok) throw new Error('token hatası: ' + res.status + ' ' + (await res.text()).slice(0, 200));
  return (await res.json()).access_token;
}

async function runQuery(tok, body) {
  const r = await fetch(FS_BASE + ':runQuery', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + tok, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error('runQuery ' + r.status + ' ' + (await r.text()).slice(0, 300));
  const rows = await r.json();
  if (!Array.isArray(rows)) return [];
  return rows.filter(x => x && x.document).map(x => x.document);
}

function fieldStr(doc, name) {
  const f = doc && doc.fields && doc.fields[name];
  return f && typeof f.stringValue === 'string' ? f.stringValue : undefined;
}
function fieldNum(doc, name) {
  const f = doc && doc.fields && doc.fields[name];
  if (!f) return null;
  if (f.integerValue !== undefined) return Number(f.integerValue);
  if (f.doubleValue !== undefined) return Number(f.doubleValue);
  if (f.stringValue !== undefined) return Number(f.stringValue);
  if (f.timestampValue !== undefined) return Date.parse(f.timestampValue);
  return null;
}
function fieldType(doc, name) {
  const f = doc && doc.fields && doc.fields[name];
  if (!f) return 'yok';
  const k = Object.keys(f)[0];
  return k ? k.replace('Value', '') : 'bilinmiyor';
}
function docId(doc) {
  return doc && doc.name ? doc.name.split('/').slice(-1)[0] : '?';
}

// İstanbul (UTC+3, 2016 sonrası DST yok) gün sınırı — UTC epoch.
function trDayStartUtc(dayKey) {
  const [y, m, d] = dayKey.split('-').map(Number);
  return Date.UTC(y, m - 1, d) - 3 * 3600 * 1000;
}
function iso(ms) { return new Date(ms).toISOString(); }

async function main() {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON || '';
  if (!raw) throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON secret yok');
  const sa = JSON.parse(raw);
  const tok = await accessToken(sa);

  // 1) TTL politikası (varsa silme/sona erme nedenini açıklar)
  try {
    const ttlUrl = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/collectionGroups/events/fieldConfig/ttl`;
    const res = await fetch(ttlUrl, { headers: { Authorization: 'Bearer ' + tok } });
    const body = await res.text();
    console.log('TTL:', res.status, body.slice(0, 600));
  } catch (e) {
    console.log('TTL okunamadı:', e.message);
  }

  // 2) Tüm events (ts filtresi olmadan) — kaç belge var, ts tipi ne
  const all = await runQuery(tok, {
    structuredQuery: {
      from: [{ collectionId: 'events' }],
      limit: 10000,
    },
  });
  console.log('TOPLAM events belgesi:', all.length);

  const typeCount = {};
  let minTs = Infinity, maxTs = -Infinity;
  const byEvent = {};
  const byDay = {};
  let withDevice = 0, withoutDevice = 0;
  for (const d of all) {
    const t = fieldType(d, 'ts');
    typeCount[t] = (typeCount[t] || 0) + 1;
    const ts = fieldNum(d, 'ts');
    if (typeof ts === 'number' && isFinite(ts)) {
      if (ts < minTs) minTs = ts;
      if (ts > maxTs) maxTs = ts;
      const key = iso(ts).slice(0, 10);
      byDay[key] = (byDay[key] || 0) + 1;
    }
    const ev = fieldStr(d, 'event') || '(yok)';
    byEvent[ev] = (byEvent[ev] || 0) + 1;
    if (fieldStr(d, 'deviceId')) withDevice++; else withoutDevice++;
  }
  console.log('ts alan tipi dağılımı:', JSON.stringify(typeCount));
  console.log('ts aralığı:', isFinite(minTs) ? iso(minTs) + ' .. ' + iso(maxTs) : 'yok');
  console.log('olay tipine göre:', JSON.stringify(byEvent));
  console.log('UTC gününe göre ts:', JSON.stringify(byDay));
  console.log('deviceId olan:', withDevice, '· olmayan:', withoutDevice);

  // 3) Gün pencereleri: eski (host-UTC) ve yeni (gerçek İstanbul) sınırlar
  const today = new Date();
  for (let back = 0; back <= 4; back++) {
    const dayKey = new Date(today.getTime() - back * DAY_MS).toISOString().slice(0, 10);
    const trStart = trDayStartUtc(dayKey);
    const trEnd = trStart + DAY_MS;
    const utcStart = Date.parse(dayKey + 'T00:00:00Z');
    const utcEnd = utcStart + DAY_MS;
    const q = async (from, to) => (await runQuery(tok, {
      structuredQuery: {
        from: [{ collectionId: 'events' }],
        where: {
          compositeFilter: {
            op: 'AND',
            filters: [
              { fieldFilter: { field: { fieldPath: 'ts' }, op: 'GREATER_THAN_OR_EQUAL', value: { integerValue: String(from) } } },
              { fieldFilter: { field: { fieldPath: 'ts' }, op: 'LESS_THAN', value: { integerValue: String(to) } } },
            ],
          },
        },
        limit: 10000,
      },
    })).length;
    const trCount = await q(trStart, trEnd);
    const utcCount = await q(utcStart, utcEnd);
    console.log(`PENCERE ${dayKey}: İstanbul=${trCount} belge (${iso(trStart)}..${iso(trEnd)}) · UTC=${utcCount} belge`);
  }

  // 3b) ts vs createdAt: geç yazılan olaylar (kuyruk gecikmesi) var mı?
  const skew = {};
  const deviceSeq = new Map();
  let lateWrites = 0;
  for (const d of all) {
    const ts = fieldNum(d, 'ts');
    const ca = fieldNum(d, 'createdAt');
    if (typeof ts === 'number' && typeof ca === 'number') {
      const h = Math.round((ca - ts) / 3600000);
      const key = iso(ts).slice(0, 10);
      skew[key] = skew[key] || { n: 0, late: 0, maxSkewH: -1e9, minSkewH: 1e9 };
      skew[key].n++;
      const late = (ca - ts) > 3600000;
      if (late) { skew[key].late++; lateWrites++; }
      skew[key].maxSkewH = Math.max(skew[key].maxSkewH, h);
      skew[key].minSkewH = Math.min(skew[key].minSkewH, h);
    }
    const dev = fieldStr(d, 'deviceId');
    const seq = fieldNum(d, 'seq');
    if (dev && seq !== null) {
      const k = dev + '|' + seq;
      if (!deviceSeq.has(k)) deviceSeq.set(k, []);
      deviceSeq.get(k).push(ts);
    }
  }
  console.log('ts günü -> belge/geç yazılan/min-skew-h/max-skew-h:',
    JSON.stringify(Object.fromEntries(Object.entries(skew).map(([k, v]) => [k, `${v.n}/${v.late}/${v.minSkewH}/${v.maxSkewH}`]))));
  console.log('1 saatten eski yazılmış olay:', lateWrites);

  let dupPairs = 0, dupSamples = [];
  for (const [k, arr] of deviceSeq) {
    const uniqTs = new Set(arr);
    if (arr.length > 1) {
      dupPairs++;
      if (dupSamples.length < 5) dupSamples.push({ k: k.slice(0, 18), n: arr.length, ts: arr.map(x => iso(x)) });
    }
  }
  console.log('aynı (deviceId|seq) ile birden çok belge:', dupPairs, JSON.stringify(dupSamples));

  // 3c) 2026-12-14 penceresi: olay dağılımı ve kaç farklı cihaz
  const d14Start = Date.parse('2026-12-13T21:00:00Z'), d14End = Date.parse('2026-12-14T21:00:00Z');
  const d14 = all.filter(d => { const t = fieldNum(d, 'ts'); return t >= d14Start && t < d14End; });
  const d14Dev = new Set(d14.map(d => fieldStr(d, 'deviceId')).filter(Boolean));
  const d14Events = {};
  for (const d of d14) { const e = fieldStr(d, 'event') || '?'; d14Events[e] = (d14Events[e] || 0) + 1; }
  console.log('2026-12-14 (TR günü): belge=' + d14.length + ' cihaz=' + d14Dev.size + ' olaylar=' + JSON.stringify(d14Events));

  // 4) Örnek belge (alan adları + tipleri)
  const sample = all.slice(0, 2).map(d => ({
    id: docId(d),
    fields: Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, fieldType(d, k)])),
    event: fieldStr(d, 'event'),
    ts: fieldNum(d, 'ts'),
    deviceId: fieldStr(d, 'deviceId') ? 'var' : 'yok',
  }));
  console.log('ÖRNEK:', JSON.stringify(sample, null, 1));
}

main().catch(e => { console.error('HATA:', e.message); process.exit(1); });
