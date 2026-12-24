# Katkı / Contributing (task2code)

- Kurulum: `npm install`, test: `npm test` (gerçek git depoları, sahte takipçi/sunucu/AI kullanır; yaklaşık 1 dk).
- Davranış değişirse ilgili test ve `docs/` da güncellenir. Kod yorumları ve dokümanlar Türkçe; İngilizce karşılığı `README.en.md` ve `SKILL.en.md`.
- `engine.js` ve `planner.js` belirli bir servisi bilmez; servise özgü kod yalnızca `src/trackers/`, `src/hosts/`, `src/ai/` içinde olur. Yeni sağlayıcı: [docs/saglayicilar.md](docs/saglayicilar.md).
- Commit, push, merge ve task taşıma orkestratörde kalır; AI oturumuna bu yetkiler verilmez.
- Commit, branch, MR ve task yorumlarında araç adı veya imza olmaz.
- Anahtarlar, şirket adları ve gerçek adresler hiçbir dosyaya yazılmaz (testlerde `ornek` alan adları kullan).

*English: run `npm test`, update tests and docs with behavior changes, keep service-specific code in the provider folders, never commit keys or real company data.*
