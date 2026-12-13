/* Çengora liderlik servisi — kalıcı depolama kullanmaz (localStorage YOK).
   Şu anki adapter yalnızca oturum belleğinde mock veri tutar; ana ekrandaki
   liderlik kartı hazırdır. Firebase/Firestore adapter'i setAdapter() ile takılır. */
(function (global) {
  'use strict';

  var CONFIG = {
    collection: 'leaderboard',
    limit: 5,
    orderField: 'score'
  };

  var memoryRows = [];

  function normalize(entry) {
    return {
      id: entry && entry.id ? String(entry.id) : 'lb_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
      playerName: String((entry && entry.playerName) || 'SEN').slice(0, 24),
      score: Number(entry && entry.score) || 0,
      level: Number(entry && entry.level) || 1,
      puzzleCount: Number(entry && entry.puzzleCount) || 0,
      // Skor yazımı için gerekli alanlar adapter'a aynen taşınır
      // (önceden burada düşürülüyor, misafir sonuçları 'loss' yazılıyordu).
      matchId: entry && entry.matchId ? String(entry.matchId).slice(0, 96) : '',
      opponentScore: Number(entry && entry.opponentScore) || 0,
      result: entry && entry.result ? String(entry.result).slice(0, 8) : '',
      createdAt: entry && entry.createdAt ? entry.createdAt : new Date().toISOString()
    };
  }

  function sortTop(rows) {
    return rows.slice().sort(function (a, b) {
      return b.score - a.score || String(a.createdAt).localeCompare(String(b.createdAt));
    }).slice(0, CONFIG.limit);
  }

  /* Oturum içi mock adapter. Firebase'e geçildiğinde bu nesnenin yerine
     aynı üç metodu uygulayan bir adapter verilir; oyun kodu değişmez. */
  var MockAdapter = {
    submitScore: function (entry) {
      memoryRows.push(normalize(entry));
      return Promise.resolve(true);
    },
    fetchTop5: function () {
      return Promise.resolve(sortTop(memoryRows));
    },
    subscribeTop5: function (callback) {
      if (typeof callback === 'function') callback(sortTop(memoryRows));
      return function () {};
    }
  };

  /* Firebase adapter'ı firebase-service.js içindedir; yapılandırma doluysa
     setAdapter() ile bu mock adapter'ın yerine takılır. Oyun kodu değişmez. */

  var adapter = MockAdapter;

  global.CengoraLeaderboard = {
    CONFIG: CONFIG,
    setAdapter: function (nextAdapter) {
      if (nextAdapter && typeof nextAdapter.submitScore === 'function'
        && typeof nextAdapter.fetchTop5 === 'function'
        && typeof nextAdapter.subscribeTop5 === 'function') {
        adapter = nextAdapter;
      }
    },
    submitScore: function (entry) {
      return adapter.submitScore(normalize(entry));
    },
    fetchTop5: function () {
      return adapter.fetchTop5();
    },
    subscribeTop5: function (callback) {
      return adapter.subscribeTop5(callback);
    }
  };
})(window);
