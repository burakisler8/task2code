# Task → kod otomasyonu
İş takip sistemindeki (Trello, Jira, Linear) task'ları AI ile (Claude, Codex, Gemini) geliştirip kod sunucusuna (GitLab, GitHub, Bitbucket) gönderen Node.js orkestratörü. Bağımlılık: yalnızca `yaml`.

- Ek özellikler (dil, bildirim, panel, geri alma, ekran görüntüsü, sandbox, webhook): `docs/ozellikler.md`.
- Önce `docs/mimari.md`, davranış için `docs/akis.md` ve `docs/git-kurallari.md`; sağlayıcılar ve yenisini ekleme için `docs/saglayicilar.md`.
- Test: `npm test` (akış testleri gerçek git deposu, sahte takipçi/sunucu/AI kullanır; sağlayıcı testleri sahte HTTP ve komut çalıştırıcı kullanır). Davranış değişirse test ve ilgili doküman da güncellenir.
- Sıradaki işi `planner.js` seçer ve yan etkisi yoktur; yan etkiler `engine.js` içindedir.
- `engine.js` ve `planner.js` belirli bir servisi bilmez; yalnızca `src/trackers/`, `src/hosts/`, `src/ai/` arayüzlerini kullanır. Servise özgü kod yalnızca o klasörlerde olur.
- Commit, push, merge ve task taşıma orkestratörde kalır; AI oturumuna bu yetkiler verilmez.
- Commit, branch, MR ve task yorumlarında araç adı veya imza bulunmaz.
- Anahtarlar yalnızca ortam değişkeninde (`TRELLO_*`, `JIRA_*`, `LINEAR_API_KEY`, `BITBUCKET_*`, AI araçlarının kendi anahtarları); dosyaya yazılmaz.
- Kod yorumları ve dokümanlar Türkçe.
