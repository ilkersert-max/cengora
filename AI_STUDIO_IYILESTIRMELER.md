# Çengora — Tüm İyileştirmeler Uygulama Dokümanı (AI Studio İçin)

> **Bu dokümantasyonun amacı:** Çengora’ya sonradan eklenen tüm görsel, UX ve
> sistem iyileştirmelerini, AI Studio’nun **koddan tahmin etmek zorunda
> kalmayacağı** kesinlikte tarif etmek. Her bölümde kesin değerler, buton
> etiketleri (görünen metin + `aria-label` + `title`), zamanlamalar ve
> davranış kuralları verilir. Son bölümdeki **Kabul Listesi** adım adım
> doğrulanabilir maddelerdir.
>
> Kaynak kod bu dokümandan üstündür: çelişki görürsen kodda aynı adlı
> fonksiyonu/sınıfı incele (her maddede referans verilmiştir).

---

## 0. Sert kurallar (önce bunları oku)

1. **Oyun mantığına dokunma.** Puanlama `scoring.js` içindedir (A+B sistemi,
   raf bonusu +10, taş-bitirme transferi). Görsel hiçbir değişiklik puanı,
   tur sırasını, botu veya eşleşmeyi değiştiremez.
2. **Element ID’leri ve onclick bağlantıları korunur.** Aşağıda ID’leri
   verilen hiçbir eleman yeniden adlandırılamaz.
3. **Yeni çalışma zamanı bağımlılığı yok.** Sayfa Lucide, Tone.js,
   canvas-confetti CDN’lerini kullanır; yenisi eklenmez. **PixiJS
   kullanılmaz** — puan balonları vanilla Canvas 2D’dir (bkz. Bölüm 5).
4. **Dil Türkçe.** Tüm arayüz metinleri doğru Türkçe karakterlerle
   (ç ğ ı ö ş ü İ) yazılır. Harf büyütmede `toLocaleUpperCase('tr-TR')`
   kullanılır, `toUpperCase()` kullanılmaz.
5. **Kodlu sözlük dosyaları elle düzenlenmez** (`cengora-dictionary.js`,
   `cengora-answers.js`, `cengora-images.js`). Sözlük değişikliği yereldeki
   editör kaynağından export ile yapılır (Bölüm 17).
6. Tek seferde büyük yeniden yazım yok; her madde ayrı doğrulanabilir.

## 1. Görsel sistem

### 1.1 Renk token’ları (`:root`)

| Token | Değer | Kullanım |
|---|---|---|
| `--navy` | `#14204F` | Ana lacivert |
| `--navy-deep` | `#1B1747` | Koyu lacivert |
| `--cream` | `#F6E7C1` | Krem (harf taşları) |
| `--gold` | `#FFC93C` | Altın (birincil vurgu) |
| `--orange` | `#FF9F1C` | Turuncu |
| `--ink` | `#2A1D0C` | Metin mürekkebi |
| `--h2` | `#3A7BFF` | H2 bonus karosu (mavi) |
| `--h3` | `#4CAF50` | H3 bonus karosu (yeşil) |
| `--k2` | `#E63946` | K2 bonus karosu (kırmızı) |
| `--k3` | `#FF9F1C` | K3 bonus karosu (turuncu) |
| `--opponent` | `#7C5CE0` | Rakip taşları (mor) |
| `--mute` | `#B9C3EE` | Soluk metin |

Bonus karo renkleri başka amaçla kullanılmaz. Onaylanan oyuncu taşları
**altın alt çizgi**, rakip taşları **mor** ile ayrışır. Normal metin
kontrastı ≥ 4.5:1.

### 1.2 Tipografi

- Gövde/ipucu/açıklama: **Noto Sans**. Logo-benzeri başlıklar, butonlar,
  skor/süre rakamları, taş harf/puanları: **Fredoka**. Nunito KULLANILMAZ.
- `lang="tr"` korunur; `text-transform: uppercase` yerine metin doğrudan
  büyük yazılır.

### 1.3 Buton dili (aksiyon çubuğu `.btn`)

- Dikey dizilim: simge üstte (19×19 SVG), etiket altta (`.btn-label`,
  0.52rem, ağırlık 800). **Etiketsiz simge butonu olmaz.**
- Taban: `min-height: 44px`, radius 10px, ağırlık 900, `:active` → 2px aşağı,
  `:disabled` → opacity 0.45 / pointer-events none.
- Varyantlar (hepsi 180° gradyan + 3px sert alt gölge):
  - `.primary` (Onayla): `#ffd54f → #f5b81c`, kenar `#fff3c4`, gölge `#b87d00`,
    metin `#132245`; etkin durumda altın parlama
    `0 0 12px rgba(245,184,28,.45)`; devre dışı opacity .55 + saturate(.75).
  - `.swap` (Yenile): `#475569 → #334155`, kenar `#94a3b8`, gölge `#1e293b`.
  - `.trade` (Takas): `#9333ea → #6b21a8`, kenar `#d8b4fe`, gölge `#4c1d95`
    (mor = takas/rakip dünyası).
  - `.pass` (Pas): `#334155 → #1e293b`, kenar `#64748b`.
  - `.hint` (İpucu): `#38a8ff → #1d82e0`, kenar `#7dd3fc`.
  - `.danger`: `#dc2626 → #991b1b` (hesap silme gibi yıkıcı eylemler).
- Sayaç rozetleri köşede: `.badge-cnt` (örn. Yenile: 2, Takas: 1).

### 1.4 Joker hapları (`.joker-pill`)

İçerik sırası: Lucide simge + kısa etiket (`.joker-label`) + maliyet/sayaç
(`.joker-cost`). Hedefleme durumunda `.targeting` → altın zemin + nabız
animasyonu (scale 1 → 1.06, 0.9s); azaltılmış harekette animasyon kapalı.

### 1.5 Harf taşı ve ızgara hücreleri

- Taş: krem-ahşap gradyan, kahverengi kenar, alt gölge; harf sol üst, küçük
  puan sağ alt. **Kilitlenen taşın puan yazısı fade-out olur** (harf temiz
  okunur; geçiş CSS transition).
- İpucu hücresi (`.cell.clue`): beyaz zemin, lacivert kenar, ortalı metin,
  `overflow-wrap: anywhere`, `hyphens: auto`, `text-wrap: balance`.
- İki soruluk hücre (`.cell.split-clue`): iki yarı (`split-half top/bottom`),
  arada 1.5px ayraç; her yarıda kendi oku.
- Çözülen ipucu: grileşir (opacity .54) + sağ üste ✓.

### 1.6 İpucu puntoları — dinamik sığdırma (KRİTİK, geçmişte hatalıydı)

İki katmanlı sistem; **ikisi de olmalı**:

1. **Uzunluk kovası** (`clueScaleFor(text)`, `--clue-scale` CSS değişkeni):
   ≤8 karakter → 1.0; ≤12 → 0.88; ≤18 → 0.75; üstü → 0.62.
   Punto = `clamp(7px, 1.8vw, 9.4px) × --read-scale × --clue-scale`.
   ⚠️ **Cascade tuzağı:** `.cell.clue` ve `.split-half` için sabit
   `font-size` kuralı YAZMA — satır 104–105’teki ölçekli kuralı ezer ve
   dinamik punto ölür. Her render yolunda setter çağrılır: normal hücre
   (`renderClueOnlyCell`), split yarılar ve segmentli ipucu
   (`buildSegmentedHint`).
2. **Piksel ölçümlü ikinci katman** (`shrinkClueCellsToFit`): render sonrası
   her ipucu hücresini/hücresini ölçer; `scrollHeight > clientHeight + 1`
   veya `scrollWidth > clientWidth + 1` ise puntuyu 0.5px adımlarla 5.5px
   tabanına kadar küçültür. `initGame` sonunda ve `fitBoard` içinde
   `requestAnimationFrame` ile çağrılır. Hücre görünür değilse (clientHeight
   0) atlar.

Ek görsel kırpma: hücre metni `clueForCell(text, limit)` ile kısaltılır —
normal hücre 18, split yarı 12, segment 11 karakter; taşan metin `…` ile
biter, tam metin soru bandı/panelinde görünür.

## 2. Buton envanteri (kesin liste)

### 2.1 Aksiyon çubuğu (`#btn-swap`, `#btn-trade`, `#btn-pass`, `#btn-hint`, `#btn-confirm`)

| ID | Lucide simge | Görünen etiket | aria-label | title | Rozet |
|---|---|---|---|---|---|
| `btn-swap` | `refresh-cw` | Yenile | Yenile | Torbadan Harf Değiştir | `#badge-swap` (başlangıç 2) |
| `btn-trade` | `arrow-left-right` | Takas | Kör Takas | Rakiple 2şer taş kör takas | `#badge-trade` (1) |
| `btn-pass` | `skip-forward` | Pas | Pas | Pas Geç | — |
| `btn-hint` | `sparkles` | İpucu | İpucu | Kelime İpucu Aç | — |
| `btn-confirm` | `check-circle-2` | Onayla | Onayla | Hamleyi Onayla | — |

### 2.2 Joker hapları (`#joker-bar`)

| ID | Lucide simge | Görünen etiket | Maliyet/Sayaç | aria-label | title |
|---|---|---|---|---|---|
| `btn-scan` | `scan-eye` | Tara | `-20` | Harf Tara | Harf Tara: seçili kelimenin harflerini rafta parlat (-20 puan) |
| `btn-gold` | `star` | Altın | `#badge-gold` (1) | Altın Joker | Altın Joker: seçilen boş kareye doğru harfi koy (maçta 1) |
| `btn-wordopen` | `sparkles` | Aç | `#badge-wordopen` (1) | Kelime Aç | Kelime Aç: seçili kelimenin kalan harflerini aç (maçta 1) |
| `btn-double` | `zap` | 2× Tur | `#badge-double` (1) | 2× Tur Kartı | 2× Tur Kartı: bu turun puanını ikiye katla (maçta 1) |
| `btn-shield` | `shield` | Kalkan | `#badge-shield` (1) | Hata Kalkanı | Hata Kalkanı: bu turda yanlış harf cezası yok (maçta 1) |

Kural: her joker maçta 1 kez (bedeli ayrıca ödenen ek Kelime Aç hariç,
Bölüm 9). Hak bitince hap devre dışı/sayaç 0 görünür.

### 2.3 Diğer kritik butonlar

| Eleman | Görünen metin | aria-label |
|---|---|---|
| `#clue-prev-btn` | ‹ | Önceki soru |
| `#clue-main-btn` (soru bandı) | soru metni | Sorunun tamamını göster |
| `#clue-next-btn` | › | Sonraki soru |
| `#board-reset-view` | ⤾ (yalnız zoom’dayken) | Yakınlaştırmayı sıfırla |
| Pas çubuğu `#btn-nomove-pass` | Pas Geç | (metinle aynı) |
| Biten oyun çubuğu | Yeni Bulmaca / Sonuca Dön / Ana Menü | metinle aynı |
| Maç sonu | Rövanş (arkadaş maçında) | — |
| Eşleşme `✕ Vazgeç` | ✕ Vazgeç | Aramayı bırak ve ana ekrana dön |
| Tam soru paneli | ⚑ Hatalı ipucu | Bu ipucunu hatalı bildir |

## 3. Erişilebilirlik ve dokunma hedefleri

- **Odak halkası:** `button:focus-visible, input:focus-visible,
  .rack-tile:focus-visible, .cell:focus-visible` →
  `outline: 3px solid #FFC93C; outline-offset: 2px;` (kesin değer).
- **Minimum dokunma yükseklikleri:** aksiyon butonları 44px; pas çubuğu,
  oyun-sonu ve ana CTA’lar 48px. Hiçbir tıklanabilir öğe 44px altında olmaz.
- **Klavye:** raftaki taşlar klavyeyle seçilebilir; aktif kare odaklanabilir.
- **Azaltılmış hareket** (`prefers-reduced-motion: reduce`): açılış
  animasyonu 2.2sn → 1sn; puan balonlarında yükselme/büyüme yok; joker
  nabzı kapalı.
- Okunabilirlik ayarları (Profil): **kontrast** (normal/yüksek) ve **harf
  aralığı** (sık/normal/geniş = `data-spacing`). Yazı boyutu ayarı YOKTUR
  (pinch zoom var; bkz. Bölüm 6). Ayarlar `html[data-contrast]` /
  `html[data-spacing]` öznitelikleriyle uygulanır.

## 4. Soru bandı, tam soru paneli, ortak panel

- Bant **tam genişlik, 2 satır**:
  1. satır: yön oku rozeti + `SAĞA`/`AŞAĞI` + harf sayısı + gerekiyorsa
     `n. ORTAK` bilgisi.
  2. satır: `‹` | soru metni | `›`.
- `‹` / `›` yalnızca **çözülmemiş** sorular arasında gezdirir.
- Banda dokunma veya ipucu karesine tıklama → **tam soru paneli**
  (`#clue-sheet`, aria-label “Sorunun tamamı”): soru metni, meta bilgi,
  kesişen harf bilgisi, ‹ Önceki / Tamam / Sonraki ›.
- İki kelimenin ortak hücresine dokununca **ortak paneli** (`#cross-panel`,
  aria-label “Ortak harf soruları”) iki soruyu birlikte açar.
- Panel içinde **⚑ Hatalı ipucu** düğmesi bulunur (Bölüm 10).

## 5. Puan balonları (Canvas FX — PixiJS DEĞİL)

- DOM balonu yok; tek tam-ekran `<canvas>` FX katmanı, rAF döngüsü,
  obje havuzu. Skor hesabı balonları **oluşturan koddan tamamen ayrıdır**;
  popup puanı değiştirmez, yalnızca gösterir.
- Tetik: hamle animasyonu bittiğinde gecikmeli (`pendingScoreDeltas` +
  zamanlayıcı, animasyon sonunda flush).
- Konum: etkilenen karelerin merkezlerinin ortalaması (`scorePopupAnchor`).
- Yaşam: **850ms**; yükselme **−44px** (easeOutCubic:
  `1-(1-t)^3`); büyüme: t<0.18 → %18’e kadar 0.92→1.18, t∈[0.18,0.38) →
  1.18→1.0; opaklık t<0.55 → 1, sonra doğrusal fade.
- Tipografi: miktar Fredoka 800, normal 24px / büyük 30px; etiket Noto Sans
  800 12px, en fazla 2 etiket + `…`.
- Renkler: negatif `#ff9a9a`; rakip `c4b5fd` (mor); büyük pozitif
  `#ffc93c`, normal pozitif `#ffe082`. Metin: `+N` / `−N` / `0`;
  büyük pozitifte sonuna 🔥.
- “Büyük” tanımı: `|miktar| ≥ 25` VEYA etikette `Raf bonusu|Kalan taşlar|
  Günün hedefi` geçmesi.
- **Birleştirme:** aynı oyuncu, |Δx|<64px, |Δy|<36px ve <500ms içindeki balon
  mevcut balona toplanır (miktar eklenir, etiket benzersizleştirilir, süre
  sıfırlanır).
- Net-sıfır hamle ve arkadaşın hamle puanları da balonla gösterilir
  (etiketler: `Arkadaş hamlesi`, `Puan`).

## 6. Pinch / pan zoom

- İki parmak pinch: ölçek **[1, 2.75]** arası; pan kaydırma; sınırlar
  clamp’lenir (`clampBoardView`).
- Çift dokunma/çift tıklama: zoom’luysa sıfırla, değilse **1.8×**.
- Zoom > 1.05 iken `#board-reset-view` (⤾) görünür; tıklama sıfırlar.
- İlk açılışta küçük pinch belirteci (`#pinch-hint`) görünür; bir kez
  görüldü mü `localStorage cengora_seen_pinch_hint_v1` ile kalıcı kapanır.
- Zoom bir **transform ölçeğidir**: hücre ve metin birlikte büyür. Bu
  yüzden hücre sığması scale=1’de sağlanmalıdır (Bölüm 1.6).

## 7. Konfeti kuralı

Konfeti **yalnızca** şu üç durumda patlar:
1. Maç kazanıldığında,
2. Yeni magnet kazanıldığında,
3. Günün hedefi ilk kez tamamlandığında.

Kaybetme/beraberede patlamaz. Aynı hamlede birden çok magnet gelirse tek
seferde birleştirilir; art arda tetiklerde **900ms birleştirme penceresi**
(iç içe tetikler yutulur).

## 8. Jokerler (özet — kurallar değişmez)

Harf Tara (−20), Altın Joker, Kelime Aç, 2× Tur Kartı, Hata Kalkanı:
maç başına birer hak. Kelime Aç ek hakkı Bölüm 9’daki altın sistemine
bağlıdır; ücretsiz hak korunur.

## 9. Altın ekonomisi + Kelime Aç ek hakkı

- Bakiye: profil alanında `• N Altın` (id `profile-gold`), profil verisinde
  `gold`.
- Kazanım: **tamamlanan her kelime +5 Altın**; **günlük hedef magneti +50
  Altın**.
- Ücretsiz Kelime Aç hakkı bitince düğme aktif kalır ve modal açılır
  (`#wordopen-extra-modal`, başlık “Kelime Aç”):
  - Metin: “Ücretsiz hakkın bitti. **100 Altın** ile bir ek hak alabilirsin.”
  - Bakiye satırı: `Bakiyen: N Altın` (`#wordopen-gold-balance`).
  - Birincil düğme: **100 Altınla Aç** (`#wordopen-buy-gold`); bakiye < 100
    ise devre dışı.
  - Alt not: “Reklamla açma yakında yayında.” (Sahte reklam ödülü YOK.)
- Satın alınca bakiyeden düşülür, 1 hak verilir, modal kapanır ve Kelime Aç
  akışı sürer. Haklar kayıtlı oyunda snapshot ile korunur.
- VIP/reklam ekonomisi: Android fazına ertelendi (AdMob/Play Billing
  kimlikleri yok).

## 10. Hatalı ipucu bildirimi

- Giriş: tam soru panelindeki **⚑ Hatalı ipucu** düğmesi.
- Modal (`#clue-report-modal`, başlık “İpucu hatalı mı?”): soru önizlemesi +
  sebep seçimi + isteğe bağlı not (en fazla 120 karakter, `maxlength=120`).
- Sebepler (select değerleri): `yanlis-cevap` (Yanlış cevap),
  `alakasiz-ipucu` (Alakasız ipucu), `yazim` (Yazım hatası),
  `tekrar` (Tekrar eden soru).
- Gönderilen alanlar: `wordId, answer, clue, reason, note`.
- Bulut: `clueReports/{uid}_{hash}` belgesi; hash girdisi
  `uid|wordId|clue|reason` (FNV-1a 32-bit) → **aynı kullanıcı aynı soruyu
  aynı sebeple ikinci kez bildiremez**, cevap “Bu soru daha önce
  bildirilmiş.” olur. Başarı toast’ı: “Bildirim gönderildi, teşekkürler.”
- Bulut hazır değilse bildirim cihaza kuyruklanır
  (`localStorage cengora_clue_reports_v1`, son 50 kayıt); toast:
  “Bildirim cihazda saklandı.”
- Firestore kuralı: yalnızca sahibi yazar; istemci okuyamaz; alan sınırı
  `hasOnly([uid, wordId, answer, clue, reason, note, createdAt])`.

## 11. Günlük seri hatırlatması (web tarafı)

- Seri, günlük magnet tarihlerinden hesaplanır (`dailyStreakCount`):
  ardışık gün zinciri; bugün bitmediyse zincir dünden sayılır.
- Tehlikede durumu (`dailyStreakDanger`): hatırlatma açık + günlük bitmemiş
  + seri ≥ 1 + **İstanbul saati ≥ 18:00**. Ana ekran günlük kartı:
  `🔥 N günlük serin tehlikede — bugün bitir`; tehlike yoksa `🔥 N günlük seri`.
- Profilde açma/kapama: “Günlük hatırlatma” satırı, düğme id’si
  `daily-reminder-btn` (Açık/Kapalı).
- **Sahte push bildirimi yok.** Gerçek bildirim Android fazına ait.

## 12. Eşleşme akışı (HEMEN OYNA)

1. HEMEN OYNA arkadaş modalını **açmaz**. Önce bekleyen odalar listelenir;
   120 saniyeden taze, başkasına ait ilk oda joins edilir.
2. Uygun oda yoksa kendi bekleme odası açılır ve **20 saniye** geri sayım
   başlar (`AUTO_MATCH_WAIT_MS = 20000`, ekranda `N sn`).
3. **✕ Vazgeç**: arama bırakılır, **bot açılmaz**, ana ekrana dönülür.
   Bekleme odası hem yerelden hem buluttan silinir (yetim oda kalmaz).
4. Süre dolarsa botla oyun açılır; bekleme odası yine temizlenir.
5. Rakip bekleme odasına katıldığı anda geri sayım zamanlayıcısı durdurulur
   (aktif maçın ortasında bot’a düşme olamaz).

## 13. Arkadaş maçları: 20 aktif, liste, rövanş

- Bir kullanıcıda aynı anda en fazla **20 aktif arkadaş maçı**
  (`MAX_ACTIVE_FRIEND_MATCHES`); aşılırsa yeni davet/katılım engellenir ve
  mesaj gösterilir.
- Aynı anda **tek canlı abonelik** dinlenir; diğer maçlar listeden seçilince
  bağlanılır.
- Liste açılınca maçlar tek seferlik kontrolle tazelenir: satırda
  `• Rakip bekleniyor` / `• Sıra sende` / `• Sıra rakipte` görünür. Ağ
  hatası/zaman aşımı maçı **düşürmez**; yalnızca belge gerçekten yoksa veya
  maç bitmişse yerel liste temizlenir.
- Oyundan çıkış oturumu **korur** (listeye geri dönülebilir); maç bitince
  oturum düşer.
- **Rövanş:** maç bitince iki taraf da isteyebilir. İsteyen yeni oda açıp
  aynı rakibe davet gönderir; rol değişir (isteyen yeni ev sahibi). İki
  taraf aynı anda basarsa iki davet oluşabilir; kabul edilen oynanır.

## 14. Hesap, liderlik, gizlilik

- Google girişi: mobilde **doğrudan redirect**; masaüstünde popup +
  redirect yedeği.
- Liderlik: oyuncu başına **en iyi skor**; yalnızca doğrulanmış Google
  hesapları girer. İsim/seviye/bulmaca sayısı **geriye düşmez**.
- Gizlilik politikası uygulama içinden açılır; hesap silme uygulama
  içinden yapılır (bulut verisi + hesap birlikte). Firestore kuralları
  deploy edilmiştir; bu doküman kapsamında kural değişmez.

## 15. Puanlama (özet — değiştirilmez)

- A: doğru taş = harf puanı × H çarpanı × nitelikli kelime sayısı.
  B: kelime tamamlanınca harf toplamı × K çarpanları.
- Yanlış taş: −harf puanı, taş rafa döner.
- İpucu: −harf puanı; B puanı ayrıca, net delta tek balonda.
- Raf bonusu **+10**: yalnızca tur başında 5 taş varken beşinin tamamı aynı
  hamlede doğru konulursa; 1–4 taşta yok; her seferinde tekrarlanır.
- Taş-bitirme: oyun hemen biter; kalan taş puanları bitirene **+**, rakibe
  **−** transfer edilir; sonuçta açıkça gösterilir.
- Harf göstergesi: dağıtılmamış harfler; raflardaki kullanılmamış taşlar
  düşülür.

### Magnetler

- Kategori: Çırak 10 / Kalfa 30 / Usta 75 tamamlanan; Tek Başına (ilk
  bağımsız çözüm); Bilge (toplam 100). +50 XP.
- Günlük hedef magneti: günde bir, +100 XP ve ilk tamamlama bonusu
  +25 puan (+50 Altın, Bölüm 9).
- Bot tamamlarsa magnet verilmez; aynı magnet tekrar verilmez. Günlük
  bulmacada da magnetler geçerlidir.

## 16. Günlük bulmaca

- Herkes için aynı bulmaca; bitince bir kez oynanır. Yarım kalan kaldığı
  yerden sürer ama bitmiş günlük yalnızca görüntülenebilir (taş oynanamaz).

## 17. Sözlük kapısı ve veri hattı (bu dokümana eklenen yeni sistem)

- Ortak doğrulama: `tools/dictionary-gate.mjs` → `validateRecords()`.
  Kurallar `tools/quality-rules.json` tek kaynaktan okunur.
- **Hata (yayını engeller):** cevap >8 harf; cevap harf kümesi dışı
  (`^[A-ZÇĞİÖŞÜ]+$`); yasaklı liste; anlamsız ipucu deseni (yalnızca Romen
  rakamı/tire).
- **Uyarı (kürasyon kuyruğu):** onay listesi dışı <3 harf cevap; ipucu
  >18 karakter; 13–18 karakter sığma risk bölgesi; cevabın kökünü ele veren
  ipucu; aynı ipucu+aynı uzunluk kümeleri (çoğu meşru).
- Editör export’u kapıyı fail-closed çalıştırır: hata varsa dosya yazılmaz,
  ilk 20 hata + sayı döner. Uyarı sayısı yanıtta bildirilir (`gateWarnings`).
- Denetim: `node tools/audit-dictionary.mjs` (rapor:
  `review/audit-report.md`); `--check` hata varsa çıkış kodu 1.
- Regresyon testi: `node tools/test-dictionary-gate.mjs`.
- Silme modeli: kaynak kayıt **silinmez**; `_deleted: true` +
  `_deleteReason` ile işaretlenir, gerekçe kaydedilir.
- Bilinen düzeltilmiş vakalar: `RUN|III-XIII` (silindi),
  `ŞANKR/YENİRCE` ipucu → `FRENGİ YARASI`, `LR` ipucu → `LORENTİYUM
  (SİMGE)` (TDK maddesi “lorentiyum”; “lorensiyum” TDK’da yok), 9-harf
  `NANOMETRE` (silindi), 21 yasaklı kayıt (silindi).
- Kodlu dosyalar (`cengora-dictionary.js` vb.) elle düzenlenmez; export
  hattı yerelde kalır, AI Studio bu dosyaları olduğu gibi kullanır.
- Yeni veri alımı tek komuttur (`tools/import-words.mjs <dosya.json>`):
  varsayılan dry-run (canlıya dokunmaz), `--apply` ile yazar. Kapı hatalı
  kayıtlar engellenir, birebir tekrarlar ve canlıda olanlar atlanır.
  Şüpheli kelimeler ayrıca `tools/tdk-check.mjs` ile TDK’dan doğrulanır
  (yerel araç; anlam metinleri repoya girmez).

### 17.1 Dosya haritası ve kodlama biçimi (Android’de de aynen)

| Dosya | Rol | Boyut (yak.) |
|---|---|---|
| `cengora-dictionary.js` | Sözlük kayıtları (`CENGORA_ENCODED_DICT`) | 3,5 MB |
| `cengora-answers.js` | Cevap havuzları + varyantlar (`CENGORA_ENCODED_ANSWERS`) | 0,4 MB |
| `cengora-images.js` | Görsel ipucu sicili (`CENGORA_ENCODED_IMAGES`) | 1,1 MB |
| `cengora-data-decoder.js` | Runtime çözücü | 0,5 KB |
| `scoring.js` | Saf puanlama (düz JS, kodlamasız) | 8 KB |

- Kodlama: JSON → UTF-8 baytları, yinelenen anahtar `cengora-2026-gts` ile
  XOR → base64. **Amaç gizlemedir, güvenlik değildir.** Android WebView aynı
  JavaScript’i çalıştırır; çözücü ve dosyalar **değiştirilmeden** pakete
  girer. Native’e çevirme, sıkıştırma formatı değiştirme YOKTUR.
- Kayıt biçimi: `{ id, answer, clue, difficulty, lisan, category,
  categories[] }`. Aktif kayıt sayısı (11 Ara 2026): **18.266**;
  `allowedAnswers` (benzersiz cevap): **18.219**.
- `answers.js` içeriği: `allowedAnswers`, `clueVariants` (kısa/uzun ipucu
  varyantları), `fillVariants` (boşluk doldurma). Sözlük ve answers dosyaları
  **aynı export’tan** gelir; biri yenilenip diğeri eskide bırakılamaz.

### 17.2 Android paketine uygulama adımları (AI Studio görevi)

1. **Olduğu gibi göm:** Yukarıdaki beş dosyayı paketin web köküne
   (`assets/www` veya eşdeğeri) aynen kopyala. Dosya adı ve global adları
   (`CENGORA_ENCODED_DICT` vb.) değiştirme; `index.html` bunları bu adlarla
   yükler.
2. **Paket öncesi kapı:** Sözlük denetimi hatasız değilse paketleme durur.
   Yerel araçlar (`audit-dictionary.mjs --check`) çıktısı hata 0 olmalı.
   AI Studio bu araçları çalıştıramıyorsa bile kural geçerlidir: kapıdan
   geçmemiş sözlük pakete girmez.
3. **Sürüm manifesti:** Her paket sürümüne sözlük sürümünü işle:
   aktif kayıt sayısı + export tarihi (öneri: uygulama içi sürüm bilgisinde
   “Sözlük: 18.266 kayıt • <tarih>” satırı). Kodlu dosyalar değiştiğinde
   paket sürümü de artar.
4. **Açılış performansı:** ~5 MB kodlu veri çözülür. Soğuk açılışta splash
   arkasında decode edilir (mevcut web akışı zaten ~2,2 sn açılış ekranına
   sahiptir). Performans sorunu çözümü sözlük budamak DEĞİLDİR.
5. **Çevrimdışı:** Sözlük paketin içinde gömülüdür; ağ gerekmez. Bot oyunu
   internetsiz de açılır. Arkadaş maçı elbette bağlantı ister.
6. **Güncelleme politikası:** Sözlük güncellemesi = uygulama sürümü
   güncellemesi (hot-push yok). Yeni kelime partisi önce Bölüm 17 hattından
   (alım → kapı → TDK kontrolü → export) geçer, sonra yeni paket sürümüyle
   yayınlanır. Eski sürüme dönüş: önceki paketin kodlu dosyaları çiftiyle
   birlikte geri yüklenir.

### 17.3 Değiştirilemezler

- Kodlu dosya içerikleri cihazda ya da Studio’da elle düzenlenmez.
- Silinen kayıtlar (`_deleted`) export’a girmez; paketteki sayı aktif
  sayıdır, silinenler pakete taşınmaz.
- Kısa (1–2 harf) cevaplar küratörlü havuzdur: layout’lar her bulmacada
  4×1-harf + 4×2-harf yuva ister. Bu havuza silme/ekleme, Bölüm 19’daki
  çözülebilirlik doğrulamasıyla yapılır.
- TDK kontrolü (`tools/tdk-check.mjs`) yalnızca şüpheli kelimelerde
  kullanılır; anlam metinleri repoya/pakete gömülmez.
- **Uygulanan durum (12 Ara 2026):** Capacitor 8.6.3 + AGP 8.13.0,
  `appId: com.cengora.app`, targetSdk 36, minSdk 24, JDK 21. Web
  varlıkları `mobile/scripts/sync-web-assets.mjs` ile kökten `www/`’ye
  kopyalanır ve sözlük mini kapısından geçer (hata → senkron durur);
  `www/dict-manifest.json` kayıt sayısı + SHA-256 üretir. Release derlemede
  R8 açıktır (`proguard-android-optimize.txt`; geniş keep yok — Capacitor
  8.6.3 annotation kuralını consumer rules ile getirir): DEX 0,76 MB,
  optimizasyon yüzdeleri obfuscation %83,8 / optimization %81,3 /
  shrinking %83,1 (Play şartı %25). AAB kalıcı testi: her yükleme öncesi
  release derlemesi + cihazda açılış kontrolü koşulur;
  `mapping.txt` her sürümde arşivlenir (AAB içinde gömülüdür). CI:
  `.github/workflows/android.yml` (sözlük kapısı → sync → AAB;
  upload key secret’ları tanımlı değilse debug imzalı test artifaktı).
  Play Games entegrasyonu v1’de YOKTUR (faz 2); birincil kimlik Firebase’dir.

## 18. Kullanılan skill’ler ve araçlar (dürüst envanter)

Bu iyileştirmeler geliştirilirken kullanılanlar:

- **Browser skill’i** (uygulama içi tarayıcı): her görsel değişikliği
  tarayıcıda açıp ekran üzerinden doğrulama (taşma ölçümü, buton yerleşimi,
  akış testleri).
- **`playwright-best-practices` skill’i**: yalnızca ilkeler ödünç alındı —
  360/390/430px viewport matrisi, görsel regresyon yaklaşımı, mobil dokunma
  hedefleri. **Playwright projeye bağımlılık olarak EKLENMEDİ.**
- **Web araştırması** (multiplayer desenleri): Rivet `multiplayer-game`
  (artık mevcut değil, repo restructure), PubNub `pubnub-multiplayer-gaming`,
  Yuki001 `game-architect` multiplayer referansları incelendi; **hiçbiri
  benimsenmedi** (Çengora sıra tabanlı + Firestore snapshot mimarisi
  gereği desenlerin çoğu uygulanamaz). LobeHub/Gentleman-Skills yalnızca
  katalog olarak görüldü.
- **PixiJS skill’i KULLANILMADI.** Puan balonları vanilla Canvas 2D’dir;
  Pixi/üç boyutlu motor önerme.

AI Studio’dan beklenen: bu dokümandaki davranışları mevcut kod tabanına
uygulaması; yeni framework/motor/skill **eklememesi**.

## 19. Kabul listesi (AI Studio bunu adım adım doğrulasın)

1. Bot oyunu başlat: aksiyon çubuğunda **Yenile, Takas, Pas, İpucu, Onayla**
   etiketleri ve simgeleri görünür; joklarda **Tara, Altın, Aç, 2× Tur,
   Kalkan** + maliyet/sayaç görünür.
2. Tab ile gez: odak halkası altın 3px görünür; hiçbir buton 44px altı değil.
3. Taş yerleştirip onayla: puan, animasyon bitince Canvas balonuyla
   (850ms) görünür; HUD toplamı yalnızca bir kez artar.
4. Yanlış taş koy: negatif balon pembe görünür, taş rafa döner.
5. Taşı kilitle: puan yazısı silikleşir, harf net kalır.
6. İki parmak pinch: tahta büyür (en çok 2.75×); çift dokunma sıfırlar;
   ⤾ düğmesi zoom’da görünür.
7. Soru bandında › ile gez: çözülmüş sorular atlanır. Banda dokun:
   tam soru paneli açılır; içinde ⚑ Hatalı ipucu var.
8. ⚑ Hatalı ipucu: modal açılır, sebep seçilir, gönderimde toast görünür;
   aynı soru+sebep ikinci kez “daha önce bildirilmiş” der.
9. Joker haklarını bitir → Aç: altın modalı açılır; bakiye <100 ise düğme
   devre dışı; yeterliyse 100 düşer ve kelime açılır.
10. HEMEN OYNA: 20sn geri sayım başlar; Vazgeç ana ekrana döner ve bot
    açmaz. Süre dolarsa bot oyunu açılır.
11. Arkadaş maçların listesi: satırlarda sıra durumu görünür; 20 sınırda
    yeni davet engellenir. Bitmiş maçta Rövanş daveti gönderir.
12. Günlük kartı: seri varsa 🔥 sayısı görünür; saat ≥18:00 ve günlük
    bitmemişse “serin tehlikede” metni çıkar.
13. Match kazan / magnet kazan / günlük hedef tamamla: konfeti yalnızca
    bu üçünde patlar; kaybetmede patlamaz.
14. 360px genişlikte uzun ipuçları (örn. `LORENTİYUM (SİMGE)`) hücreden
    taşmaz; tam metin soru bandında okunur.
15. `prefers-reduced-motion` açıkken: balonlar yükselmez/büyümez, açılış
    1sn sürer.
16. **Android paketi:** uygulama açılışında gömülü sözlük yüklenir;
    `AMİR|BUYURAN` ve `LR|LORENTİYUM (SİMGE)` bulunur; `RUN|III-XIII`,
    `NANOMETRE` ve yasaklı kayıtlar bulunamaz.
17. Paket öncesi `audit --check` hata sayısı 0; manifestteki aktif kayıt
    sayısı ile oyunun yüklediği havuz tutarlı.
18. İnternetsiz modda bot oyunu açılır (sözlük paket içindedir); sözlük
    sürümü uygulama sürüm bilgisinde görünür.

## 20. Bilinen sınırlar (yapılmayanlar — uydurma)

- Reklamlı/VIP Kelime Aç: yok (yalnızca “yakında” notu).
- Web push bildirimi: yok; günlük hatırlatma yalnızca ana ekran kartı.
- 2-harf havuz kürasyonu: onay listesi genişletme işi bekleyen parti
  (layout’lar 1- ve 2-harf yuvaları ister; kör silme yapılmaz).
- Anlam denetimi: yeni import’lar karantina kuyruğundan; mevcut sözlük
  risk sınıflarıyla kademeli.
