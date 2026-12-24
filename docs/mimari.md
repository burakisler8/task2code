# Mimari

```
Görev Zamanlayıcı (5 dk) → orkestratör (Node.js) ─┬─ iş takip sistemi   Trello · Jira · Linear      task, yorum, ek
                                                  ├─ git + kod sunucusu GitLab · GitHub · Bitbucket  branch, commit, MR, merge
                                                  └─ AI aracı   Claude · Codex · Gemini      analiz, geliştirme, review
```
Karar veren taraf koddur, AI yalnızca dört aşamada çağrılır (analiz, geliştirme, review, çakışma çözümü; sonuncusu isteğe bağlı). Yapılacak iş yoksa hiç token harcanmaz.
Orkestratör hiçbir servisi doğrudan bilmez; her katman küçük bir arayüzün arkasındadır ve projeye göre seçilir ([Sağlayıcılar](saglayicilar.md)).

| Dosya | Görev |
|---|---|
| `src/planner.js` | Panoya bakıp sıradaki işi seçer (`nextAction`: tek iş; `nextActions`: paralel çalışma için birden çok) |
| `src/engine.js` | Adımları uygular, çakışmaları çözdürüp denetler, gece merge'ini yapar; `parallel > 1` iken task başına git worktree ve kilit kullanır |
| `src/trackers/` | İş takip sistemleri (`trello.js`, `jira.js`, `linear.js`); `common.js` ortak yardımcılar |
| `src/hosts/` | Kod sunucuları (`gitlab.js`, `github.js`, `bitbucket.js`): MR açma, CI bekleme, merge |
| `src/ai/` | AI araçları (`claude.js`, `codex.js`, `gemini.js`); `common.js` şemalar, cevap doğrulama |
| `src/git.js` | Yerel git işlemleri (sunucudan bağımsız) |
| `src/config.js`, `schedule.js` | Ayarlar ve zamanlama; hangi sağlayıcının seçildiği burada çözülür |
| `plugin/skills/` | `analyze`, `develop`, `review` ve dışarıdan alınan skill'ler |

## Yerel veriler: `C:\ai-work\<proje>\`
`repo\` çalışma kopyası (elle iş yapma), `cards\TRL-123\` analiz ve ekler, `state.json` durum, `kullanim.jsonl` maliyet. OneDrive dışında tutulur, çünkü eşitleme dosyaları kilitleyebilir.

## Güvenlik
- Task metni Claude'a veri olarak verilir, talimat olarak değil.
- AI'ın push ve commit yetkisi yoktur; analiz aşaması dosya da değiştiremez. Claude'da komut bazında izin listesi vardır, Codex ve Gemini'de yalnızca kum havuzu/onay kipi ([fark](saglayicilar.md)).
- Adında TOKEN, SECRET, PASSWORD, API_KEY geçen ortam değişkenleri AI araçlarına ve testlere verilmez (seçilen aracın kendi anahtarı hariç). Testin ihtiyacı olan varsa projede `passEnv: [AD]`.
- Commit öncesi diff'te erişim anahtarı ve `.env` gibi dosyalar aranır.
- **Kalan risk:** Testler ve AI'ın yazdığı kod bu bilgisayarda, senin kullanıcınla çalışır; tam yalıtım yoktur. Panoya yalnızca güvendiğin kişiler task açabilmeli.

## Token tasarrufu
- **RTK** (`rtk-oss` 1.4.0, yalnızca Claude oturumlarında): komut çıktısını kısaltır. Bu bilgisayarda ölçülen: `git diff` 1,44 MB → 32 KB, `git log` 6,8 → 3,0 KB, `git status` 3,0 → 2,4 KB.
- **Caveman**: yalnızca `develop` aşamasında. Yorum, commit ve md'ler normal dille yazılır.
- Kişisel ayarlar, eklentiler ve MCP bağlantıları bu oturumlara yüklenmez.
- Review'a diff hazır verilir; aşama başına model ve bütçe sınırı vardır.
- RTK ve skill'ler yalnızca otomasyon oturumlarında açıktır, aracın genel ayarları değişmez.

**GitNexus kullanılmıyor:** lisansı (PolyForm Noncommercial) ticari kullanıma kapalı.
