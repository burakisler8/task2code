# Git kuralları

Kurallar GitLab, GitHub ve Bitbucket'ta aynıdır. Fark yalnızca adlandırmadadır: GitLab'da Merge Request (MR), GitHub ve Bitbucket'ta Pull Request (PR). Bu dokümanda hepsine MR denir.

## Branch ve commit
- **Ana branch:** projedeki `mainBranch` (varsayılan `master`, çoğu repoda `main`). Sistem ona doğrudan commit atmaz.
- **Günlük branch:** `<branchPrefix><tarih>`, örn. `daily/2026-12-24`. Günün ilk geliştirmesinden önce ana branch'ten açılır, merge olunca silinir. Merge olmadıysa ertesi gün aynı branch sürer. Aynı ad doluysa `-2`, `-3` eklenir.
- **Tek branch, çok task:** o günün bütün task'ları aynı günlük branch'e gider. Her task ayrı commit olarak kalır; böylece hazır olmayan task tek başına geri alınabilir.
- **Commit başlığı:** `[BİLET] Kısa açıklama`. Bilet, task'ın kodudur: Jira ve Linear'da task'ın kendi anahtarı (`PROJ-12`, `ENG-7`), Trello'da `ticketPrefix` + task numarası (`TRL-12`). `#12` biçimi kullanılmaz; kod sunucusu onu kendi issue'suna bağlar. Açıklama Türkçe ve tek satırdır.
- **İmza yok:** commit, branch, MR ve yorumlarda araç adı ya da `Co-Authored-By` gibi imza bulunmaz. Sistem bunu metinden temizler.
- **Gizli bilgi:** commit öncesi diff'te erişim anahtarı ve `.env`, özel anahtar, keystore gibi dosyalar aranır. Bulunursa commit edilmez, task `blocked` olur.

## Gece merge'i
Saatler `merge.freezeAt` ve `merge.at` ile ayarlanır (varsayılan 22:30 ve 23:30).

1. **`freezeAt`:** yeni geliştirme başlamaz. Analiz sürer.
2. **`at`:** testi geçmemiş task'ların commit'leri branch'ten geri alınır; işleri saklanır ve ertesi gün sürer.
3. Ana branch günlük branch'e alınır, bütün testler bütün task'lar bir aradayken yeniden çalışır.
4. MR açılır, sunucunun CI'ı beklenir (`merge.waitMinutes`), yalnızca test edilen commit merge edilir.
5. Merge doğrulanınca task'lar Release'e geçer, branch silinir.

## Çakışmalar
Çakışma iki yerde çıkabilir: gece ana branch ile günlük branch birleşirken ve (paralel çalışmada) iki task aynı yere dokunduğunda. İkisinde de önce **hiçbir şey zorla çözülmez**; birleştirme yarım bırakılır ve ayara göre ilerlenir.

- `merge.conflicts: notify` (varsayılan): birleştirme iptal edilir, çakışan dosyalar task'lara yazılır, insan çözer. Paralelde çakışan task, değişikliği yama olarak saklanıp güncel kodla yeniden yapılmak üzere Doing'e döner (iki kez olursa durur).
- `merge.conflicts: ai`: `resolve` aşamasındaki AI iki tarafın niyetini koruyarak çözmeyi dener. Çözüm şu denetimlerden geçmezse işlem **geri alınır**:
  1. AI yalnızca çakışan dosyaları değiştirebilir; başka dosyadaki değişiklik geri alınır, yeni dosya yalnızca test olabilir.
  2. Çakışma işareti (`<<<<<<<`, `>>>>>>>`) kalmamalı.
  3. Çözülen dosyalarda anahtar taraması geçmeli.
  4. AI emin değilse `resolved: false` der ve dosyalara dokunulmaz.
  5. Birleşmiş kodun testleri geçmeli (gece merge'inden önceki test hep koşar).
  Commit, merge ve push yine orkestratördedir. **Gece ana branch ile çakışma AI ile çözüldüyse merge otomatik yapılmaz**: MR açılır, açıklamasında çakışan dosyalar ve AI'ın özeti yazar, insan onaylar (`merge.mode: auto` olsa bile).

Çakışma, kırmızı test veya sunucunun engeli (dal koruması, zorunlu onay, başarısız CI) varsa **merge yapılmaz**, nedeni task'lara yazılır, ertesi gece yeniden denenir. Bilgisayar merge saatinde kapalıysa merge ertesi geceye kalır. Günlük branch biri tarafından elle merge edilirse sistem bunu fark eder ve task'ları Release'e geçirir.

## Merge kipi
`merge.mode` projeye göre seçilir:

| Kip | Davranış | Ne zaman |
|---|---|---|
| `auto` | Testler ve CI yeşilse sistem kendisi merge eder | Ana branch'e merge canlıya gitmiyorsa |
| `approval` | MR açar, insanın merge etmesini bekler. Bu sırada yeni geliştirme durur, analiz sürer | Merge canlıya deploy tetikliyorsa, insan onayı zorunluysa, hesabın merge yetkisi yoksa |
| `off` | Merge yok; task'lar Test'te kalır | Yalnızca geliştirme ve test otomasyonu isteniyorsa |

## Hesap yetkisi
Sistem, ortamda giriş yapılmış hesapla çalışır (`glab`, `gh` ya da Bitbucket anahtarı). Hesap şunları yapabilmelidir:

- Repoyu klonlamak ve günlük branch'e push etmek.
- MR açmak.
- `auto` kipinde ana branch'e merge etmek. Dal koruması, zorunlu onay veya rol kısıtı varsa sistem merge etmez ve task'lara yorum yazar. Böyle repoda `approval` kullan ya da hesaba yetki ver.

`node src/cli.js kontrol` oturumu ve repo erişimini denetler. Merge yetkisini yalnızca ilk gerçek merge gösterir; bu yüzden yeni bir projeye `approval` ile başlamak güvenlidir.
