# Güvenlik / Security (task2code)

Bu araç kod yazar, commit'ler ve push eder; bu yüzden güvenlik açıkları ciddiye alınır.

**Açık bildirmek için** herkese açık issue açma. Deponun *Security → Report a vulnerability* (özel güvenlik bildirimi) bağlantısını kullan. Mümkünse şunları yaz: etkilenen sürüm/dosya, adımlar, beklenen ve gerçekleşen etki.

*To report a vulnerability, do not open a public issue; use the repository's private "Report a vulnerability" form.*

## Kapsam
- AI'a verilen ortamdan anahtar sızması (`safeEnv`), prompt-injection ile veri bloğundan çıkma, review'ın test dışı dosya değiştirmesi, commit öncesi anahtar taraması atlatma, webhook gizli değerinin doğrulanması, panel çıktısında XSS.
- Kapsam dışı: seçtiğin AI aracının kendi güvenlik sınırları. Codex ve Gemini'de komut izin listesi yoktur; güvenmediğin repoda Claude ya da `sandbox: docker` kullan ([docs/saglayicilar.md](docs/saglayicilar.md)).

## Kullanırken
- Anahtarları yalnızca ortam değişkeninde tut, `config.yaml`'a yazma.
- Önce `dryRun: true` ve bir deneme panosuyla başla; `merge.mode: approval` ile insan onayı iste.
- `merge.conflicts: ai` ile AI'ın çözdüğü gece çakışması her zaman insan onayına bağlanır.
