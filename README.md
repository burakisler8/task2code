# task2code

Task'tan koda: iş takip sistemindeki task'ı AI ile geliştirip kod sunucusuna gönderen orkestratör.

QA task'ı Todo'ya alır. Sistem task'ı analiz eder, gerekirse soru sorar, geliştirir, inceler, test eder ve gece ana branch'e merge eder.

İş takip sistemi, kod sunucusu ve AI aracı seçilebilir (her proje kendi birleşimini kullanır):
**Trello · Jira · Linear** · **GitLab · GitHub · Bitbucket** · **Claude · Codex · Gemini**. Kodu bir model yazıp başka bir modelin incelemesi de mümkün. Ayrıntı: [Sağlayıcılar](docs/saglayicilar.md).

- [Task akışı](docs/akis.md): sütunlar, sorular, QA'in bilmesi gerekenler
- [Sağlayıcılar](docs/saglayicilar.md): ne seçilebilir, anahtarlar, yeni sağlayıcı ekleme
- [Mimari](docs/mimari.md): parçalar, güvenlik, token tasarrufu
- [Git kuralları](docs/git-kurallari.md): günlük branch, commit, gece merge'i
- [Kalite](docs/kalite.md): review ve test standartları
- [Ek özellikler](docs/ozellikler.md): dil, bildirim/rapor, panel, geri alma, ekran görüntüsü, Docker izolasyonu, webhook
- [English README](README.en.md)

> **Durum:** yalnızca Claude çağrısı gerçek hesapla denendi; Trello, Jira, Linear, GitHub, Bitbucket, Codex, Gemini, Docker sandbox, ekran görüntüsü, paralel çalışma ve AI çakışma çözümü yalnızca sahte servis ve gerçek git depolarıyla yazılmış testlerle doğrulandı. Önce `dryRun: true` ile bir deneme panosunda dene. Lisans: [MIT](LICENSE). Güvenlik: [SECURITY.md](SECURITY.md).

## Kurulum
1. **Anahtarlar.** Zamanlanmış program kendi başına çalışır; seçtiğin sistemlerin anahtarlarını kullanıcı ortam değişkeni olarak tanımla ([hangisi için ne gerektiği](docs/saglayicilar.md)). Örnek, Trello için PowerShell'de:
   ```powershell
   [Environment]::SetEnvironmentVariable('TRELLO_API_KEY', '...', 'User')
   [Environment]::SetEnvironmentVariable('TRELLO_TOKEN', '...', 'User')
   ```
   Yeni bir terminal aç. Anahtarları hiçbir dosyaya yazma.
2. Seçtiğin araçları kur ve giriş yap: `git`, kod sunucusu için `glab` (GitLab) veya `gh` (GitHub), AI için `claude`, `codex` veya `gemini`.
3. `npm install`
4. `config.yaml` içine proje ekle (aşağıda).
5. `node src/cli.js pano-kur <proje>`: takip sisteminde eksik sütunları açar (Jira'da durumları elle ekle).
6. `node src/cli.js kontrol`: her satır ✓ olmalı.
7. `node src/cli.js tick --deneme`: hiçbir şey yazmadan sıradaki işi gösterir.
8. İlk task'ı deneme panosunda dene, sonra projede `dryRun: false` yap.
9. Zamanlayıcı: Windows'ta `powershell -ExecutionPolicy Bypass -File scripts\gorev-kur.ps1`, macOS/Linux'ta `sh scripts/zamanlayici-kur.sh`. 5 dakikada bir çalışmaya başlar. (Zamanlayıcı yerine `node src/cli.js dongu` ya da webhook için `dinle` de kullanılabilir.)

Hızlı başlangıç: `node src/cli.js init` sorular sorar ve `config.yaml` proje bölümünü üretir. `node src/cli.js kontrol --derin` yetkileri de denetler ve merge modu önerir.

## Proje eklemek
Repo ve pano sabit değildir. `config.yaml` → `projects` altına istediğin kadar ekle. Dosya her turda yeniden okunur.
```yaml
projects:
  - id: uygulama
    tracker: { type: trello, board: https://trello.com/b/XXXXXXXX/pano-adi }
    repo: https://gitlab.ornek.com/grup/uygulama.git
    commands:
      setup: npm ci
      test: npm test        # zorunlu
    merge: { mode: approval }
    dryRun: false
```
- `tracker.type`: `trello`, `jira` veya `linear`. Kod sunucusu repo adresinden tanınır; tanınmazsa `gitHost: gitlab` gibi yaz.
- Saat, AI, bütçe, sütun adı gibi her genel ayar proje içinde ezilebilir. Örnek: `ai: { review: { provider: codex } }`.
- Bir panoda birden fazla repo varsa her projeye farklı `cardLabel` ver; proje yalnızca o etiketli task'ları alır.
- Aynı anda birden çok task için `parallel: 3`, çakışmaları AI'a çözdürmek için `merge: { conflicts: ai }` (ayrıntı: [Ek özellikler](docs/ozellikler.md)).
- Projeyi durdurmak için `enabled: false`.
- Repo değiştirirsen yeni bir `id` ver; eski `id`'nin yerel kopyası eski repoya bağlıdır.

## Komutlar
| Komut | İş |
|---|---|
| `node src/cli.js tick` | Zamanı gelen işleri yapar |
| `node src/cli.js tick --deneme` | Yazmadan sıradaki işi gösterir |
| `node src/cli.js kontrol` | Anahtar, araç, takip sistemi, sütun ve repo denetimi |
| `node src/cli.js durum` | Task'lar ve tahmini maliyet |
| `node src/cli.js pano-kur <proje>` | Eksik sütunları açar (destekleyen sistemlerde) |
| `node src/cli.js merge <proje>` | Gece merge'ini şimdi yapar |
| `node src/cli.js init` | Soru-cevapla proje ayarı üretir |
| `node src/cli.js kontrol --derin` | Yetki ve branch koruması denetimi, mod önerisi |
| `node src/cli.js rapor <proje> [--gonder]` | Son 24 saatin özeti |
| `node src/cli.js panel` | Tek dosyalık durum sayfası |
| `node src/cli.js geri-al <proje> <NO>` | Merge edilmiş task'ı geri alan MR açar |
| `node src/cli.js not <proje> "metin"` | Proje notu ekler (AI'a veri olarak verilir) |
| `node src/cli.js dinle` / `dongu [dk]` | Webhook ile ya da döngüyle çalışır |
| `npm test` | Otomasyonun kendi testleri |

## Sorun olursa
- Loglar: `<workRoot>/logs/` (Windows'ta varsayılan `C:\ai-work`, macOS/Linux'ta `~/ai-work`). Task analizleri: `<workRoot>/<proje>/cards/`.
- Hemen durdurmak: `scripts\gorev-kur.ps1 -Kaldir` veya projede `enabled: false`.
- AI kullanım sınırı dolarsa sistem 30 dakika bekleyip kendisi devam eder.
