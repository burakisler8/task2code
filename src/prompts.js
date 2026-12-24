const L = {
  tr: {
    task: 'Task', title: 'task_basligi', desc: 'task_aciklamasi', checklists: 'kontrol_listeleri', comments: 'yorumlar', other: 'diger_ekler',
    prev: 'onceki_analiz', note: 'not', analysis: 'analiz', fixes: 'duzeltilecekler', diff: 'diff', notes: 'proje_notlari',
    empty: '(boş)', files: 'Task\'taki ekler (Read ile aç):', testCmd: 'Test komutu',
    analyzeUpdate: 'Yeni yorumlara göre analizi güncelle. Kararları "Kararlar" bölümüne işle. Hâlâ cevapsız kalan ve geliştirmeyi engelleyen soru varsa yalnızca onu sor.',
    analyzeNew: 'Bu task\'ı analiz et.',
    hasWork: 'Bu task için daha önce yazılmış kod çalışma alanında duruyor (git diff HEAD ile gör). Sıfırdan başlama, onun üzerinden devam et.',
    committed: 'Bu task\'ın önceki commit\'leri branch\'te; yalnızca eksik kalanı düzelt.',
    develop: 'Geliştirmeyi yap.',
    cut: 'Diff uzun olduğu için kesildi; kalanını `git diff --cached -- <dosya>` ile oku.',
    review: 'Değişikliği incele ve eksik testleri yaz.',
    files2: 'cakisan_dosyalar', tasks: 'branch_taskleri', mainLog: 'karsi_taraf_degisiklikleri',
    resolve: 'Çakışmayı çöz. Yalnızca listelenen dosyaları değiştir.', where: 'Çakışma yeri',
  },
  en: {
    task: 'Task', title: 'task_title', desc: 'task_description', checklists: 'checklists', comments: 'comments', other: 'other_attachments',
    prev: 'previous_analysis', note: 'note', analysis: 'analysis', fixes: 'fixes_needed', diff: 'diff', notes: 'project_notes',
    empty: '(empty)', files: 'Task attachments (open with Read):', testCmd: 'Test command',
    analyzeUpdate: 'Update the analysis using the new comments. Record decisions in the "Decisions" section. If a blocking question is still unanswered, ask only that.',
    analyzeNew: 'Analyze this task.',
    hasWork: 'Code written earlier for this task is still in the working tree (see it with git diff HEAD). Do not start from scratch; continue from it.',
    committed: "This task's earlier commits are on the branch; fix only what is still missing.",
    develop: 'Do the development.',
    cut: 'The diff was cut because it is long; read the rest with `git diff --cached -- <file>`.',
    review: 'Review the change and write the missing tests.',
    files2: 'conflicted_files', tasks: 'branch_tasks', mainLog: 'other_side_changes',
    resolve: 'Resolve the conflict. Change only the listed files.', where: 'Conflict location',
  },
};
const lang = (ctx) => L[ctx.lang] ?? L.tr;

const list = (items) => items.map((i) => `- ${i}`).join('\n');

/** Bizim etiket adlarımız dışarıdan gelen metinde (büyük/küçük harf, boşluk fark etmez) etiketi bozamaz. */
const OUR_TAGS = [...new Set(Object.values(L).flatMap((l) => [l.title, l.desc, l.checklists, l.comments, l.other, l.prev, l.note, l.analysis, l.fixes, l.diff, l.notes, l.files2, l.tasks, l.mainLog]))];
const TAG = new RegExp(`<(\\s*/?\\s*)(${OUR_TAGS.join('|')})(?=[\\s>/])`, 'gi');
export const neutralize = (text) => String(text).replace(TAG, '<​$1$2');

/** Task içeriği dışarıdan gelir: yapay zekâya talimat olarak değil, sınırları belli veri olarak verilir. */
function data(name, text, ctx) {
  return `<${name}>\n${neutralize(text || lang(ctx).empty)}\n</${name}>`;
}

function taskBlock(ctx) {
  const l = lang(ctx);
  return [
    `${l.task}: ${ctx.ticket}`,
    data(l.title, ctx.card.name, ctx),
    data(l.desc, ctx.card.desc, ctx),
    ctx.checklists && data(l.checklists, ctx.checklists, ctx),
    ctx.comments.length && data(l.comments, ctx.comments.map((c) => `[${c.date.slice(0, 16)}] ${c.author}: ${c.text}`).join('\n\n'), ctx),
    ctx.files.length && `${l.files}\n${list(ctx.files)}`,
    ctx.links.length && data(l.other, list(ctx.links), ctx),
    ctx.notes && data(l.notes, ctx.notes, ctx),
  ].filter(Boolean).join('\n\n');
}

export function analyzePrompt(ctx) {
  const l = lang(ctx);
  return [taskBlock(ctx), ctx.analysis && data(l.prev, ctx.analysis, ctx), ctx.note && data(l.note, ctx.note, ctx), ctx.analysis ? l.analyzeUpdate : l.analyzeNew]
    .filter(Boolean).join('\n\n');
}

export function developPrompt(ctx) {
  const l = lang(ctx);
  return [taskBlock(ctx), data(l.analysis, ctx.analysis, ctx),
    ctx.hasWork && l.hasWork,
    ctx.committed && l.committed,
    ctx.feedback && data(l.fixes, ctx.feedback, ctx),
    `${l.testCmd}: ${ctx.testCommand}`, l.develop,
  ].filter(Boolean).join('\n\n');
}

const MAX_DIFF = 80_000;
export function reviewPrompt(ctx) {
  const l = lang(ctx);
  const cut = ctx.diff.length > MAX_DIFF;
  return [taskBlock({ ...ctx, files: [], links: [] }), data(l.analysis, ctx.analysis, ctx),
    data(l.diff, cut ? ctx.diff.slice(0, MAX_DIFF) : ctx.diff, ctx),
    cut && l.cut,
    `${l.testCmd}: ${ctx.testCommand}`, l.review,
  ].filter(Boolean).join('\n\n');
}

/** ctx: { lang, ticket, where, files, tasks: [{ticket,title,summary}], mainLog, testCommand, notes } */
export function resolvePrompt(ctx) {
  const l = lang(ctx);
  return [`${l.where}: ${ctx.where}`,
    data(l.files2, list(ctx.files), ctx),
    data(l.tasks, ctx.tasks.map((t) => `${t.ticket}: ${t.title ?? ''}${t.summary ? ` | ${t.summary}` : ''}`).join('\n'), ctx),
    data(l.mainLog, ctx.mainLog, ctx),
    ctx.notes && data(l.notes, ctx.notes, ctx),
    `${l.testCmd}: ${ctx.testCommand}`, l.resolve,
  ].filter(Boolean).join('\n\n');
}
