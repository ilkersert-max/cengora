/* Çengora Firebase yapılandırması.
   Firebase Console > Proje ayarları > Uygulamaların > Web uygulaması > SDK kurulumu
   alanındaki değerleri aşağıya kopyalayın, sonra enabled değerini true yapın.

   Bu dosya doldurulmadan oyun yerel (mock liderlik) modda çalışır; hata vermez. */
window.CENGORA_FIREBASE_CONFIG = {
  enabled: false,
  apiKey: '',
  authDomain: '',
  projectId: '',
  appId: '',
  databaseURL: '',
  messagingSenderId: '',

  // İsteğe bağlı: App Check > reCAPTCHA Enterprise site key.
  // Boş bırakılırsa App Check etkinleştirilmez.
  appCheckKey: ''
};
