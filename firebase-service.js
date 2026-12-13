/* Çengora Firebase veri katmanı.
   - Firebase Web SDK'yı CDN'den yükler; derleme/gerekçe gerekmez.
   - Yapılandırma yoksa sessizce devre dışı kalır, mock liderlik adapter'i korunur.
   - Misafir (anonymous) oyuncu skorları Firestore'a yazılır ama sıralamaya girmez;
     Google hesabı bağlanınca aynı UID üzerinden görünür hale gelir.
   - Skor üst sınırı ve alan değişiklikleri firestore.rules ile denetlenir. */
(function (global) {
  'use strict';

  var SDK_VERSION = '11.6.0';
  var MAX_SCORE = 2000; // makul üst sınır; kural doğrulaması değil, kaba koruma
  var cfg = global.CENGORA_FIREBASE_CONFIG || {};

  var state = {
    initPromise: null,
    ready: false,
    enabled: false,
    app: null,
    auth: null,
    db: null,
    rtdb: null,
    m: null,
    authListeners: []
  };

  function cdn(file) {
    return 'https://www.gstatic.com/firebasejs/' + SDK_VERSION + '/' + file;
  }

  function isEnabled() {
    return !!(cfg.enabled && cfg.apiKey && cfg.projectId && cfg.appId && cfg.authDomain);
  }

  function cleanName(value) {
    return String(value || '').trim().slice(0, 24) || 'OYUNCU';
  }

  function localProfileName() {
    var p = global.CengoraProfile && global.CengoraProfile.data;
    return p && p.name ? String(p.name) : '';
  }

  /* Google hesabının görünen adı yoksa (bazı hesaplarda boş olur) yerel profil
     adını kullanır; böylece liderlik "OYUNCU" yerine oyuncunun adını gösterir. */
  function nameFromUser(user) {
    if (user && user.displayName) return cleanName(user.displayName);
    return cleanName(localProfileName());
  }

  function emitAuth() {
    var user = state.auth ? state.auth.currentUser : null;
    state.authListeners.slice().forEach(function (fn) {
      try { fn(user ? publicUser(user) : null); } catch (e) { /* dinleyici hatası yoksayılır */ }
    });
  }

  function publicUser(user) {
    return {
      uid: user.uid,
      isAnonymous: !!user.isAnonymous,
      emailVerified: !!user.emailVerified,
      provider: user.isAnonymous ? 'anonymous' : 'google',
      name: nameFromUser(user)
    };
  }

  function status() {
    var user = state.auth ? state.auth.currentUser : null;
    return {
      enabled: state.enabled,
      ready: state.ready,
      uid: user ? user.uid : null,
      isAnonymous: user ? !!user.isAnonymous : false,
      emailVerified: user ? !!user.emailVerified : false,
      provider: !user ? null : (user.isAnonymous ? 'anonymous' : 'google'),
      name: user ? nameFromUser(user) : null
    };
  }

  function onAuthChange(fn) {
    if (typeof fn !== 'function') return function () {};
    state.authListeners.push(fn);
    try { fn(status().uid ? status() : null); } catch (e) { /* yoksay */ }
    return function () {
      var i = state.authListeners.indexOf(fn);
      if (i >= 0) state.authListeners.splice(i, 1);
    };
  }

  function loadSdk() {
    return Promise.all([
      import(cdn('firebase-app.js')),
      import(cdn('firebase-auth.js')),
      import(cdn('firebase-firestore.js')),
      import(cdn('firebase-database.js')),
      import(cdn('firebase-app-check.js'))
    ]).then(function (mods) {
      return { app: mods[0], auth: mods[1], fs: mods[2], db: mods[3], ac: mods[4] };
    });
  }

  function ensureUserDoc(user) {
    if (!user || !state.ready) return Promise.resolve(false);
    var m = state.m;
    var ref = m.fs.doc(state.db, 'users', user.uid);
    return m.fs.getDoc(ref).then(function (snap) {
      if (snap.exists()) {
        var data = snap.data() || {};
        // Eski oturumlardan kalan belgelerde nameLower yok; isimle davet
        // sorgusunun çalışması için sahipli oturumda sessizce eklenir.
        if (typeof data.nameLower !== 'string' && typeof data.name === 'string') {
          return m.fs.updateDoc(ref, {
            nameLower: data.name.toLocaleLowerCase('tr-TR'),
            updatedAt: m.fs.serverTimestamp()
          }).then(function () { return true; }).catch(function () { return true; });
        }
        return true;
      }
      return m.fs.setDoc(ref, {
        uid: user.uid,
        name: nameFromUser(user),
        nameLower: nameFromUser(user).toLocaleLowerCase('tr-TR'),
        createdAt: m.fs.serverTimestamp(),
        updatedAt: m.fs.serverTimestamp()
      }).then(function () { return true; });
    }).catch(function (e) {
      console.warn('[CengoraFirebase] users belgesi yazılamadı:', e && e.message);
      return false;
    });
  }

  function init() {
    if (state.initPromise) return state.initPromise;

    state.enabled = isEnabled();
    state.initPromise = (function () {
      if (!state.enabled) {
        console.info('[CengoraFirebase] Yapılandırma yok; yerel liderlik modu aktif.');
        return Promise.resolve(false);
      }

      return loadSdk().then(function (m) {
        state.m = m;
        state.app = m.app.initializeApp({
          apiKey: cfg.apiKey,
          authDomain: cfg.authDomain,
          projectId: cfg.projectId,
          appId: cfg.appId,
          databaseURL: cfg.databaseURL || undefined,
          messagingSenderId: cfg.messagingSenderId || undefined
        });

        if (cfg.appCheckKey) {
          try {
            var provider = new m.ac.ReCaptchaV3Provider(cfg.appCheckKey);
            var appCheck = m.ac.initializeAppCheck(state.app, { provider: provider });
            m.ac.activate(appCheck);
          } catch (e) {
            console.warn('[CengoraFirebase] App Check başlatılamadı:', e && e.message);
          }
        }

        state.auth = m.auth.getAuth(state.app);
        state.db = m.fs.getFirestore(state.app);
        if (cfg.databaseURL) {
          try { state.rtdb = m.db.getDatabase(state.app); } catch (e) { state.rtdb = null; }
        }
        state.ready = true;
        installAdapter();

        m.auth.onAuthStateChanged(state.auth, function (user) {
          if (!user) {
            m.auth.signInAnonymously(state.auth).catch(function (e) {
              console.warn('[CengoraFirebase] Misafir girişi başarısız:', e && e.message);
            });
            emitAuth();
            return;
          }
          ensureUserDoc(user).then(function () {
            return syncProfileName(user);
          }).then(emitAuth);
        });

        if (m.auth.getRedirectResult) {
          m.auth.getRedirectResult(state.auth).then(function (cred) {
            if (!cred || !cred.user) return null;
            return ensureUserDoc(cred.user).then(function () {
              return syncProfileName(cred.user);
            }).then(function () {
              return promoteGuestScores();
            }).then(function () {
              emitAuth();
              return cred.user;
            });
          }).catch(function (e) {
            console.warn('[CengoraFirebase] Redirect sonucu işlenemedi:', e && e.message);
          });
        }

        return true;
      }).catch(function (e) {
        console.warn('[CengoraFirebase] SDK yüklenemedi, yerel mod kullanılıyor:', e && e.message);
        state.ready = false;
        return false;
      });
    }());
    return state.initPromise;
  }

  function signInAnonymously() {
    return init().then(function (ok) {
      if (!ok) return null;
      return state.m.auth.signInAnonymously(state.auth);
    });
  }

  function linkGoogle() {
    return init().then(function (ok) {
      if (!ok) throw new Error('Firebase yapılandırılmadı.');
      var m = state.m;
      var user = state.auth.currentUser;
      var provider = new m.auth.GoogleAuthProvider();

      function finish() {
        var current = state.auth.currentUser;
        return ensureUserDoc(current).then(function () {
          return syncProfileName(current);
        }).then(function () {
          return promoteGuestScores();
        }).then(function () {
          emitAuth();
          return current;
        });
      }

      function shouldUseRedirect(e) {
        var code = e && e.code ? e.code : '';
        return ['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment',
          'auth/web-storage-unsupported', 'auth/internal-error', 'auth/popup-timeout'].indexOf(code) >= 0;
      }

      // Gömülü tarayıcılarda (COOP) popup izleme window.closed'a takılıp
      // promise hiç çözülmeyebilir; zaman aşımında redirect yedeğine düşülür.
      function withPopupTimeout(p) {
        return Promise.race([p, new Promise(function (_, rej) {
          setTimeout(function () {
            var e = new Error('Popup zaman aşımı');
            e.code = 'auth/popup-timeout';
            rej(e);
          }, 10000);
        })]);
      }

      function redirectGoogle(current) {
        var p = new m.auth.GoogleAuthProvider();
        if (current && current.isAnonymous && m.auth.linkWithRedirect) {
          return m.auth.linkWithRedirect(current, p);
        }
        return m.auth.signInWithRedirect(state.auth, p);
      }

      // Native köprü (Capacitor APK): WebView içinde OAuth çalışmaz.
      // Cihazda Google girişi yapılır; ID token JS tarafında credential'a çevrilir.
      try {
        var capPlugins = (typeof window !== 'undefined' && window.Capacitor && window.Capacitor.Plugins) || null;
        var nativePlugin = capPlugins && capPlugins.GoogleAuthBridge;
        if (nativePlugin && typeof nativePlugin.signInWithGoogle === 'function') {
          return nativePlugin.signInWithGoogle().then(function (res) {
            if (!res || !res.idToken) throw new Error('Google token alınamadı.');
            var cred = m.auth.GoogleAuthProvider.credential(res.idToken);
            if (!user) return m.auth.signInWithCredential(state.auth, cred).then(finish);
            if (user.isAnonymous) {
              return m.auth.linkWithCredential(user, cred).then(finish).catch(function (e) {
                if (e && e.code === 'auth/credential-already-in-use') {
                  return m.auth.signInWithCredential(state.auth, cred).then(finish);
                }
                throw e;
              });
            }
            return finish();
          });
        }
      } catch (e) { /* köprü yoksa web akışına düşülür */ }

      var preferRedirect = false;
      try {
        preferRedirect = (typeof window !== 'undefined' && window.matchMedia
          && window.matchMedia('(pointer: coarse)').matches)
          || /Android|iPhone|iPad|iPod|Mobile/i.test((typeof navigator !== 'undefined' && navigator.userAgent) || '');
      } catch (e) { preferRedirect = false; }
      if (preferRedirect && m.auth.signInWithRedirect) {
        if (!user) return redirectGoogle(null);
        if (user.isAnonymous) return redirectGoogle(user);
        return finish();
      }

      if (!user) {
        return withPopupTimeout(m.auth.signInWithPopup(state.auth, provider)).then(finish).catch(function (e) {
          if (shouldUseRedirect(e)) return redirectGoogle(null);
          throw e;
        });
      }
      if (!user.isAnonymous) return finish();

      return withPopupTimeout(m.auth.linkWithPopup(user, provider)).then(finish).catch(function (e) {
        // Google hesabı zaten başka bir UID ile kayıtlıysa mevcut hesaba geçilir.
        if (e && e.code === 'auth/credential-already-in-use') {
          return withPopupTimeout(m.auth.signInWithPopup(state.auth, provider)).then(finish).catch(function (e2) {
            if (shouldUseRedirect(e2)) return redirectGoogle(null);
            throw e2;
          });
        }
        if (shouldUseRedirect(e)) return redirectGoogle(user);
        throw e;
      });
    });
  }

  /* Google adı varsa onu, yoksa yerel profil adını users belgesine yazar. */
  function syncProfileName(user) {
    if (!user || !state.ready) return Promise.resolve(false);
    var m = state.m;
    var name = nameFromUser(user);
    var ref = m.fs.doc(state.db, 'users', user.uid);
    return m.fs.getDoc(ref).then(function (snap) {
      if (!snap.exists()) return false; // ensureUserDoc zaten oluşturdu
      if (cleanName((snap.data() || {}).name) === name) return false;
      return m.fs.setDoc(ref, {
        name: name,
        nameLower: name.toLocaleLowerCase('tr-TR'),
        updatedAt: m.fs.serverTimestamp()
      }, { merge: true }).then(function () { return true; });
    }).then(function (changed) {
      var hook = global.CengoraFirebase && global.CengoraFirebase.onGoogleName;
      if (typeof hook === 'function') {
        try { hook(name); } catch (e) { /* yoksay */ }
      }
      return changed;
    }).catch(function () { return false; });
  }

  function updateProfileName(name) {
    if (!state.ready || !state.auth.currentUser) return Promise.resolve(false);
    var m = state.m;
    var ref = m.fs.doc(state.db, 'users', state.auth.currentUser.uid);
    var displayName = cleanName(name);
    return m.fs.setDoc(ref, {
      name: displayName,
      nameLower: displayName.toLocaleLowerCase('tr-TR'),
      updatedAt: m.fs.serverTimestamp()
    }, { merge: true }).then(function () { return true; }).catch(function () { return false; });
  }

  function signOut() {
    return init().then(function (ok) {
      if (!ok) return null;
      return state.m.auth.signOut(state.auth);
    });
  }

  function deleteUserData(user) {
    var m = state.m;
    var uid = user.uid;
    var jobs = [];
    jobs.push(m.fs.getDoc(m.fs.doc(state.db, 'users', uid)).then(function (snap) {
      return snap.exists() ? [snap.ref] : [];
    }));
    jobs.push(m.fs.getDoc(m.fs.doc(state.db, 'leaderboard', uid)).then(function (snap) {
      return snap.exists() ? [snap.ref] : [];
    }));
    [
      ['gameResults', 'uid'],
      ['matches', 'hostUid'],
      ['matches', 'guestUid'],
      ['invites', 'fromUid'],
      ['invites', 'toUid']
    ].forEach(function (pair) {
      var q = m.fs.query(
        m.fs.collection(state.db, pair[0]),
        m.fs.where(pair[1], '==', uid)
      );
      jobs.push(m.fs.getDocs(q).then(function (snap) {
        return snap.docs.map(function (d) { return d.ref; });
      }));
    });
    return Promise.all(jobs).then(function (groups) {
      var seen = {};
      var refs = [];
      groups.flat().forEach(function (ref) {
        if (!seen[ref.path]) { seen[ref.path] = true; refs.push(ref); }
      });
      var chain = Promise.resolve();
      for (var i = 0; i < refs.length; i += 400) {
        (function (chunk) {
          chain = chain.then(function () {
            var batch = m.fs.writeBatch(state.db);
            chunk.forEach(function (ref) { batch.delete(ref); });
            return batch.commit();
          });
        })(refs.slice(i, i + 400));
      }
      return chain;
    });
  }

  function deleteAccount() {
    return init().then(function (ok) {
      if (!ok) return false;
      var m = state.m;
      var user = state.auth.currentUser;
      if (!user) return false;
      function tryDeleteCurrent() {
        var current = state.auth.currentUser;
        if (!current) return Promise.resolve(false);
        return deleteUserData(current).then(function () {
          return current.delete();
        }).then(function () { return true; });
      }
      return tryDeleteCurrent().catch(function (e) {
        if (e && e.code === 'auth/requires-recent-login' && m.auth.reauthenticateWithPopup) {
          var provider = new m.auth.GoogleAuthProvider();
          return m.auth.reauthenticateWithPopup(user, provider).then(tryDeleteCurrent);
        }
        throw e;
      });
    });
  }

  function reportClue(payload) {
    return init().then(function (ok) {
      if (!ok) throw new Error('Firebase hazır değil.');
      var m = state.m;
      var user = state.auth.currentUser;
      if (!user) throw new Error('Oturum hazır değil.');
      var allowed = ['yanlis-cevap', 'alakasiz-ipucu', 'yazim', 'tekrar'];
      var reason = String((payload && payload.reason) || 'alakasiz-ipucu');
      if (allowed.indexOf(reason) < 0) reason = 'alakasiz-ipucu';
      var wordId = String((payload && payload.wordId) || '').slice(0, 64);
      var clue = String((payload && payload.clue) || '').slice(0, 200);
      var answer = String((payload && payload.answer) || '').slice(0, 32);
      var note = String((payload && payload.note) || '').slice(0, 120);
      var seed = user.uid + '|' + wordId + '|' + clue + '|' + reason;
      var h = 2166136261;
      for (var i = 0; i < seed.length; i++) {
        h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
      }
      var docId = user.uid + '_' + (h >>> 0).toString(36);
      var ref = m.fs.doc(state.db, 'clueReports', docId);
      return m.fs.getDoc(ref).then(function (snap) {
        if (snap.exists()) return { duplicate: true };
        return m.fs.setDoc(ref, {
          uid: user.uid,
          wordId: wordId,
          answer: answer,
          clue: clue,
          reason: reason,
          note: note,
          createdAt: m.fs.serverTimestamp()
        }).then(function () { return { duplicate: false }; });
      });
    });
  }

  /* Faz 0 ölçüm: ham olayları events koleksiyonuna toplu yazar.
     Belge kimliği cihaz+sıra+zamandan türetilir; tekrar gönderim aynı
     belgeyi ezer. Alanlar beyaz listeden geçer, kişisel veri yok. */
  function logEvents(events) {
    return init().then(function (ok) {
      if (!ok) throw new Error('Firebase hazır değil.');
      var m = state.m;
      var names = ['app_open', 'game_start', 'game_complete', 'game_abandon', 'clue_report', 'rewarded_ad', 'push_permission', 'push_token', 'push_open'];
      var numFields = ['ts', 'seq', 'sureSn', 'gecenSureSn', 'puan', 'rakipPuani', 'ipucuSayisi', 'hamleSayisi', 'tamamlananKelime', 'toplamKelime', 'gunlukSayac', 'geriDonenGun', 'seviye'];
      var strFields = ['sessionId', 'deviceId', 'platform', 'appVersion', 'gameId', 'mod', 'sonuc', 'tetik', 'neden', 'odul', 'islem', 'tur'];
      var boolFields = ['ilkAcilis', 'zatenVarMi', 'granted'];
      var list = (Array.isArray(events) ? events : []).slice(0, 500);
      var docs = [];
      list.forEach(function (ev) {
        if (!ev || names.indexOf(ev.event) < 0) return;
        var data = { event: ev.event, createdAt: m.fs.serverTimestamp() };
        numFields.forEach(function (f) {
          var v = ev[f];
          if (typeof v === 'number' && isFinite(v)) data[f] = Math.trunc(v);
        });
        if (typeof data.ts !== 'number' || typeof data.seq !== 'number') return;
        strFields.forEach(function (f) {
          var v = ev[f];
          if (typeof v === 'string' && v) data[f] = v.slice(0, 48);
        });
        if (!data.deviceId) return;
        boolFields.forEach(function (f) {
          if (typeof ev[f] === 'boolean') data[f] = ev[f];
        });
        var seed = data.deviceId + '|' + data.seq + '|' + data.ts + '|' + data.event;
        var h = 2166136261;
        for (var i = 0; i < seed.length; i++) { h = Math.imul(h ^ seed.charCodeAt(i), 16777619); }
        docs.push({ id: data.deviceId.slice(0, 8) + '_' + (h >>> 0).toString(36), data: data });
      });
      if (!docs.length) return { sent: 0 };
      var chain = Promise.resolve();
      for (var s = 0; s < docs.length; s += 100) {
        (function (chunk) {
          chain = chain.then(function () {
            var batch = m.fs.writeBatch(state.db);
            chunk.forEach(function (d) {
              batch.set(m.fs.doc(state.db, 'events', d.id), d.data);
            });
            return batch.commit();
          });
        })(docs.slice(s, s + 100));
      }
      return chain.then(function () { return { sent: docs.length }; });
    });
  }

  /* Push tokenı + günlük kaydı: users/{uid} belgesine sahip yazar.
     Alanlar rules'ta changedOnly listesinde tanımlı. */
  function updateUserFields(fields) {
    return init().then(function (ok) {
      if (!ok) return false;
      var m = state.m;
      var user = state.auth.currentUser;
      if (!user) return false;
      return m.fs.updateDoc(m.fs.doc(state.db, 'users', user.uid), fields)
        .then(function () { return true; })
        .catch(function (e) {
          console.warn('[CengoraFirebase] Kullanıcı alanı yazılamadı:', e && e.message);
          return false;
        });
    });
  }
  function savePushToken(token) {
    var t = String(token || '').slice(0, 512);
    if (!t) return Promise.resolve(false);
    return updateUserFields({ fcmToken: t });
  }
  function clearPushToken() { return updateUserFields({ fcmToken: null }); }
  function saveDailyRecord(lastDailyDate, streakCount) {
    return updateUserFields({
      lastDailyDate: String(lastDailyDate || '').slice(0, 10),
      streakCount: Math.max(0, Math.trunc(Number(streakCount) || 0))
    });
  }

  /* Misafirken yazılan sonuçları Google bağlantısından sonra görünür yapar.
    UID değişmediği için veri taşınmaz; yalnızca public bayrağı çevrilir ve
    en yüksek skor leaderboard koleksiyonuna kopyalanır. */
  function promoteGuestScores() {
    if (!state.ready) return Promise.resolve(false);
    var m = state.m;
    var user = state.auth.currentUser;
    if (!user || user.isAnonymous || !user.emailVerified) return Promise.resolve(false);

    var q = m.fs.query(
      m.fs.collection(state.db, 'gameResults'),
      m.fs.where('uid', '==', user.uid),
      m.fs.where('public', '==', false)
    );

    return m.fs.getDocs(q).then(function (snap) {
      if (snap.empty) return false;
      var best = null;
      snap.docs.forEach(function (d) {
        var data = d.data();
        var score = Number(data.score) || 0;
        if (!best || score > best.score) {
          best = { score: score, level: Number(data.level) || 1, puzzleCount: Number(data.puzzleCount) || 0 };
        }
      });

      var batch = m.fs.writeBatch(state.db);
      snap.docs.forEach(function (d) { batch.update(d.ref, { public: true }); });

      var lbRef = m.fs.doc(state.db, 'leaderboard', user.uid);
      return m.fs.getDoc(lbRef).then(function (lbSnap) {
        if (!best) return;
        var existing = lbSnap.exists() ? lbSnap.data() || {} : {};
        var existingScore = Number(existing.score || 0);
        var keepExisting = lbSnap.exists() && existingScore >= best.score;
        batch.set(lbRef, {
          uid: user.uid,
          name: cleanName(existing.name || nameFromUser(user)),
          score: keepExisting ? existingScore : best.score,
          level: keepExisting ? (Number(existing.level) || best.level) : best.level,
          puzzleCount: keepExisting ? (Number(existing.puzzleCount) || best.puzzleCount) : best.puzzleCount,
          updatedAt: m.fs.serverTimestamp()
        }, { merge: true });
      }).then(function () {
        return batch.commit();
      }).then(function () { return true; });
    }).catch(function (e) {
      console.warn('[CengoraFirebase] Misafir skorları görünürleştirilemedi:', e && e.message);
      return false;
    });
  }

  function submitScore(entry) {
    return init().then(function (ok) {
      if (!ok) return false;
      var m = state.m;
      var user = state.auth.currentUser;
      if (!user) return false;

      var score = Math.max(0, Math.min(MAX_SCORE, Math.round(Number(entry.score) || 0)));
      var matchId = String(entry.matchId || 'local_' + Date.now().toString(36));
      var resultId = user.uid + '_' + matchId.replace(/[^A-Za-z0-9_-]/g, '_');
      var verified = !!user.emailVerified;
      var resultRef = m.fs.doc(state.db, 'gameResults', resultId);
      var lbRef = m.fs.doc(state.db, 'leaderboard', user.uid);

      /* resultRef okunmaz: belge henüz yokken rules içindeki resource.data null
         olduğu için get permission-denied verir. Aynı maçın ikinci gönderimi,
         kuralların update işlemini reddetmesiyle zaten engellenir. */
      return m.fs.getDoc(lbRef).then(function (lbSnap) {
        var batch = m.fs.writeBatch(state.db);
        batch.set(resultRef, {
          uid: user.uid,
          matchId: matchId,
          score: score,
          opponentScore: Math.max(0, Math.round(Number(entry.opponentScore) || 0)),
          result: String(entry.result || (verified ? 'win' : 'loss')),
          level: Math.max(1, Math.round(Number(entry.level) || 1)),
          puzzleCount: Math.max(0, Math.round(Number(entry.puzzleCount) || 0)),
          public: verified,
          createdAt: m.fs.serverTimestamp()
        });

        var oldData = lbSnap.exists() ? lbSnap.data() || {} : {};
        var oldScore = lbSnap.exists() ? Number(oldData.score || 0) : -1;
        if (verified) {
          var entryName = cleanName(entry && entry.playerName);
          var oldName = cleanName(oldData.name);
          var displayName = (entryName && entryName !== 'SEN' && entryName !== 'OYUNCU')
            ? entryName
            : ((oldName && oldName !== 'OYUNCU') ? oldName : nameFromUser(user));
          batch.set(lbRef, {
            uid: user.uid,
            name: displayName,
            score: Math.max(oldScore, score),
            level: Math.max(1, Math.round(Number(entry.level) || 1), Math.round(Number(oldData.level) || 1)),
            puzzleCount: Math.max(0, Math.round(Number(entry.puzzleCount) || 0), Math.round(Number(oldData.puzzleCount) || 0)),
            updatedAt: m.fs.serverTimestamp()
          }, { merge: true });
        }
        return batch.commit().then(function () { return true; });
      }).catch(function (e) {
        console.warn('[CengoraFirebase] Skor yazılamadı:', e && e.message);
        return false;
      });
    });
  }

  function rowsFromSnapshot(snap) {
    return snap.docs.map(function (d) {
      var data = d.data() || {};
      return {
        id: d.id,
        uid: data.uid || d.id,
        playerName: cleanName(data.name || 'OYUNCU'),
        score: Number(data.score) || 0,
        level: Number(data.level) || 1,
        puzzleCount: Number(data.puzzleCount) || 0,
        createdAt: data.updatedAt || null
      };
    });
  }

  function hydrateNames(rows) {
    if (!rows.length || !state.ready) return Promise.resolve(rows);
    var m = state.m;
    var ids = rows.map(function (r) { return r.uid; }).filter(function (v, i, a) { return a.indexOf(v) === i; });
    return Promise.all(ids.map(function (uid) {
      return m.fs.getDoc(m.fs.doc(state.db, 'users', uid)).then(function (snap) {
        return { uid: uid, name: snap.exists() ? cleanName((snap.data() || {}).name || 'OYUNCU') : null };
      }).catch(function () { return { uid: uid, name: null }; });
    })).then(function (pairs) {
      var names = {};
      pairs.forEach(function (p) { if (p.name && p.name !== 'OYUNCU') names[p.uid] = p.name; });
      return rows.map(function (r) {
        r.playerName = names[r.uid] || r.playerName || 'OYUNCU';
        return r;
      });
    });
  }

  function leaderboardQuery() {
    var m = state.m;
    return m.fs.query(
      m.fs.collection(state.db, 'leaderboard'),
      m.fs.orderBy('score', 'desc'),
      m.fs.limit(5)
    );
  }

  function fetchTop5() {
    return init().then(function (ok) {
      if (!ok) return [];
      return state.m.fs.getDocs(leaderboardQuery()).then(rowsFromSnapshot).then(hydrateNames);
    }).catch(function (e) {
      console.warn('[CengoraFirebase] Liderlik okunamadı:', e && e.message);
      throw e;
    });
  }

  function subscribeTop5(callback) {
    if (typeof callback !== 'function') return function () {};
    var generation = 0;
    var stopped = false;
    var unsubscribe = function () {};

    init().then(function (ok) {
      if (!ok || stopped) return;
      var m = state.m;
      unsubscribe = m.fs.onSnapshot(leaderboardQuery(), function (snap) {
        var my = ++generation;
        var rows = rowsFromSnapshot(snap);
        hydrateNames(rows).then(function (full) {
          if (!stopped && my === generation) callback(full);
        });
      }, function () {
        if (!stopped) callback([]);
      });
    });

    return function () {
      stopped = true;
      generation++;
      unsubscribe();
    };
  }

  /* ---------- Arkadaş maçı (Firestore matches/{kod}) ---------- */

  function normalizeCode(code) {
    return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  }

  function makeMatchCode() {
    var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // karışan 0/O ve 1/I yok
    var bytes = new Uint8Array(6);
    if (global.crypto && global.crypto.getRandomValues) {
      global.crypto.getRandomValues(bytes);
    } else {
      for (var i = 0; i < 6; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    var code = '';
    for (var j = 0; j < 6; j++) code += chars[bytes[j] % chars.length];
    return code;
  }

  function matchAdapter() {
    if (!state.ready || !state.db || !state.m || !state.auth) return null;
    var m = state.m;

    function userOrThrow() {
      var u = state.auth.currentUser;
      if (!u) throw new Error('Oturum hazır değil; lütfen bekleyin.');
      return u;
    }

    function docRef(code) {
      return m.fs.doc(state.db, 'matches', normalizeCode(code));
    }

    function readData(id, d) {
      d = d || {};
      return {
        code: id,
        hostUid: d.hostUid || null,
        guestUid: d.guestUid || null,
        status: d.status || 'waiting',
        state: d.state || null,
        turn: d.turn || 'host',
        version: Number(d.version) || 0,
        lastWriter: d.lastWriter || null
      };
    }

    return {
      create: function (matchState) {
        var u = userOrThrow();
        var code = makeMatchCode();
        return m.fs.setDoc(docRef(code), {
          code: code,
          hostUid: u.uid,
          guestUid: null,
          status: 'waiting',
          state: matchState,
          turn: 'host',
          version: 0,
          lastWriter: u.uid,
          createdAt: m.fs.serverTimestamp(),
          updatedAt: m.fs.serverTimestamp()
        }).then(function () { return code; });
      },

      join: function (code) {
        var u = userOrThrow();
        var ref = docRef(code);
        return m.fs.runTransaction(state.db, function (tx) {
          return tx.get(ref).then(function (snap) {
            if (!snap.exists()) throw new Error('Davet kodu bulunamadı.');
            var d = snap.data() || {};
            if (d.guestUid) throw new Error('Bu oda dolu.');
            if (d.hostUid === u.uid) throw new Error('Kendi odana katılamazsın.');
            var nextVersion = (Number(d.version) || 0) + 1;
            tx.update(ref, {
              guestUid: u.uid,
              status: 'active',
              turn: d.turn || 'host',
              version: nextVersion,
              lastWriter: u.uid,
              updatedAt: m.fs.serverTimestamp()
            });
            return {
              code: snap.id,
              hostUid: d.hostUid || null,
              guestUid: u.uid,
              status: 'active',
              state: d.state || null,
              turn: d.turn || 'host',
              version: nextVersion,
              lastWriter: u.uid
            };
          });
        });
      },

      subscribe: function (code, cb) {
        return m.fs.onSnapshot(docRef(code), function (snap) {
          cb(snap.exists() ? readData(snap.id, snap.data()) : null);
        }, function (err) {
          console.warn('[CengoraFirebase] Maç dinleyicisi hatası:', err && err.message);
          cb(null, err);
        });
      },

      commit: function (code, matchState, turn) {
        var u = userOrThrow();
        var ref = docRef(code);
        return m.fs.runTransaction(state.db, function (tx) {
          return tx.get(ref).then(function (snap) {
            if (!snap.exists()) throw new Error('Maç bulunamadı.');
            var d = snap.data() || {};
            var nextVersion = (Number(d.version) || 0) + 1;
            tx.update(ref, {
              state: matchState,
              turn: turn === 'guest' ? 'guest' : 'host',
              version: nextVersion,
              lastWriter: u.uid,
              updatedAt: m.fs.serverTimestamp()
            });
            return nextVersion;
          });
        });
      },

      delete: function (code) {
        userOrThrow();
        return m.fs.deleteDoc(docRef(code)).then(function () { return true; });
      }
    };
  }

  /* ---------- Kişisel sonuçlar, davetler ve gerçek oyuncu eşleştirme ----------
     Spark planında Cloud Functions yok; tüm sorgular doğrudan Firestore
     kurallarıyla sınırlandırılır. Oyuncu adı yalnızca users/{uid} içinde tutulur. */

  function fetchMyBest() {
    return init().then(function (ok) {
      if (!ok || !state.auth || !state.auth.currentUser) return null;
      var m = state.m;
      var q = m.fs.query(
        m.fs.collection(state.db, 'gameResults'),
        m.fs.where('uid', '==', state.auth.currentUser.uid)
      );
      return m.fs.getDocs(q).then(function (snap) {
        var best = null;
        snap.forEach(function (d) {
          var score = Number((d.data() || {}).score) || 0;
          if (best === null || score > best) best = score;
        });
        return best;
      }).catch(function () { return null; });
    });
  }

  /* status == 'waiting' ve guestUid == null odaları okumak mevcut kurallarda
     açıktır. Kendi odamızı ve dolu odaları ayıklarız; eşleşme istemcide yapılır. */
  function listWaitingMatches() {
    return init().then(function (ok) {
      if (!ok || !state.auth || !state.auth.currentUser) return [];
      var me = state.auth.currentUser.uid;
      var m = state.m;
      var q = m.fs.query(
        m.fs.collection(state.db, 'matches'),
        m.fs.where('status', '==', 'waiting'),
        m.fs.where('guestUid', '==', null)
      );
      return m.fs.getDocs(q).then(function (snap) {
        var rows = [];
        snap.forEach(function (d) {
          var data = d.data() || {};
          if (data.guestUid || data.hostUid === me) return;
          var createdAtMs = 0;
          if (data.createdAt && data.createdAt.toDate) {
            try { createdAtMs = data.createdAt.toDate().getTime(); } catch (e) { createdAtMs = 0; }
          }
          rows.push({ code: d.id, hostUid: data.hostUid || null, hostName: 'OYUNCU', createdAt: createdAtMs });
        });
        return rows;
      }).then(function (rows) {
        return Promise.all(rows.map(function (r) {
          if (!r.hostUid) return Promise.resolve(r);
          return m.fs.getDoc(m.fs.doc(state.db, 'users', r.hostUid)).then(function (u) {
            if (u.exists()) r.hostName = cleanName((u.data() || {}).name);
            return r;
          }).catch(function () { return r; });
        }));
      }).catch(function () { return []; });
    });
  }

  function findUserByName(name) {
    if (!state.ready) return Promise.resolve(null);
    var m = state.m;
    var needle = cleanName(name).toLocaleLowerCase('tr-TR');
    var q = m.fs.query(
      m.fs.collection(state.db, 'users'),
      m.fs.where('nameLower', '==', needle)
    );
    return m.fs.getDocs(q).then(function (snap) {
      if (snap.empty) return null;
      var d = snap.docs[0];
      var data = d.data() || {};
      return { uid: d.id, name: cleanName(data.name) };
    }).catch(function () { return null; });
  }

  /* Davet ömrü: 24 saati geçen bekleyen davetler listeden düşer ve
     fırsat bulanınca silinir (istemci tarafında tembel temizlik;
     silme kuralı davet taraflarına izin veriyor). */
  var INVITE_TTL_MS = 24 * 60 * 60 * 1000;
  function isInviteExpired(createdAtMs, nowMs) {
    if (typeof createdAtMs !== 'number' || !isFinite(createdAtMs)) return false;
    return (nowMs || Date.now()) - createdAtMs > INVITE_TTL_MS;
  }

  function sendInvite(name, code, toUid) {
    return init().then(function (ok) {
      if (!ok) throw new Error('Firebase hazır değil.');
      var from = state.auth && state.auth.currentUser;
      if (!from) throw new Error('Oturum hazır değil.');
      var m = state.m;
      var normalizedCode = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
      if (normalizedCode.length !== 6) throw new Error('Geçersiz davet kodu.');
      var target = toUid
        ? m.fs.getDoc(m.fs.doc(state.db, 'users', toUid)).then(function (u) {
            return u.exists()
              ? { uid: u.id, name: cleanName((u.data() || {}).name) } : null;
          })
        : findUserByName(name);
      return target.then(function (to) {
        if (!to) throw new Error('Bu adla bir oyuncu bulunamadı.');
        if (to.uid === from.uid) throw new Error('Kendini davet edemezsin.');
        var id = from.uid + '_' + Date.now().toString(36) + '_' +
          Math.random().toString(36).slice(2, 7);
        return m.fs.setDoc(m.fs.doc(state.db, 'invites', id), {
          fromUid: from.uid,
          fromName: nameFromUser(from),
          toUid: to.uid,
          toName: to.name,
          code: normalizedCode,
          status: 'pending',
          createdAt: m.fs.serverTimestamp()
        }).then(function () { return { id: id, to: to, code: normalizedCode }; });
      });
    });
  }

  function subscribeMyInvites(callback) {
    if (typeof callback !== 'function') return function () {};
    var stopped = false;
    var unsubscribe = function () {};
    init().then(function (ok) {
      if (!ok || stopped || !state.auth || !state.auth.currentUser) return;
      var m = state.m;
      var q = m.fs.query(
        m.fs.collection(state.db, 'invites'),
        m.fs.where('toUid', '==', state.auth.currentUser.uid),
        m.fs.where('status', '==', 'pending')
      );
      unsubscribe = m.fs.onSnapshot(q, function (snap) {
        var nowMs = Date.now();
        var fresh = [];
        snap.forEach(function (d) {
          var data = d.data() || {};
          var createdAtMs = data.createdAt && typeof data.createdAt.toMillis === 'function'
            ? data.createdAt.toMillis() : null;
          if (isInviteExpired(createdAtMs, nowMs)) {
            m.fs.deleteDoc(m.fs.doc(state.db, 'invites', d.id)).catch(function () {});
            return;
          }
          fresh.push({
            id: d.id,
            code: String(data.code || ''),
            fromName: cleanName(data.fromName),
            fromUid: data.fromUid || null,
            createdAtMs: createdAtMs
          });
        });
        callback(fresh);
      }, function () { callback([]); });
    });
    return function () { stopped = true; unsubscribe(); };
  }

  function acceptInvite(id) {
    return init().then(function (ok) {
      if (!ok || !state.auth || !state.auth.currentUser) throw new Error('Oturum hazır değil.');
      var m = state.m;
      return m.fs.updateDoc(m.fs.doc(state.db, 'invites', id), { status: 'accepted' });
    });
  }

  function installAdapter() {
    var lb = global.CengoraLeaderboard;
    if (lb && typeof lb.setAdapter === 'function') {
      lb.setAdapter({
        submitScore: submitScore,
        fetchTop5: fetchTop5,
        subscribeTop5: subscribeTop5
      });
    }
    var match = global.CengoraMatch;
    if (match && typeof match.setAdapter === 'function') {
      var adapter = matchAdapter();
      if (adapter) match.setAdapter(adapter);
    }
    return true;
  }

  global.CengoraFirebase = {
    SDK_VERSION: SDK_VERSION,
    isEnabled: isEnabled,
    init: init,
    status: status,
    onAuthChange: onAuthChange,
    signInAnonymously: signInAnonymously,
    linkGoogle: linkGoogle,
    signOut: signOut,
    deleteAccount: deleteAccount,
    reportClue: reportClue,
    logEvents: logEvents,
    isInviteExpired: isInviteExpired,
    savePushToken: savePushToken,
    clearPushToken: clearPushToken,
    saveDailyRecord: saveDailyRecord,
    updateProfileName: updateProfileName,
    submitScore: submitScore,
    fetchTop5: fetchTop5,
    subscribeTop5: subscribeTop5,
    fetchMyBest: fetchMyBest,
    listWaitingMatches: listWaitingMatches,
    findUserByName: findUserByName,
    sendInvite: sendInvite,
    subscribeMyInvites: subscribeMyInvites,
    acceptInvite: acceptInvite,
    onGoogleName: null
  };

  // inline script'ler yüklendikten sonra adapter'ı tak.
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
  window.addEventListener('load', function () {
    if (state.ready) installAdapter();
  });
})(window);
