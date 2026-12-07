/* Çengora saf puanlama modülü.
 * Tarayıcı: window.CengoraScoring · Node: require('./scoring.js')
 * DOM, oyun state'i veya rastgelelik kullanmaz. Kurallar:
 *   A) doğru taş = harfPuani × H × nitelikliKelimeSayısı
 *      Nitelikli kelime: bu hamlede tamamlanan, önceden kilitli harfleri
 *      olan ya da bu hamledeki ardışık dizinin parçası olan kelimedir.
 *      Tek başına duran kesişim kelimesi çarpana girmez (en az 1 sayılır).
 *   B) tamamlanan cevap = harf puanları toplamı × tüm K çarpanları
 *   C) yanlış taş = -harfPuani
 *   İpucu: bedel -harfPuani, A puanı yok; kelime tamamlanırsa B verilir.
 * Negatif skora izin verilir; bu kural için ayrı bir sabit kullanılmaz.
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.CengoraScoring = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const LETTER_VALUES = Object.freeze({
    'A':1,'E':1,'İ':1,'K':1,'L':1,'M':2,'N':1,'R':1,'T':1,
    'I':2,'O':2,'S':2,'U':2,
    'B':3,'D':3,'Ü':3,'Y':3,
    'C':4,'Ç':4,'Ş':4,'Z':4,
    'G':5,'H':5,'P':5,
    'F':7,'Ö':7,'V':7,
    'Ğ':8,
    'J':10
  });
  const RACK_SIZE = 5;
  const BINGO_BONUS = 0;
  const WRONG_PENALTY_MODE = 'LETTER_VALUE';
  const BONUS_TYPES = Object.freeze({
    H2: 'letter', H3: 'letter', K2: 'word', K3: 'word'
  });

  function trUpper(s) {
    return (s || '').toLocaleUpperCase('tr-TR');
  }

  const cellKey = (r, c) => `${r},${c}`;

  function harfPuani(harf) {
    return LETTER_VALUES[trUpper(harf)] ?? 0;
  }

  function getMultiplierFactor(mult, kind) {
    if (!mult || BONUS_TYPES[mult] !== kind) return 1;
    return mult.endsWith('3') ? 3 : 2;
  }

  /* SAF PUANLAMA: DOM ve oyun state'ine dokunmaz.
     board = { cells: {'r,c': hucre}, words: [kelime, ...] }
     attemptedTiles = [{ cell: hucre | {r,c}, letter: harf }, ...]
     options = { hinted: ['r,c', ...] }  // ipucuyla açılan hücreler
     Sonuç = { total, tiles: [{cell, letter, correct, points, hinted?}],
               completedWords: [{word, clue, score}] }
     A) doğru taş = harfPuani × H × nitelikliKelimeSayısı
     B) tamamlanan cevap = tüm harflerin normal puanı × tüm K çarpanları
     C) yanlış taş = -harfPuani (bonus ve kesişim çarpanı yok)
     İpucu hücresi: points = -harfPuani, A yok; B normal hesaplanır. */
  function scoreMove(board, attemptedTiles, options) {
    const cells = (board && board.cells) || {};
    const words = (board && board.words) || [];
    const hintKeys = new Set(((options && options.hinted) || []).map(k => String(k)));
    const seen = new Set();
    const attempts = [];

    (attemptedTiles || []).forEach(item => {
      if (!item) return;
      const ref = item.cell;
      let cell = null;
      if (typeof ref === 'string') cell = cells[ref] || null;
      else if (ref && Number.isInteger(ref.r) && Number.isInteger(ref.c)) {
        cell = cells[cellKey(ref.r, ref.c)] || null;
      }
      if (!cell) return;
      const key = cellKey(cell.r, cell.c);
      if (seen.has(key)) return;          // aynı yerleştirme iki kez puanlanmaz
      seen.add(key);
      const letter = trUpper(item.letter);
      attempts.push({
        cell, letter, key,
        correct: !!cell.expected && letter === trUpper(cell.expected),
        hinted: hintKeys.has(key)
      });
    });

    const attemptByKey = new Map(attempts.map(a => [a.key, a]));

    function wordCoords(w) {
      const ans = trUpper(w.answer || '');
      return ans.split('').map((_, i) => ({
        r: w.startRow + (w.direction === 'down' ? i : 0),
        c: w.startCol + (w.direction === 'across' ? i : 0),
        i
      }));
    }

    function isFilled(p) {
      const attempt = attemptByKey.get(cellKey(p.r, p.c));
      if (attempt && attempt.correct) return true;
      const cell = cells[cellKey(p.r, p.c)];
      return !!(cell && cell.locked && cell.placedChar);
    }

    function wordsThroughCell(cell) {
      if (Array.isArray(cell.words) && cell.words.length) {
        const seen = new Set();
        const list = [];
        cell.words.filter(Boolean).forEach(w => {
          const id = w.id || w;
          if (seen.has(id)) return;
          seen.add(id);
          list.push(w);
        });
        return list;
      }
      const key = cellKey(cell.r, cell.c);
      return words.filter(w => wordCoords(w).some(p => cellKey(p.r, p.c) === key));
    }

    function wordQualifies(w, attempt) {
      const all = wordCoords(w);
      if (!all.length) return false;
      const playable = Array.isArray(w.playable)
        ? all.filter(p => w.playable.includes(p.i))
        : all;
      if (!playable.length) return false;
      // Bu hamlede tamamlanıyor mu?
      if (playable.every(isFilled)) return true;
      // Önceden kilitli (başlanmış) harf var mı?
      if (playable.some(p => {
        const c = cells[cellKey(p.r, p.c)];
        return !!(c && c.locked && c.placedChar);
      })) return true;
      // Bu hamledeki ardışık dizinin parçası mı? (komşu doğru denemeler)
      const idx = all.findIndex(p => p.r === attempt.cell.r && p.c === attempt.cell.c);
      if (idx < 0) return false;
      const hasCorrectAttempt = j => {
        if (j < 0 || j >= all.length) return false;
        const at = attemptByKey.get(cellKey(all[j].r, all[j].c));
        return !!(at && at.correct);
      };
      return hasCorrectAttempt(idx - 1) || hasCorrectAttempt(idx + 1);
    }

    function qualifiedWordCount(attempt) {
      let n = 0;
      wordsThroughCell(attempt.cell).forEach(w => { if (wordQualifies(w, attempt)) n++; });
      return Math.max(1, n);
    }

    const tiles = attempts.map(a => {
      if (a.hinted) {
        return {
          cell: a.cell, letter: a.letter, correct: a.correct,
          points: -harfPuani(a.letter), hinted: true
        };
      }
      if (!a.correct) {
        const penalty = WRONG_PENALTY_MODE === 'LETTER_VALUE'
          ? -harfPuani(a.letter) : 0;
        return { cell: a.cell, letter: a.letter, correct: false, points: penalty };
      }
      const h = getMultiplierFactor(a.cell.multiplier, 'letter');
      return {
        cell: a.cell, letter: a.letter, correct: true,
        points: harfPuani(a.letter) * h * qualifiedWordCount(a)
      };
    });

    const completedWords = [];
    words.forEach(w => {
      if (!w || w.solved) return;
      const all = wordCoords(w);
      if (!all.length) return;
      const playable = Array.isArray(w.playable)
        ? all.filter(p => w.playable.includes(p.i))
        : all;
      if (!playable.length) return;
      if (!playable.every(isFilled)) return;
      if (!playable.some(p => {
        const a = attemptByKey.get(cellKey(p.r, p.c));
        return a && a.correct;
      })) return;

      const base = trUpper(w.answer || '').split('')
        .reduce((s, ch) => s + harfPuani(ch), 0);
      let wordMult = 1;
      all.forEach(p => {
        const cell = cells[cellKey(p.r, p.c)];
        if (cell) wordMult *= getMultiplierFactor(cell.multiplier, 'word');
      });
      completedWords.push({
        word: w,
        clue: String((w.clue && (w.clue.text || w.clue.altText)) || w.answer || 'Kelime'),
        score: base * wordMult
      });
    });

    const total = tiles.reduce((s, t) => s + t.points, 0)
      + completedWords.reduce((s, x) => s + x.score, 0)
      + BINGO_BONUS;
    return { total, tiles, completedWords };
  }

  function scoreBreakdown(result) {
    if (!result) return '';
    const parcalar = [];
    const arti = (result.tiles || []).filter(t => t.points > 0)
      .map(t => `${t.letter}${t.points}`);
    if (arti.length) parcalar.push('A:' + arti.join('+'));
    (result.completedWords || []).forEach(x => {
      parcalar.push(`B:${x.clue || 'kelime'}=${x.score}`);
    });
    const hint = (result.tiles || []).reduce(
      (s, t) => s + (t.hinted ? Math.min(0, t.points) : 0), 0);
    if (hint < 0) parcalar.push(`İpucu ${hint}`);
    const ceza = (result.tiles || []).reduce(
      (s, t) => s + (t.hinted ? 0 : Math.min(0, t.points)), 0);
    if (ceza < 0) parcalar.push(`ceza ${ceza}`);
    if (BINGO_BONUS > 0) parcalar.push(`bingo +${BINGO_BONUS}`);
    return parcalar.join(' • ');
  }

  return {
    LETTER_VALUES, RACK_SIZE, BINGO_BONUS, WRONG_PENALTY_MODE, BONUS_TYPES,
    trUpper, cellKey, harfPuani, getMultiplierFactor, scoreMove, scoreBreakdown
  };
});
