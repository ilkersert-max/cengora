/* Çengora arkadaş maçı veri katmanı (facade).
   - Firebase yüklenmezse sessizce no-op adapter kalır; oyun diğer modlarda çalışır.
   - Gerçek Firestore adapter'ı firebase-service.js tarafından takılır.
   - Maç belgesi: matches/{6 haneli davet kodu}. */
(function (global) {
  'use strict';

  var bos = {
    create: function () { return Promise.reject(new Error('Firebase hazır değil.')); },
    join: function () { return Promise.reject(new Error('Firebase hazır değil.')); },
    subscribe: function () { return function () {}; },
    commit: function () { return Promise.reject(new Error('Firebase hazır değil.')); },
    delete: function () { return Promise.reject(new Error('Firebase hazır değil.')); }
  };
  var adapter = bos;

  function setAdapter(next) {
    adapter = (next && typeof next.create === 'function'
      && typeof next.join === 'function'
      && typeof next.subscribe === 'function'
      && typeof next.commit === 'function') ? next : bos;
  }

  global.CengoraMatch = {
    setAdapter: setAdapter,
    hazir: function () { return adapter !== bos; },
    create: function (state) { return adapter.create(state); },
    join: function (code) { return adapter.join(code); },
    subscribe: function (code, cb) { return adapter.subscribe(code, cb); },
    commit: function (code, state, turn) { return adapter.commit(code, state, turn); },
    delete: function (code) {
      return typeof adapter.delete === 'function'
        ? adapter.delete(code)
        : Promise.reject(new Error('Maç silme desteklenmiyor.'));
    }
  };
})(window);
