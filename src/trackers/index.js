import trello from './trello.js';
import jira from './jira.js';
import linear from './linear.js';

/**
 * İş takip sistemleri. Yenisini eklemek için bir dosya yaz, buraya ekle (docs/saglayicilar.md).
 *
 * Bir takipçi şu yöntemleri sağlar (kart biçimi: { id, idShort, key?, name, desc, url, idList, pos, labels: [{ name }] }):
 *   lists(), cards({ skip }), move(id, listId), comment(id, metin), humanComments(id) → [{ date, author, text }],
 *   creatorUsername(id), mention(kullanici), checklists(id), setBlocked(id), downloadAttachments(id, klasor),
 *   check() → { ok, detail }, createList(ad) (isteğe bağlı).
 * Modül tarafı: type, nativeKeys (kartın kendi anahtarı var mı: PROJ-12), validate(cfg), identity(cfg), create(cfg).
 */
export const TRACKERS = Object.fromEntries([trello, jira, linear].map((t) => [t.type, t]));
