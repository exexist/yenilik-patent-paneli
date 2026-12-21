# Yenilik Patent Yönetim Paneli

Patent bürosu için sözleşme, harç, ödeme ve başvuru takip paneli. Saf HTML + CSS + JavaScript; sunucu veya veritabanı gerekmez.

## Dosyalar

| Dosya | Açıklama |
|---|---|
| `index.html` | Arayüz ve tüm sayfalar |
| `styles.css` | Tema, animasyonlar, mobil uyum |
| `app.js` | Tüm iş mantığı ve veri saklama |
| `logo.svg` | Yazılı tam logo |
| `logo-mark.svg` | Küçük logo / favicon |

## GitHub Pages'de yayınlama

1. GitHub'da yeni bir repository oluşturun.
2. Bu 5 dosyayı repository'nin **kök dizinine** yükleyin (klasör içine koymayın).
3. `Settings → Pages → Build and deployment` bölümünde **Source: Deploy from a branch**, dal olarak `main`, klasör olarak `/ (root)` seçin.
4. Birkaç dakika sonra `https://KULLANICIADI.github.io/REPOADI/` adresi açılır.

Dosya yolları göreli olduğu için `repo` alt dizininde de sorunsuz çalışır. Derleme adımı gerekmez.

## Giriş

- `Onur` / `onur1234`
- `Dilek` / `dilek1234`

Giriş ekranındaki **Beni hatırla** seçeneği işaretlenirse oturum tarayıcıda kalıcı olur; çıkış yapana kadar şifre sorulmaz. İşaretlenmezse oturum sekmeye özgüdür ve sekme kapanınca biter.

Bu hesaplar demo amaçlıdır; şifreler tarayıcıda saklanır. Gerçek müşteri verisiyle kullanacaksanız sunucu tarafı kimlik doğrulama gerekir.

## Veriler ve yedekleme

- Veriler **tarayıcının localStorage alanında** saklanır.
- `localhost` ile `github.io` farklı kaynaklardır (origin); localhost'taki kayıtlar otomatik görünmez.
- Taşımak için: **Ayarlar → Excel/CSV → Metin İndir (.txt)** veya **JSON dışa aktar**; yeni adreste aynı panelden geri yükleyin.
- Düzenli yedek alın: `.txt`, `.csv`, `.xlsx`, `.json` ve tüm kayıtlar için PDF raporu mevcut.

## Firebase ile çok cihazlı kullanım (opsiyonel)

Varsayılan olarak veriler cihazda kalır. **Firebase** açılırsa giriş yapan herkes aynı sözleşmeleri görür; yeni eklenen kayıtlar diğer cihazlara yansır.

### Kurulum

1. https://console.firebase.google.com → **Proje oluştur**.
2. **Authentication → Sign-in method → E-posta/Şifre** seçeneğini etkinleştir.
3. **Firestore Database → Veritabanı oluştur** (üretim modunda başlatabilirsiniz; kurallar aşağıda).
4. Proje Ayarları → Genel → **Web uygulaması** ekle → yapılandırma nesnesini kopyala.
5. `firebase-config.js` dosyasındaki boş alanları doldur ve `enabled: true` yap.
6. **Firestore → Rules** sekmesine şunu yapıştır ve yayınla:

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /sozlesmeler/{id} {
      allow read, write: if request.auth != null;
    }
  }
}
```

7. Dosyaları GitHub'a gönder; Pages otomatik güncellenir.

### Kullanım

- Giriş ekranında **Onur / onur1234** veya **Dilek / dilek1234** yazın.
- İlk girişte Firebase hesabı otomatik oluşturulur; sonraki girişlerde doğrudan giriş yapılır.
- Sözleşmeler `sozlesmeler` koleksiyonunda tutulur. Bir cihazda eklenen kayıt, diğer cihazlarda sayfa yenilenince (açıkken anında) görünür.
- "Beni hatırla" yerine Firebase oturumu kullanılır; çıkış yapınca bulut bağlantısı kesilir.

Firebase yapılandırması boşsa site eskisi gibi **yerel modda** çalışır; hiçbir şey bozulmaz.

## İş akışı

**Başvuruda → Kontrolde → Tamamlanan**

1. Yeni sözleşme otomatik `Başvuruda` açılır.
2. Harç `Ödenmedi` ise kayıt Kontrolde bekler.
3. Harç `Ödendi` yapılır → sözleşme **ek onaya gerek kalmadan** `Tamamlanan` olur.

Ek alanlar: tescil türü (Marka / Tasarım / Faydalı Model / Patent), çoklu sınıf seçimi (1–35 ticaret, 35–45 hizmet), başvuru sahibi türü (Şahıs: ad soyad / TC / doğum tarihi; Şirket: ticari ünvan / vergi no / vergi dairesi). Sözleşme bitiş uyarısı varsayılan olarak 6 ay önce gelir. Ayrıca **Fiyat Teklifi** sayfasından müşteriye PDF/WhatsApp/e-posta için hazır teklif oluşturulur.

## Tarayıcı

Modern Chrome / Edge önerilir. `.xlsx` içe aktarma `DecompressionStream`, masaüstü bildirimleri `Notification` API kullanır. Eski tarayıcılarda CSV yedeği kullanılabilir.

Bildirimler yalnızca sekme açıkken gelir. Toplu WhatsApp gönderiminde tarayıcı birden fazla pencereyi engelleyebilir.
