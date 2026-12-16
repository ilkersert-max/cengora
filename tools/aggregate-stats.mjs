/* Çengora M2 — Gece agregatör (sunucu tarafı, bağımlılıksız Node).
 *
 * Kullanım: node tools/aggregate-stats.mjs
 *   DRY_RUN=1          → gönderim yapmadan ne yapılacağını basar
 *   TARGET_DATE=YYYY-MM-DD → verilen günü işler (geriye dönük düzeltme)
 *   SKIP_TODAY=1       → bugünün kısmi gününü yazmaz
 *   FORCE_WRITE=1      → mevcut kaydın üzerine yazmayı zorlar (dikkatli)
 * Kimlik: GOOGLE_SERVICE_ACCOUNT_JSON ortam değişkeni (servis hesabı JSON).
 * Firestore REST ile okur/yazar.
 *
 * İşler:
 *  1. Dünden (İstanbul saati) `events`'i okur, ts ile filtreler (limit: 10.000).
 *  2. Günlük özet üretir: DAU, yeni cihaz, oyun başlama/bitirme/bırakma,
 *     mod-seviye-platform kırılımı, ortalama süre, push/clue sayaçları.
 *  3. `statsDaily/{YYYY-MM-DD}`'ye yazar (set-overwrite, idempotent).
 *  4. 180 günden eski `events` dokümanını batch'ler halinde siler.
 *  5. 180 günden eski `statsDaily` dokümanını siler.
 *
 * DÜZELTME (16.12.2026) — gün sınırı hatası:
 *   Eski kod `trNow()` ile İstanbul saatini bir kez kaydırıyor, ardından
 *   `startOfIstanbulDay()` ile ikinci kez kaydırıyordu. Böylece:
 *     • pencerenin günü, `trDateKey(-1)` anahtarından FARKLI olabiliyordu
 *       (21:00Z sonrası çalışan cron'da pencere bir gün ileri kayıyordu),
 *     • summarize() o günü filtreleyince 0 belge kalıyor ve istatistik
 *       SIFIRLARLA (dau=0) yazılıyor — daha önce doğru yazılmış kayıt eziliyordu.
 *   Artık: pencere de anahtar da aynı `dayKey`'den türetilir; sınırlar
 *   çalıştırma ortamının saat diliminden bağımsız (Intl) hesaplanır.
 *   Ayrıca daha fazla event gören yeni hesap eskisini ezmez (monoton koruma).
 *
 * Veri kaynağı: ham `events` (anonim deviceId, kişisel veri yok).
 * Çıktı: sadece sayılar (deviceId saklanmaz).
 */
import crypto from 'node:crypto';

const PROJECT = 'cengora-oyun';
const DRY = process.env.DRY_RUN === '1';
const FORCE_WRITE = process.env.FORCE_WRITE === '1';
const SKIP_TODAY = process.env.SKIP_TODAY === '1';
const FS_BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const DOC_PREFIX = `projects/${PROJECT}/databases/(default)/documents`;
const DAY_MS = 86400000;
const RETENTION_MS = 180 * DAY_MS;
const BATCH = 400; // Firestore commit batch sınırı 500
const READ_LIMIT = 10000;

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

function h(tok) { return { Authorization: 'Bearer ' + tok, 'content-type': 'application/json' }; }

async function runQuery(tok, body) {
  const r = await fetch(FS_BASE + ':runQuery', { method: 'POST', headers: h(tok), body: JSON.stringify(body) });
  if (!r.ok) throw new Error('runQuery ' + r.status + ' ' + (await r.text()).slice(0, 200));
  // Firestore REST runQuery bir DİZİ döndürür: [{document:{...}}, ...]
  const rows = await r.json();
  if (!Array.isArray(rows)) return [];
  return rows.filter(x => x && x.document).map(x => x.document);
}

async function getDoc(tok, path) {
  const r = await fetch(`${FS_BASE}/${path}`, { headers: { Authorization: 'Bearer ' + tok } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('getDoc ' + r.status);
  return r.json();
}

async function commit(tok, writes) {
  if (DRY) { console.log('[DRY] commit writes:', writes.length); return; }
  const r = await fetch(FS_BASE + ':commit', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + tok, 'content-type': 'application/json' },
    body: JSON.stringify({ writes }),
  });
  if (!r.ok) throw new Error('commit ' + r.status + ' ' + (await r.text()).slice(0, 200));
  return r.json();
}

const fv = {
  s: v => ({ stringValue: String(v) }),
  i: v => ({ integerValue: String(Math.trunc(Number(v) || 0)) }),
  d: v => ({ doubleValue: Number(v) || 0 }),
  ts: v => ({ timestampValue: v }),
  null: () => ({ nullValue: null }),
  m: obj => ({ mapValue: { fields: Object.fromEntries(
    Object.entries(obj).map(([k, v]) =>
      [k, typeof v === 'number' ? fv.i(v) : fv.s(String(v))]
  )) } }),
};

function fieldStr(doc, name) {
  const f = doc && doc.fields && doc.fields[name];
  return f && typeof f.stringValue === 'string' ? f.stringValue : undefined;
}
function fieldInt(doc, name, dflt = 0) {
  const f = doc && doc.fields && doc.fields[name];
  return f && f.integerValue !== undefined ? Number(f.integerValue) : dflt;
}
function fieldBool(doc, name) {
  const f = doc && doc.fields && doc.fields[name];
  return f && f.booleanValue === true;
}
function docPath(doc) {
  return doc && doc.name ? doc.name.split('/documents/')[1] : null;
}

/* ---------- Gün sınırı yardımcıları (çalıştırma ortamından bağımsız) ---------- */

// Verilen UTC an için, timeZone'daki yerel saatin UTC'ye göre farkı (ms).
function tzOffsetMs(utcDate, timeZone) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone, hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const p = Object.fromEntries(dtf.formatToParts(utcDate).map(x => [x.type, x.value]));
  const asUTC = Date.UTC(+p.year, +p.month - 1, +p.day, (+p.hour) % 24, +p.minute, +p.second);
  return asUTC - utcDate.getTime();
}

// İstanbul'daki takvim günü anahtarı (YYYY-MM-DD). offsetDays gün kaydırır.
// NOT: Artık "İstanbul saatine kaydırılmış bir Date" üzerinden hesap yapılmıyor;
// takvim günü doğrudan Intl ile alınıyor, böylece saat dilimi çift kayması yok.
function trDateKey(offsetDays = 0) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const get = t => Number(parts.find(p => p.type === t).value);
  const t = Date.UTC(get('year'), get('month') - 1, get('day')) + offsetDays * DAY_MS;
  const d = new Date(t);
  const p2 = n => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;
}

// Bir İstanbul gününün [başlangıç, bitiş) UTC epoch aralığı.
function trDayRange(dayKey) {
  const [y, m, d] = dayKey.split('-').map(Number);
  const noon = Date.UTC(y, m - 1, d, 12, 0, 0);
  const off = tzOffsetMs(new Date(noon), 'Europe/Istanbul');
  const start = Date.UTC(y, m - 1, d, 0, 0, 0) - off;
  return { start, end: start + DAY_MS };
}

// ---------- 1. events'i oku (hedef gün, İstanbul saati, ts filtreli) ----------
async function readEventsForDay(tok, dayKey) {
  const { start, end } = trDayRange(dayKey);
  const body = {
    structuredQuery: {
      from: [{ collectionId: 'events' }],
      where: {
        compositeFilter: {
          op: 'AND',
          filters: [
            { fieldFilter: { field: { fieldPath: 'ts' }, op: 'GREATER_THAN_OR_EQUAL', value: fv.i(start) } },
            { fieldFilter: { field: { fieldPath: 'ts' }, op: 'LESS_THAN', value: fv.i(end) } },
          ],
        },
      },
      orderBy: [{ field: { fieldPath: 'ts' }, direction: 'ASCENDING' }],
      limit: READ_LIMIT,
    },
  };
  const res = await runQuery(tok, body);
  console.log(`okunan event (${dayKey}, ${new Date(start).toISOString()} .. ${new Date(end).toISOString()}): ${res.length}`);
  return res;
}

// ---------- 2. Günlük özet üret ----------
function summarize(events, dayKey) {
  const { start: dayStart, end: dayEnd } = trDayRange(dayKey);

  const evts = events.filter(e => {
    const ts = fieldInt(e, 'ts');
    return ts >= dayStart && ts < dayEnd;
  });

  const deviceSet = new Set();
  const newDeviceSet = new Set();
  const devicePlatform = new Map(); // deviceId -> ilk gorulen platform (cihaz bazli DAU icin)
  let oyunBasladi = 0, oyunBitti = 0, birakilan = 0;
  let sureToplam = 0, sureSayi = 0;
  const modSay = {}, seviyeSay = {}, platformSay = {}, zorlukSay = {};
  let pushIzin = 0, pushAcik = 0, clueReport = 0;
  const seenSeq = new Set(); // deviceId+sessionId+seq dedupe
  const completeByGame = new Map(); // gameId -> true
  const abandonByGame = new Map();  // gameId -> true

  for (const e of evts) {
    const event = fieldStr(e, 'event');
    const deviceId = fieldStr(e, 'deviceId');
    const sessionId = fieldStr(e, 'sessionId');
    const seq = fieldInt(e, 'seq');
    const mod = fieldStr(e, 'mod') || 'bilinmiyor';
    const seviye = fieldInt(e, 'seviye');
    const platform = fieldStr(e, 'platform') || 'web';
    const zorluk = fieldStr(e, 'zorluk') || 'bilinmiyor';
    const gameId = fieldStr(e, 'gameId');
    const sure = fieldInt(e, 'sureSn');
    const gecen = fieldInt(e, 'gecenSureSn');

    if (!deviceId) continue;
    deviceSet.add(deviceId);
    if (!devicePlatform.has(deviceId)) devicePlatform.set(deviceId, platform);

    const dedupeKey = `${deviceId}|${sessionId}|${seq}`;
    if (seenSeq.has(dedupeKey)) continue;
    seenSeq.add(dedupeKey);

    if (event === 'app_open') {
      if (fieldBool(e, 'ilkAcilis')) newDeviceSet.add(deviceId);
    } else if (event === 'game_start') {
      oyunBasladi++;
      modSay[mod] = (modSay[mod] || 0) + 1;
      seviyeSay[seviye] = (seviyeSay[seviye] || 0) + 1;
      zorlukSay[zorluk] = (zorlukSay[zorluk] || 0) + 1;
      platformSay[platform] = (platformSay[platform] || 0) + 1;
      if (gameId) completeByGame.set(gameId, false);
    } else if (event === 'game_complete') {
      oyunBitti++;
      if (gameId) completeByGame.set(gameId, true);
      const s = sure > 0 ? sure : (gecen > 0 ? gecen : 0);
      if (s > 0) { sureToplam += s; sureSayi++; }
    } else if (event === 'game_abandon') {
      birakilan++;
      if (gameId) abandonByGame.set(gameId, true);
    } else if (event === 'push_permission') {
      if (fieldBool(e, 'granted')) pushIzin++;
    } else if (event === 'push_open') {
      pushAcik++;
    } else if (event === 'clue_report') {
      clueReport++;
    }
  }

  // Aynı gameId'de complete varsa abandon sayılmaz (şema kuralı)
  let netBirakilan = birakilan;
  for (const [gid, isAbandon] of abandonByGame) {
    if (completeByGame.get(gid) === true) netBirakilan--;
  }
  if (netBirakilan < 0) netBirakilan = 0;

  const dau = deviceSet.size;
  const yeniCihaz = newDeviceSet.size;
  // Cihaz bazli platform DAU: ilk goruldukleri platforma gore (bir cihaz iki
  // platformda gorunse ilki sayilir). Kapali test takibinde "aktif testci"
  // tahmininin kaynagi budur (platformKirlilimi oyun sayisi, cihaz degil).
  let dauAndroid = 0, dauWeb = 0, dauOther = 0;
  for (const p of devicePlatform.values()) {
    if (p === 'android') dauAndroid++;
    else if (p === 'web') dauWeb++;
    else dauOther++;
  }
  const toplamOyun = oyunBitti + netBirakilan;
  const birakmaOrani = toplamOyun > 0 ? netBirakilan / toplamOyun : 0;
  const ortalamaSure = sureSayi > 0 ? sureToplam / sureSayi : 0;

  return {
    date: dayKey,
    eventSayisi: i(evts.length),
    gunBaslangicUtc: fv.ts(new Date(dayStart).toISOString()),
    gunBitisUtc: fv.ts(new Date(dayEnd).toISOString()),
    dau: i(dau),
    dauAndroid: i(dauAndroid),
    dauWeb: i(dauWeb),
    dauOther: i(dauOther),
    yeniCihaz: i(yeniCihaz),
    oyunBasladi: i(oyunBasladi),
    oyunBitti: i(oyunBitti),
    birakilanOyun: i(netBirakilan),
    birakmaOrani: d(birakmaOrani),
    modKirlilimi: m(modSay),
    seviyeDagilimi: m(seviyeSay),
    zorlukDagilimi: m(zorlukSay),
    ortalamaSureSn: d(ortalamaSure),
    platformKirlilimi: m(platformSay),
    pushIzin: i(pushIzin),
    pushAcik: i(pushAcik),
    clueReport: i(clueReport),
  };
}

function i(v) { return fv.i(v); }
function d(v) { return fv.d(v); }
function m(obj) { return fv.m(obj); }

// ---------- 3. statsDaily yaz (set-overwrite, idempotent) ----------
async function writeStat(tok, dayKey, summary) {
  const path = `statsDaily/${dayKey}`;
  const existing = await getDoc(tok, path);
  const newEvents = Number(summary.eventSayisi.integerValue);

  // Monoton koruma: elde edilen event sayısı daha azsa (ör. geç yazılan olay
  // henüz Firestore'a düşmediyse) mevcut daha zengin kayıt EZİLMEZ.
  if (!FORCE_WRITE && existing) {
    const oldEvents = fieldInt(existing, 'eventSayisi', -1);
    const oldDau = fieldInt(existing, 'dau', 0);
    if (oldEvents >= 0 && newEvents < oldEvents) {
      console.log(`statsDaily/${dayKey}: YAZILMADI (yeni event ${newEvents} < mevcut ${oldEvents}; mevcut kayıt korunuyor)`);
      return false;
    }
    // Yeni hesap event bulamadıysa ve mevcut kayıt sıfır değilse: ezme.
    if (newEvents === 0 && oldEvents < 0 && oldDau > 0) {
      console.log(`statsDaily/${dayKey}: YAZILMADI (0 event bulundu, mevcut kayıt korunuyor)`);
      return false;
    }
  }

  const fields = {
    date: fv.s(dayKey),
    eventSayisi: summary.eventSayisi,
    gunBaslangicUtc: summary.gunBaslangicUtc,
    gunBitisUtc: summary.gunBitisUtc,
    dau: summary.dau,
    dauAndroid: summary.dauAndroid,
    dauWeb: summary.dauWeb,
    dauOther: summary.dauOther,
    yeniCihaz: summary.yeniCihaz,
    oyunBasladi: summary.oyunBasladi,
    oyunBitti: summary.oyunBitti,
    birakilanOyun: summary.birakilanOyun,
    birakmaOrani: summary.birakmaOrani,
    modKirlilimi: summary.modKirlilimi,
    seviyeDagilimi: summary.seviyeDagilimi,
    zorlukDagilimi: summary.zorlukDagilimi,
    ortalamaSureSn: summary.ortalamaSureSn,
    platformKirlilimi: summary.platformKirlilimi,
    pushIzin: summary.pushIzin,
    pushAcik: summary.pushAcik,
    clueReport: summary.clueReport,
    updatedAt: fv.ts(new Date().toISOString()),
  };
  if (!existing) {
    fields.createdAt = fv.ts(new Date().toISOString());
    // REST commit: update + updateMask yok = tüm belgeyi yaz (upsert)
    await commit(tok, [{ update: { name: `${DOC_PREFIX}/${path}`, fields } }]);
  } else {
    await commit(tok, [{ update: { name: `${DOC_PREFIX}/${path}`, fields }, updateMask: { fieldPaths: Object.keys(fields) } }]);
  }
  console.log(`statsDaily/${dayKey}: yazıldı (dau=${summary.dau.integerValue}, oyun=${summary.oyunBasladi.integerValue}, event=${newEvents})`);
  return true;
}

// ---------- 4. + 5. 180 günden eski temizlik (tek batch, tek çağrı) ----------
async function deleteOld(tok, collection, olderThanMs) {
  const cutoff = Date.now() - olderThanMs;
  const body = {
    structuredQuery: {
      from: [{ collectionId: collection }],
      where: {
        fieldFilter: {
          field: { fieldPath: 'ts' },
          op: 'LESS_THAN',
          value: fv.i(cutoff),
        },
      },
      limit: BATCH,
    },
  };
  const res = await runQuery(tok, body);
  const docs = res;
  if (!docs.length) {
    console.log(`${collection}: 180 günden eski silinmiş: 0`);
    return 0;
  }
  // REST commit delete: doğrudan belge adı (document sarmalayıcı yok)
  const writes = docs.map(d => ({ delete: `${DOC_PREFIX}/${docPath(d)}` }));
  if (!DRY) await commit(tok, writes);
  console.log(`${collection}: 180 günden eski silinmiş: ${docs.length}`);
  return docs.length;
}

async function main() {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON || '';
  if (!raw) throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON secret yok');
  const sa = JSON.parse(raw);
  const tok = await accessToken(sa);

  // Hedef gün(ler): TARGET_DATE verilmişse o gün. Yoksa son 3 İstanbul günü
  // (D-2, D-1, D0) — cron gecikse/kaçırılsa bir sonraki koşu kendini düzeltir
  // (monoton koruma sayesinde daha az event'li koşu eskiyi ezmez).
  const target = process.env.TARGET_DATE && /^\d{4}-\d{2}-\d{2}$/.test(process.env.TARGET_DATE)
    ? process.env.TARGET_DATE
    : null;
  const days = target
    ? [target]
    : [trDateKey(-2), trDateKey(-1), trDateKey(0)].filter(d => !SKIP_TODAY || d !== trDateKey(0));

  for (const dayKey of days) {
    const events = await readEventsForDay(tok, dayKey);
    const summary = summarize(events, dayKey);
    await writeStat(tok, dayKey, summary);
  }

  await deleteOld(tok, 'events', RETENTION_MS);
  await deleteOld(tok, 'statsDaily', RETENTION_MS);

  console.log('AGREGATÖR TAMAMLANDI', days.join(','));
}

main().catch(e => {
  console.error('HATA:', e.message);
  process.exit(1);
});
