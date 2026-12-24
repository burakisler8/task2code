# Kalite standartları

Uygulanan kuralların aslı `plugin/skills/` altındadır; değiştirmek için oradaki dosyayı düzenle. Repoya özel kurallar o reponun kendi `CLAUDE.md` dosyasına yazılır, sistem onu da okur.

## Bir task ne zaman bitti sayılır?
1. Analizdeki kabul ölçütlerinin hepsi karşılandı.
2. Yeni davranışın testi var; hata düzeltmesinde hatayı yakalayan test var.
3. Kodu yazmayan ayrı bir oturum onayladı.
4. Test komutu günlük branch'te geçti.
5. Merge öncesi, bütün task'lar bir aradayken yeniden geçti.

## Review neye bakar?
Doğruluk ve sınır değerler, değişen kodun diğer kullanıcıları, güvenlik (girdi, yetki, enjeksiyon, gizli veri), veri kaybı, gereksiz kod, testlerin gerçekten bir şey sınaması. Zevk meselesi olan konular task'ı geri döndürmez.

Review yalnızca test dosyası yazabilir; başka dosyaya dokunursa sistem geri alır.

## Dışarıdan alınan skill'ler
`test-driven-development`, `systematic-debugging`, `verification-before-completion` (superpowers, MIT) ve `caveman` (Apache-2.0). Kaynak ve lisanslar: `plugin/licenses/`. superpowers'ın tamamı alınmadı: beyin fırtınası ve plan onayı adımları insansız çalışmada takılır ve token harcar.

## İsteğe bağlı
- Büyük veya riskli MR'da (Claude Code kullanıyorsan) içinde `/code-review` ve `/security-review` elle çalıştırılabilir.
- Repo diline uygun resmî LSP eklentisi elle kurulabilir (ör. `typescript-lsp`, `csharp-lsp`, `kotlin-lsp`); otomasyon oturumlarında varsayılan olarak yoktur.
