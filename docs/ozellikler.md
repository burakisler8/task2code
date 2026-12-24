# Ek özellikler

Hepsi isteğe bağlıdır; ayarlanmazsa davranış değişmez. Proje içinde ya da genel düzeyde yazılabilir.

## Dil (`lang: tr | en`)
Botun task, commit ve MR'a yazdığı metinler, AI istemleri ve skill'ler seçilen dilde olur (`src/i18n.js`, `plugin/skills/*/SKILL.en.md`). Varsayılan `tr`. Günlük (log) mesajları Türkçe kalır. Yeni dil eklemek için `i18n.js` sözlüğüne bir blok ve skill'lere `SKILL.<dil>.md` ekle; `LANGS` listesini güncelle.

## Bildirim ve rapor
```yaml
notify:
  type: slack            # slack | discord | teams
  webhookEnv: SLACK_WEBHOOK_URL   # adres değil, adresin tutulduğu ortam değişkeninin adı
  on: [blocked, merged, asked, released, test_failed]
  reportAt: "08:30"      # günde bir özet (isteğe bağlı)
```
Adres hiçbir dosyaya yazılmaz; adında `WEBHOOK` geçen değişkenler AI ve test komutlarına da verilmez. Gönderim hatası işi durdurmaz. Olaylar `olaylar.jsonl` dosyasına yazılır. `rapor <proje>` özeti ekrana, `--gonder` ile kanala da yazar.

## Panel
`node src/cli.js panel [dosya]` durum, harcama ve son olayları tek bir HTML dosyasına yazar. Task adları kaçışlanır.

## Geri alma
Merge edilen her task'ın commit'leri `history.json` içinde saklanır. `geri-al <proje> <NO>` ana branch'ten `revert/<no>-<tarih>` dalı açar, ilgili commit'leri geri alır, push eder ve MR açar. **Merge etmez**; insan onaylar. Sınır: sunucuda squash ile merge edildiyse commit'ler ana branch'te bulunamaz, geri alma elle yapılır. Çakışma varsa işlem temiz biçimde iptal edilir.

## Önce/sonra ekran görüntüsü
```yaml
preview:
  start: npm run dev
  url: http://localhost:3000
  paths: ["/", "/ayarlar"]
  readyTimeoutSec: 60
```
Playwright komut satırı kuruluysa (`npx playwright install`) ilk geliştirmeden önce ve commit'ten önce görüntü alınır, task'a eklenir (Trello ve Jira dosya yükler; Linear ve dosya yükleyemeyen sistemlerde yeri yorumda yazılır). Playwright yoksa ya da bir hata olursa sessizce atlanır. Uygulama başlatma komutuna gizli ortam değişkenleri verilmez.

## İzolasyon (`sandbox`)
```yaml
sandbox: { type: docker, image: node:22, network: bridge }
```
`commands.setup` ve `commands.test` Docker kapsayıcısında çalışır (depo `/work` olarak bağlanır, `--cap-drop ALL`, `no-new-privileges`). Gerekli araçlar imajda olmalıdır. AI süreçleri bu ayardan etkilenmez. Gemini'nin yazan aşamaları (develop, review) araçları onaysız çalıştırır; açıkça `allowYolo: true` yazmadan config reddedilir.

## Proje notları
`node src/cli.js not <proje> "testler npm run t ile koşar"` satırı `notlar.md` dosyasına ekler. Son 4000 karakter her istemde veri bloğu olarak verilir. Otomatik öğrenme yoktur; notları sen yazarsın.

## Büyük task'ları bölme
Analiz skill'i, task tek değişikliğe sığmayacak kadar büyükse bunu bir soru olarak sorar ve parçalara bölmeyi önerir. Karar QA'indir; sistem kendi başına task açmaz.

## Webhook ve döngü
`WEBHOOK_SECRET` (en az 16 karakter) tanımlayıp `node src/cli.js dinle` çalıştır; `POST /hook/<WEBHOOK_SECRET>` (GitLab, GitHub, Jira, Trello webhook'ları) birkaç saniye birleştirilerek bir tick başlatır. İstek gövdesi okunmaz. Port `PORT` (varsayılan 8787). Dışarıya açarken TLS sonlandıran bir ters vekil kullan. `dongu [dakika]` zamanlayıcısız çalışır. `Dockerfile` yalnızca orkestratörü kurar; AI araçlarını imaja kendin ekle.

## Derin denetim
`kontrol --derin`: Jira izinleri ve geçişler, Trello pano yetkisi, Linear takım/durumlar, GitLab erişim düzeyi ve branch koruması, GitHub push yetkisi, Bitbucket yetkisi. Ayrıca `merge.mode` (`auto` ya da `approval`) önerir.

## Paralel çalışma
```yaml
parallel: 3     # 1-8; varsayılan 1 (sırayla)
```
Her task kendi `git worktree` klasöründe (`<workRoot>/<proje>/ws/<NO>`) ve kendi `task/<no>` dalında çalışır; analiz, geliştirme ve review aynı anda sürer. Ortak depoya dokunan adımlar (günlük branch'e alma, test, merge) bir kilitle sırayla yapılır.

- **Akış:** task commit'i önce kendi dalında oluşur, sonra günlük branch'in ucuna `cherry-pick` ile alınır ve push edilir. Böylece geçmiş sırayla'daki gibi doğrusal kalır ve geri alma aynı çalışır.
- **Çakışma:** önceki bölümdeki politika geçerli (`merge.conflicts`). Çözülemezse task yamasıyla Doing'e döner.
- **Merge:** sürenler bitene kadar yeni iş başlamaz, sonra merge tek başına çalışır. Merge öncesi bütün worktree'ler boşaltılır, bitmemiş işler rafa kalkar ve ertesi gün yeni worktree'de geri gelir.
- **Bedeller:** her worktree'de `commands.setup` ayrıca çalışır (bağımlılıklar tekrar iner), aynı anda N AI oturumu N kat harcar ve kullanım sınırına daha çabuk ulaşılır. Önizleme (`preview`) tek portu kullandığından görüntüler sırayla alınır. Testler yine günlük branch'in tamamında, ortak klasörde ve tek tek koşar.
- Deneme (`tick --deneme`) paralel kipte de yalnızca sıradaki tek işi gösterir.

## Çakışma çözümü
`merge.conflicts: ai` (varsayılan `notify`) ve `ai.resolve` aşaması. Ayrı belirtilmezse `ai.develop` ayarı kullanılır. Güvenlik denetimleri ve davranış: [Git kuralları](git-kurallari.md#çakışmalar).

## Bilinen sınırlar
- Çakışma çözümü anlamsal çelişkiyi (iki kuralın birbirini bozması) ancak testler yakalıyorsa yakalar; bu yüzden AI çözümü insan onayına bağlıdır.
- GitHub Issues, Azure DevOps takipçileri ve GitHub Actions kipi yok.
- Docker, Playwright, cron ve Jira/Linear/GitHub/Bitbucket/Codex/Gemini gerçek servislerle denenmedi; testler sahte HTTP/komut çalıştırıcı kullanır.
