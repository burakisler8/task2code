# Sağlayıcılar

Sistem üç ayrı şeyi birbirinden bağımsız seçmene izin verir. Her proje kendi birleşimini kullanır.

| Katman | Seçenekler | Ayar |
|---|---|---|
| İş takip sistemi (task'lar) | Trello, Jira, Linear | `tracker` |
| Kod sunucusu (branch, MR, merge) | GitLab, GitHub, Bitbucket Cloud | `repo` adresinden tanınır; `gitHost` ile zorlanır |
| AI (analiz, geliştirme, review) | Claude, Codex (OpenAI), Gemini | `ai.<aşama>` |

> **Durum:** Trello, GitLab ve Claude gerçek ortamda tasarlandı. Diğerleri sahte servislerle test edildi (`npm test`) ama gerçek hesaba karşı denenmedi. İlk kullanımda mutlaka `dryRun: true` ile başla, `node src/cli.js kontrol` her satırda ✓ vermeli.

```yaml
projects:
  - id: odeme
    tracker: { type: jira, site: https://sirket.atlassian.net, project: PAY }
    repo: https://github.com/sirket/odeme.git
    commands: { test: npm test }
    ai:
      develop: { provider: claude, model: sonnet, budgetUsd: 6 }
      review:  { provider: codex, model: gpt-5 }      # kodu Claude yazar, GPT inceler
```

## İş takip sistemleri

Hepsinde aynı sekiz sütun (durum) gerekir: Backlog, Todo, Analyze, Doing, Review, Fix, Test, Release. Adlar `lists` ile değiştirilebilir. Sistem task'ları ortak bir biçime çevirir; akış hepsinde aynıdır.

| | Trello | Jira Cloud | Linear |
|---|---|---|---|
| Ayar | `tracker: { type: trello, board: https://trello.com/b/XXXX/ad }` (eski `board:` yazımı da çalışır) | `tracker: { type: jira, site: https://sirket.atlassian.net, project: PROJ }` | `tracker: { type: linear, team: ENG }` |
| Ortam değişkeni | `TRELLO_API_KEY`, `TRELLO_TOKEN` | `JIRA_EMAIL`, `JIRA_API_TOKEN` | `LINEAR_API_KEY` |
| Anahtarı nereden | trello.com/power-ups/admin → Power-Up → API key + Token | id.atlassian.com → Security → API tokens | Linear → Settings → API → Personal API keys |
| Sütun | Liste | İş akışı durumu (status) | İş akışı durumu (state) |
| Bilet kodu | `ticketPrefix` + task numarası (`TRL-12`) | Kendi anahtarı (`PROJ-12`) | Kendi tanımlayıcısı (`ENG-12`) |
| `pano-kur` | Eksik listeleri açar | Açamaz, durumları Jira'da ekle | Eksik durumları açar |
| Ekler | İndirilir | İndirilir | Yalnızca bağlantı olarak listelenir |
| Kontrol listesi | Okunur | Yok | Yok |
| `mention` | Kullanıcı adı | Hesap kimliği (accountId) | Görünen ad |
| Bilinmesi gerekenler | | İş akışı, task'ın bulunduğu durumdan sekiz durumun her birine doğrudan geçişe izin vermeli (Jira'da "Tüm durumlardan geçiş" ya da sınırsız iş akışı). Yoksa taşıma hata verir ve task `blocked` olur. `blocked` bir etiket olarak eklenir. | Task sırası numarasıdır. |

Backlog ve Release sütunlarındaki task'lar Jira ve Linear'dan hiç çekilmez; biten işler birikip turu yavaşlatmasın. Trello bu sütunları da okur.

## Kod sunucuları

| | GitLab | GitHub | Bitbucket Cloud |
|---|---|---|---|
| Tanıma | adında `gitlab` geçen sunucu | `github.com` ve adında `github` geçen sunucu | `bitbucket.org` |
| Kimlik | `glab auth login` | `gh auth login` (Enterprise için `--hostname`) | `BITBUCKET_USERNAME`, `BITBUCKET_API_TOKEN` |
| MR | Merge Request | Pull Request | Pull Request |
| Merge güvencesi | `sha` verilir, farklıysa GitLab reddeder | `sha` verilir, farklıysa GitHub reddeder | Merge öncesi PR ucu test edilen commit'le karşılaştırılır (aradaki küçük zaman penceresi kalır) |
| CI beklenir | pipeline | check run + commit status | commit status (pipeline) |

Adı tanınmayan sunucuda (ör. `git.sirket.com`) proje altına `gitHost: gitlab` gibi yaz. `glab` ve `gh` kurulu olmalı; Bitbucket için ek program gerekmez.

Merge yetkisi: kullanılan hesabın ana branch'e merge edebilmesi gerekir. Dal koruması, zorunlu onay veya zorunlu kontrol varsa sistem merge etmez, task'lara yorum yazar; böyle repolarda `merge: { mode: approval }` kullan.

## AI

Üç aşama (`analyze`, `develop`, `review`) ayrı ayrı ayarlanır. Genel ayar `ai:` altında, proje içinde ezilebilir; ezme aşama bazındadır.

```yaml
ai:
  analyze: { provider: claude, model: opus,   budgetUsd: 2 }
  develop: { provider: claude, model: sonnet, budgetUsd: 6 }
  review:  { provider: codex }          # model yazılmazsa aracın varsayılanı
```

Sağlayıcıyı değiştirince eski sağlayıcının `model` ve `budgetUsd` değeri taşınmaz; yenisi için yeniden yazılır.

| | Claude (`claude`) | Codex (`codex`) | Gemini (`gemini`) |
|---|---|---|---|
| Kurulum | Claude Code | `npm i -g @openai/codex` | `npm i -g @google/gemini-cli` |
| Kimlik | `claude` girişi veya `ANTHROPIC_API_KEY` | `codex login` veya `OPENAI_API_KEY` | `GEMINI_API_KEY` veya giriş |
| Cevap biçimi | Şema dayatılır | Şema dayatılır (`--output-schema`) | Prompt ile istenir, sonra doğrulanır |
| Yetki sınırı | Komut bazında izin listesi; `git commit/push` verilmez; analizde yazma yok | Yalnızca kum havuzu: analizde salt okunur, diğerlerinde çalışma klasörüne yazılabilir | Analizde varsayılan kip; geliştirme ve review'da `yolo` (araçlar onaysız) |
| `budgetUsd` | Uygulanır | Uygulanmaz (token sayısı `kullanim.jsonl`'a yazılır) | Uygulanmaz |
| Skill'ler | Skill aracı ve sistem istemi | Sistem istemi olarak prompt'a eklenir; `otomasyon:` skill başvuruları çalışmaz | Codex ile aynı |
| RTK (token tasarrufu) | Var | Yok | Yok |

**Güvenlik farkı:** Claude'da hangi komutların çalışabileceği tek tek belirlenir. Codex ve Gemini'de böyle bir liste yoktur; araç çalışma klasöründe istediği komutu çalıştırabilir (Codex'te ağ kapalıdır). Bu yüzden commit öncesi anahtar taraması, review'ın yalnızca test dosyası yazabilmesi ve orkestratörün commit/push yetkisini elinde tutması hepsinde geçerlidir ama komut sınırı yalnızca Claude'da vardır. Güvenmediğin repoda Claude kullan. Gemini'nin yazan aşamaları (develop, review, resolve) araçları onaysız çalıştırdığı için config'te `allowYolo: true` yazmadan kabul edilmez; komutları ayrıca Docker kapsayıcısında çalıştırmak için bkz. [Ek özellikler](ozellikler.md).

Her aşamada AI cevabı şemaya uymazsa adım hata sayılır ve yeniden denenir; 3 kez olursa task `blocked` olur. Kullanım sınırı hatası alınırsa sistem 30 dakika bekler.

Ortamdaki `TOKEN`, `SECRET`, `PASSWORD`, `API_KEY` adlı değişkenler AI araçlarına verilmez; yalnızca seçilen aracın kendi anahtarı (`ANTHROPIC_*`, `OPENAI_*`/`CODEX_*`, `GEMINI_*`/`GOOGLE_API_KEY`) geçer.

## Yeni sağlayıcı eklemek

Üç katman da aynı kalıbı izler: tek dosya + kayıt satırı + test.

**İş takip sistemi** — `src/trackers/<ad>.js`, kaydı `src/trackers/index.js`. Sınıf şu yöntemleri sağlar: `lists()`, `cards({ skip })`, `move(id, sütunId)`, `comment(id, metin)`, `humanComments(id)`, `creatorUsername(id)`, `mention(kullanıcı)`, `checklists(id)`, `setBlocked(id)`, `downloadAttachments(id, klasör)`, `check()`, isteğe bağlı `createList(ad)`. Task `{ id, idShort, key?, name, desc, url, idList, pos, labels }` biçiminde döner. Dosyanın varsayılan dışa aktarımı `{ type, nativeKeys, validate(cfg), identity(cfg), create(cfg) }`. Botun kendi yorumlarını `MARKER` ile ayırt et (`trackers/common.js`).

**Kod sunucusu** — `src/hosts/<ad>.js`, kaydı `src/hosts/index.js`. Yöntemler: `check()`, `commitsUrl(branch)`, `openMr(...)` → `{ id, url }`, `mr(id)` → `{ state }`, `mergeWhenReady(id, sha, dakika)`. Varsayılan dışa aktarım `{ type, detect(sunucuAdı), create({ host, path }) }`. Kural: yalnızca testten geçen `sha` merge edilir.

**AI** — `src/ai/<ad>.js`, kaydı `src/ai/index.js`. `run(aşama, { project, cfg, cwd, prompt, addDir, tmpDir })` → `{ kind, cost, data }`; araç şemayı dayatamıyorsa `ai/common.js` içindeki `formatInstruction` ve `finish` yardımcılarını kullan. `kind`: `ok`, `limit` (bekle), `budget` (task'ı durdur), `error` (yeniden dene).
