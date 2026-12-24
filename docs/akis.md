# Task akışı

| Sütun | Kim taşır | Ne olur |
|---|---|---|
| Backlog | QA | Sistem dokunmaz |
| Todo | QA | Kontrol saatinde sıraya alınır |
| Analyze | Sistem | Kod incelenir, `TRL-123.md` yazılır, gerekirse soru sorulur |
| Doing | Sistem | Geliştirme. Projede aynı anda tek task |
| Review | Sistem | Ayrı bir oturum inceler, eksik testleri yazar |
| Fix | Sistem | Günlük branch'e commit + push |
| Test | Sistem | Test komutu çalışır; geçen task gece merge'ini bekler |
| Release | Sistem | Ana branch'e merge doğrulandı |

## Sıra
1. Önce Todo'daki bütün task'lar analiz edilir; sorular QA'e erken ulaşır.
2. Cevabı eksik olmayan task'lar sırayla geliştirilir.
3. `parallel: N` (1-8) ayarında en fazla N task aynı anda ilerler; her biri kendi git worktree'sinde çalışır ve işi bitince günlük branch'e girer ([Ek özellikler](ozellikler.md#paralel-çalışma)). Varsayılan 1: sırayla.
4. Cevap bekleyen task diğerlerini durdurmaz. Cevaplar Todo saatini beklemeden, her turda (5 dk) kontrol edilir.

## QA için
- Task'ta şunlar olsun: ne yapıldı, ne oldu, ne bekleniyordu. Ekran görüntüsü ve log ekleri de okunur (10 dosya, dosya başına 10 MB).
- Soruları task'a yorum yazarak cevapla: "1: A, 2: öneri uygun".
- **`blocked` etiketi** sistemin takıldığını gösterir. Bilgiyi yorum olarak yaz, etiketi kaldır; kaldığı yerden sürer.
- Test'teki işi beğenmediysen nedenini yorum yazıp task'ı Doing'e al.
- Release'teki task'ta sorun varsa yorum yazıp Todo'ya al.
- Todo'dan geçmemiş task'lara dokunulmaz. Task'ı elle Doing'e koymak işi başlatmaz.

## Geri dönüşler
| Durum | Sonuç |
|---|---|
| Review sorun buldu | Doing'e döner; 3. turda `blocked` |
| Test düştü | Hata özetiyle Doing'e döner; 3. denemede `blocked` |
| Geliştirirken karar gerekti | Yarım iş saklanır, task Analyze'a dönüp soru sorar |
| Bütçe bitti, değişiklik oluşmadı, kodda anahtar bulundu | `blocked` |
| Aynı adım 3 kez hata verdi | `blocked` |

Etiketleme: task'ı açan kişi, bulunamazsa projedeki `mention`. Yorumlar bağlı hesaptan yazılır; o hesabın kendi açtığı task'larda takip sistemi bildirim göndermeyebilir. Kişi anması sisteme göre yapılır (Trello `@kullanıcı`, Jira hesap anması, Linear `@ad`).
