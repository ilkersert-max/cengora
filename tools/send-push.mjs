/* Çengora FCM gönderim scripti (sunucu tarafı, bağımlılıksız Node).
 *
 * Kullanım: node tools/send-push.mjs matches|seri
 * Kimlik: GOOGLE_SERVICE_ACCOUNT_JSON ortam değişkeni (servis hesabı JSON).
 * FCM HTTP v1 ile gönderir; Firestore REST ile okur/yazar.
 * DRY_RUN=1 ise göndermeden ne gönderileceğini basar.
 *
 * matches: aktif arkadaş maçlarında sırası gelene tek sefer bildirim
 *          (maç belgesindeki lastNotifiedVersion ile dedupe).
 * seri:    serisi olup bugün günlüğü bitirmemiş kullanıcıya tek bildirim.
 */
import crypto from 'node:crypto';

const PROJECT = 'cengora-oyun';
const DRY = process.env.DRY_RUN === '1';
const MODE = process.argv[2] || 'matches';
const FS_BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;

function b64url(input) { return Buffer.from(input).toString('base64url'); }

async function accessToken(sa) {
  const now = Math.floor(Date.now() / 1000);
  const unsigned = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' })) + '.' + b64url(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging https://www.googleapis.com/auth/datastore',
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
  if (!r.ok) throw new Error('runQuery ' + r.status + ' ' + (await r.text()).slice(0, 200));
  return r.json();
}

async function getDoc(tok, path) {
  const r = await fetch(`${FS_BASE}/${path}`, { headers: { Authorization: 'Bearer ' + tok } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('getDoc ' + r.status);
  return r.json();
}

async function patchFields(tok, path, fields, mask) {
  if (DRY) { console.log('[DRY] patch:', path, mask.join(',')); return; }
  const qs = mask.map(m => 'updateMask.fieldPaths=' + encodeURIComponent(m)).join('&');
  const r = await fetch(`${FS_BASE}/${path}?${qs}`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + tok, 'content-type': 'application/json' },
    body: JSON.stringify({ fields }),
  });
  if (!r.ok) throw new Error('patch ' + r.status + ' ' + (await r.text()).slice(0, 200));
}

const fv = {
  s: v => ({ stringValue: String(v) }),
  i: v => ({ integerValue: String(Math.trunc(Number(v) || 0)) }),
  null: () => ({ nullValue: null }),
};

function fieldStr(doc, name) {
  const f = doc && doc.fields && doc.fields[name];
  return f && typeof f.stringValue === 'string' ? f.stringValue : undefined;
}
function fieldInt(doc, name, dflt = 0) {
  const f = doc && doc.fields && doc.fields[name];
  return f && f.integerValue !== undefined ? Number(f.integerValue) : dflt;
}
function stateFields(doc) {
  return (doc.fields && doc.fields.state && doc.fields.state.mapValue &&
    doc.fields.state.mapValue.fields) || {};
}
function stateStr(doc, name) {
  const f = stateFields(doc)[name];
  return f && typeof f.stringValue === 'string' ? f.stringValue : undefined;
}

function trNow() {
  return new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Istanbul' }));
}
function trDateKey() { return trNow().toISOString().slice(0, 10); }
function quietHours() {
  const h = trNow().getHours();
  return h >= 23 || h < 8;
}

async function sendFcm(tok, token, title, body, data) {
  const payload = {
    message: {
      token,
      notification: { title, body },
      data,
      android: { priority: 'high', notification: { channel_id: 'cengora_general' } },
    },
  };
  if (DRY) {
    console.log('[DRY] gönderilecekti:', title, '|', body, '|', JSON.stringify(data));
    return { ok: true, dry: true };
  }
  const r = await fetch(`https://fcm.googleapis.com/v1/projects/${PROJECT}/messages:send`, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + tok, 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!r.ok) {
    const txt = await r.text();
    console.warn('FCM hata:', r.status, txt.slice(0, 300));
    return { ok: false, status: r.status, body: txt };
  }
  return { ok: true };
}

async function clearToken(tok, uid) {
  await patchFields(tok, 'users/' + uid, { fcmToken: fv.null() }, ['fcmToken']).catch(() => {});
}

async function runMatches(tok) {
  const rows = await runQuery(tok, {
    structuredQuery: {
      from: [{ collectionId: 'matches' }],
      where: { fieldFilter: { field: { fieldPath: 'status' }, op: 'EQUAL', value: fv.s('active') } },
      limit: 100,
    },
  });
  let sent = 0;
  for (const row of rows) {
    const doc = row.document;
    if (!doc) continue;
    const path = doc.name.split('/documents/')[1];
    const matchCode = path.split('/').pop();
    const version = fieldInt(doc, 'version', 0);
    const notified = fieldInt(doc, 'lastNotifiedVersion', 0);
    if (version <= notified) continue;
    const turn = stateStr(doc, 'turn');
    const targetUid = turn === 'host' ? fieldStr(doc, 'hostUid')
      : turn === 'guest' ? fieldStr(doc, 'guestUid') : null;
    if (!targetUid) continue;
    if (quietHours()) { console.log('sessiz saatler, atlandı:', matchCode); continue; }
    const mark = async () => {
      await patchFields(tok, path, {
        lastNotifiedVersion: fv.i(version),
        lastNotifiedTo: fv.s(targetUid),
      }, ['lastNotifiedVersion', 'lastNotifiedTo']).catch(e => console.warn('dedupe patch hata:', e.message));
    };
    const user = await getDoc(tok, 'users/' + targetUid);
    const token = fieldStr(user, 'fcmToken');
    if (!token) { await mark(); continue; }
    const res = await sendFcm(tok, token, 'Sıra sende', 'Arkadaş maçında hamleni bekliyorlar.', {
      tur: 'sira', matchCode,
    });
    if (res && res.ok === false && res.status === 404) await clearToken(tok, targetUid);
    await mark();
    sent++;
  }
  console.log('matches bitti, bildirim sayısı:', sent);
}

async function runSeri(tok) {
  const today = trDateKey();
  const rows = await runQuery(tok, {
    structuredQuery: {
      from: [{ collectionId: 'users' }],
      where: { fieldFilter: { field: { fieldPath: 'streakCount' }, op: 'GREATER_THAN_OR_EQUAL', value: fv.i(1) } },
      limit: 500,
    },
  });
  let sent = 0;
  for (const row of rows) {
    const doc = row.document;
    if (!doc) continue;
    const token = fieldStr(doc, 'fcmToken');
    if (!token) continue;
    if (fieldStr(doc, 'pushOptOut') === 'true') continue;
    if (fieldStr(doc, 'lastDailyDate') === today) continue;
    const streak = fieldInt(doc, 'streakCount', 0);
    const body = streak > 1
      ? `${streak} günlük serin için bugünün bulmacasını bitir.`
      : 'Bugünün bulmacasını bitir, serini başlat.';
    const res = await sendFcm(tok, token, 'Serin tehlikede 🔥', body, { tur: 'seri' });
    if (res && res.ok === false && res.status === 404) {
      await clearToken(tok, doc.name.split('/').pop());
    }
    sent++;
  }
  console.log('seri bitti, bildirim sayısı:', sent, 'tarih:', today);
}

try {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON || '';
  if (!raw) throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON secret yok (bkz. docs/FCM-BILDIRIM-TASARIMI.md)');
  const sa = JSON.parse(raw);
  const tok = await accessToken(sa);
  if (MODE === 'seri') await runSeri(tok);
  else await runMatches(tok);
} catch (e) {
  console.error('HATA:', e.message);
  process.exit(1);
}
