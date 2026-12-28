import type {
  Excerpt,
  PomodoroData,
  StudyCompanionBindings,
  StudyCompanionConcept,
  StudyCompanionData,
  StudyCompanionMethod,
  StudyCompanionPlanItem,
  StudyCompanionQuestion,
  StudySet,
} from '../../shared/types';

export const EMPTY_STUDY_COMPANION: StudyCompanionData = {
  memory: {
    includeInAiChat: true,
    learnerProfile: '',
    concepts: [],
    openQuestions: [],
    updatedAt: 0,
  },
  readingMethods: {
    methods: [],
    bindings: { globalId: null, bySetId: {}, byDocId: {} },
    updatedAt: 0,
  },
  studyPlans: [],
};

export function mergeStudyCompanion(
  local: StudyCompanionData,
  remote: StudyCompanionData
): StudyCompanionData {
  // 1. Memory concepts (merge by id, newest updatedAt wins)
  const conceptMap = new Map<string, StudyCompanionConcept>();
  for (const c of [...(remote.memory?.concepts ?? []), ...(local.memory?.concepts ?? [])]) {
    if (!c?.id || !c.term) continue;
    const prev = conceptMap.get(c.id);
    if (!prev || (c.updatedAt ?? 0) >= (prev.updatedAt ?? 0)) {
      conceptMap.set(c.id, c);
    }
  }

  // 2. Open questions (merge by id)
  const qMap = new Map<string, StudyCompanionQuestion>();
  for (const q of [...(remote.memory?.openQuestions ?? []), ...(local.memory?.openQuestions ?? [])]) {
    if (!q?.id || !q.text) continue;
    const prev = qMap.get(q.id);
    if (!prev || (q.createdAt ?? 0) >= (prev.createdAt ?? 0)) {
      qMap.set(q.id, q);
    }
  }

  const localMemTs = local.memory?.updatedAt ?? 0;
  const remoteMemTs = remote.memory?.updatedAt ?? 0;
  const memWinner = remoteMemTs > localMemTs ? remote.memory : local.memory;

  // 3. Reading methods (merge by id, newest updatedAt wins)
  const mMap = new Map<string, StudyCompanionMethod>();
  for (const m of [...(remote.readingMethods?.methods ?? []), ...(local.readingMethods?.methods ?? [])]) {
    if (!m?.id || !m.name) continue;
    const prev = mMap.get(m.id);
    if (!prev || (m.updatedAt ?? 0) >= (prev.updatedAt ?? 0)) {
      mMap.set(m.id, m);
    }
  }

  const localBindTs = local.readingMethods?.updatedAt ?? 0;
  const remoteBindTs = remote.readingMethods?.updatedAt ?? 0;
  const baseBindings: StudyCompanionBindings = {
    globalId:
      remoteBindTs > localBindTs
        ? (remote.readingMethods?.bindings?.globalId ?? local.readingMethods?.bindings?.globalId ?? null)
        : (local.readingMethods?.bindings?.globalId ?? remote.readingMethods?.bindings?.globalId ?? null),
    bySetId: {
      ...(remoteBindTs > localBindTs ? local.readingMethods?.bindings?.bySetId : remote.readingMethods?.bindings?.bySetId),
      ...(remoteBindTs > localBindTs ? remote.readingMethods?.bindings?.bySetId : local.readingMethods?.bindings?.bySetId),
    },
    byDocId: {
      ...(remoteBindTs > localBindTs ? local.readingMethods?.bindings?.byDocId : remote.readingMethods?.bindings?.byDocId),
      ...(remoteBindTs > localBindTs ? remote.readingMethods?.bindings?.byDocId : local.readingMethods?.bindings?.byDocId),
    },
  };

  // 4. Study plans (merge by id, newest updatedAt/createdAt wins)
  const pMap = new Map<string, StudyCompanionPlanItem>();
  for (const p of [...(remote.studyPlans ?? []), ...(local.studyPlans ?? [])]) {
    if (!p?.id || !p.text) continue;
    const prev = pMap.get(p.id);
    const curTs = p.updatedAt ?? p.createdAt ?? 0;
    const prevTs = prev ? (prev.updatedAt ?? prev.createdAt ?? 0) : -1;
    if (!prev || curTs >= prevTs) {
      pMap.set(p.id, p);
    }
  }

  return {
    memory: {
      includeInAiChat: memWinner?.includeInAiChat !== false,
      learnerProfile:
        (remoteMemTs > localMemTs
          ? remote.memory?.learnerProfile || local.memory?.learnerProfile
          : local.memory?.learnerProfile || remote.memory?.learnerProfile) ?? '',
      concepts: Array.from(conceptMap.values()).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)),
      openQuestions: Array.from(qMap.values()).sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)),
      updatedAt: Math.max(localMemTs, remoteMemTs, Date.now()),
    },
    readingMethods: {
      methods: Array.from(mMap.values()).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)),
      bindings: baseBindings,
      updatedAt: Math.max(localBindTs, remoteBindTs, Date.now()),
    },
    studyPlans: Array.from(pMap.values()).sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)),
    aiHome:
      (remote.aiHome?.updatedAt ?? 0) > (local.aiHome?.updatedAt ?? 0)
        ? remote.aiHome
        : local.aiHome ?? remote.aiHome,
  };
}

function isStandaloneName(name: string): boolean {
  const n = (name || '').trim();
  return n === '单本 PDF' || n === '默认学习集' || n === '单本阅读';
}

function fmtDate(ts?: number): string {
  if (!ts) return '未阅读';
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Generates the auto-synced Markdown mirror placed in Google Drive:
 *   AI系统学习知识库/记忆与进度镜像/philosophique_长期记忆与进度档案.md
 */
export function renderCompanionMirrorMarkdown(opts: {
  studySets: StudySet[];
  companion: StudyCompanionData;
  excerptsCount?: number;
  flashcardsCount?: number;
  pomodoro?: PomodoroData;
  recentExcerpts?: Excerpt[];
}): string {
  const realSets = opts.studySets.filter((s) => !isStandaloneName(s.name));
  const standalone = opts.studySets.filter((s) => isStandaloneName(s.name));
  const totalDocs = opts.studySets.reduce((acc, s) => acc + s.docs.length, 0);
  const nowStr = new Date().toLocaleString('zh-CN');

  const lines: string[] = [];
  lines.push('---');
  lines.push('app: philosophique');
  lines.push('synced: true');
  lines.push(`updated_at: "${nowStr}"`);
  lines.push(`study_sets: ${realSets.length}`);
  lines.push(`total_docs: ${totalDocs}`);
  if (typeof opts.excerptsCount === 'number') lines.push(`excerpts: ${opts.excerptsCount}`);
  if (typeof opts.flashcardsCount === 'number') lines.push(`flashcards: ${opts.flashcardsCount}`);
  lines.push('---');
  lines.push('');
  lines.push('# philosophique 长期记忆与进度档案（云盘自动镜像）');
  lines.push('');
  lines.push(`> 最近同步：${nowStr} · 由 **philosophique** 自动维护，电脑端与安卓平板共享同一份记忆。`);
  lines.push('');

  lines.push('## 一、个人学习概览');
  lines.push(`- 学习集 **${realSets.length}** 个 · 文档 **${totalDocs}** 份`);
  if (opts.companion.memory.learnerProfile.trim()) {
    lines.push(`- **研究偏好 / 画像**：${opts.companion.memory.learnerProfile.trim()}`);
  }
  if (opts.pomodoro && Array.isArray(opts.pomodoro.sessions)) {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const today = opts.pomodoro.sessions.filter((s) => s.mode === 'focus' && s.completedAt >= startOfDay.getTime());
    const mins = today.reduce((acc, s) => acc + s.durationMinutes, 0);
    lines.push(`- 今日番茄：**${today.length}** 轮（${mins} 分钟）`);
  }
  lines.push('');

  if (opts.companion.studyPlans.length > 0) {
    lines.push('## 二、详细学习计划');
    for (const p of opts.companion.studyPlans.slice(0, 20)) {
      lines.push(`- [${p.done ? 'x' : ' '}] ${p.tag ? `\`${p.tag}\` ` : ''}${p.text}`);
    }
    lines.push('');
  }

  lines.push('## 三、全书库阅读进度');
  const writeSet = (s: StudySet, title: string) => {
    lines.push(`### ${title}（${s.docs.length} 份）`);
    const docs = [...s.docs].sort((a, b) => (b.lastReadAt ?? 0) - (a.lastReadAt ?? 0));
    for (const d of docs) {
      const pg = d.lastPage && d.lastPage > 0 ? d.lastPage : 1;
      const tot = d.pageCount && d.pageCount > 0 ? d.pageCount : 0;
      const pct = tot > 0 ? `（约 ${Math.min(100, Math.round((pg / tot) * 100))}%）` : '';
      lines.push(`- **《${d.title}》** — ${tot > 0 ? `P.${pg}/${tot}${pct}` : `P.${pg}`} · 最近阅读：${fmtDate(d.lastReadAt)}`);
    }
    lines.push('');
  };
  for (const s of realSets) writeSet(s, s.name);
  for (const s of standalone) {
    if (s.docs.length > 0) writeSet(s, '单本阅读书架');
  }

  lines.push('## 四、长期记忆：关键概念与掌握状态');
  const concepts = opts.companion.memory.concepts ?? [];
  if (concepts.length === 0) {
    lines.push('- （暂未录入概念）\n');
  } else {
    const groups: Array<['fuzzy' | 'learning' | 'mastered', string]> = [
      ['fuzzy', '仍模糊'],
      ['learning', '理解中'],
      ['mastered', '已掌握'],
    ];
    for (const [k, label] of groups) {
      const items = concepts.filter((c) => c.mastery === k);
      if (items.length === 0) continue;
      lines.push(`### ${label}（${items.length}）`);
      for (const c of items) {
        const meta = [c.studySetName, c.source].filter(Boolean).join(' · ');
        lines.push(`- **${c.term}**${c.note ? `：${c.note}` : ''}${meta ? ` _(${meta})_` : ''}`);
      }
    }
    lines.push('');
  }

  lines.push('## 五、待深挖问题与薄弱点');
  const qs = opts.companion.memory.openQuestions ?? [];
  if (qs.length === 0) {
    lines.push('- （暂无待深挖问题）');
  } else {
    for (const q of qs) {
      lines.push(`- [ ] ${q.text}${q.source ? ` _(${q.source})_` : ''}`);
    }
  }
  lines.push('');

  lines.push('## 六、已同步的伴读方法');
  const ms = opts.companion.readingMethods.methods ?? [];
  if (ms.length === 0) {
    lines.push('- （暂无）');
  } else {
    for (const m of ms) {
      lines.push(`- **${m.name}**`);
    }
  }

  return lines.join('\n');
}
