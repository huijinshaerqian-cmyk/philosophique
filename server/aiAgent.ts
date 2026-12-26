// Full-Permission AI Study Agent:
// Reads the entire StudyReader workspace (StudySets, Docs, Excerpts, Lookup History,
// Flashcards, Pomodoro) and autonomously executes library organization, word lookup,
// flashcard creation, mindmap/Markdown writing, and Pomodoro launching.

import type {
  AiAgentActionResult,
  AiAgentPermissions,
  AiAgentResponse,
  StudySet,
  TranslateLookupResult,
} from '../shared/types';
import {
  addLookupHistory,
  createExcerptsBatch,
  createFlashcard,
  createInitialSm2,
  createStudySet,
  getStudySet,
  isRecord,
  listExcerpts,
  listFlashcards,
  listLookupHistory,
  listMarkdownNotes,
  listStudySets,
  loadPomodoroData,
  markLookupHistoryCardCreated,
  moveDocBetweenStudySets,
  updateDoc,
  updateStudySet,
  upsertMarkdownNote,
} from './storage';

export interface AgentChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface AgentDependencies {
  chatCompletion: (
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
    opts?: { temperature?: number; maxTokens?: number }
  ) => Promise<{ content: string; model: string }>;
  extractJson: (raw: string) => unknown;
  translateWord: (text: string, targetLang?: string) => Promise<TranslateLookupResult | null>;
}

const DEFAULT_PERMISSIONS: AiAgentPermissions = {
  library: true,
  lookup: true,
  flashcards: true,
  notesAndMindmap: true,
  pomodoro: true,
  autoExecute: true,
};

const MINDMAP_COLORS = ['#e6b84c', '#52a675', '#4a90d9', '#de6464', '#967adc'];

function parseSimpleMarkdownToNodes(
  markdown: string,
  docId: string,
  docTitle: string,
  defaultPage = 1
): Array<Record<string, unknown>> {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const nodes: Array<Record<string, unknown>> = [];
  const stack: Array<{ depth: number; tempId: string; color: string }> = [];
  let seq = 0;
  let branchIdx = 0;

  const nextColor = () => {
    const c = MINDMAP_COLORS[branchIdx % MINDMAP_COLORS.length];
    branchIdx += 1;
    return c;
  };

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;

    const hMatch = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (hMatch) {
      const level = hMatch[1].length;
      const text = hMatch[2].trim();
      while (stack.length > 0 && stack[stack.length - 1].depth >= level) stack.pop();
      const parent = stack[stack.length - 1];
      const color = parent ? parent.color : nextColor();
      const tempId = `ag_${++seq}`;
      nodes.push({
        tempId,
        parentTempId: parent?.tempId ?? null,
        anchor: { docId, docTitle, page: defaultPage },
        kind: 'text',
        title: text,
        isTitleOnly: true,
        text,
        color,
        tags: ['AI脑图'],
      });
      stack.push({ depth: level, tempId, color });
      continue;
    }

    const lMatch = /^([ \t]*)(?:[-*+]|\d+[.)])\s+(.+)$/.exec(raw);
    if (lMatch) {
      const indent = Math.floor(lMatch[1].replace(/\t/g, '  ').length / 2);
      const depth = 10 + indent;
      const body = lMatch[2].trim();
      while (stack.length > 0 && stack[stack.length - 1].depth >= depth) stack.pop();
      const parent = stack[stack.length - 1];
      const color = parent ? parent.color : nextColor();
      const tempId = `ag_${++seq}`;
      const boldSplit = /^\*\*(.+?)\*\*\s*(?:[：:]|\s+[-—–]\s+)\s*(.+)$/.exec(body);
      nodes.push({
        tempId,
        parentTempId: parent?.tempId ?? null,
        anchor: { docId, docTitle, page: defaultPage },
        kind: 'text',
        ...(boldSplit ? { title: boldSplit[1].trim(), text: boldSplit[2].trim() } : { text: body }),
        color,
        tags: ['AI脑图'],
      });
      stack.push({ depth, tempId, color });
    }
  }
  return nodes;
}

function findSetByIdOrName(sets: StudySet[], setId?: string, setName?: string): StudySet | null {
  if (setId) {
    const byId = sets.find((s) => s.id === setId);
    if (byId) return byId;
  }
  if (setName) {
    const key = setName.trim().toLowerCase();
    const byName = sets.find((s) => s.name.trim().toLowerCase() === key);
    if (byName) return byName;
  }
  return null;
}

function buildWorkspaceSnapshot(activeSetId?: string, activeDocId?: string): string {
  const sets = listStudySets();
  const effectiveSetId =
    activeSetId && sets.some((s) => s.id === activeSetId) ? activeSetId : sets[0]?.id;
  const excerpts = effectiveSetId ? listExcerpts(effectiveSetId) : [];
  const cards = effectiveSetId ? listFlashcards(effectiveSetId) : [];
  const lookups = listLookupHistory();
  const pom = loadPomodoroData();

  const now = Date.now();
  const dueCards = cards.filter((c) => c.sm2.dueAt <= now).length;
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const todayFocus = pom.sessions.filter(
    (s) => s.mode === 'focus' && s.completedAt >= todayStart.getTime()
  );
  const todayMinutes = todayFocus.reduce((acc, s) => acc + s.durationMinutes, 0);

  const lines: string[] = [];
  lines.push(`【当前激活学习集】${effectiveSetId || '无'}${activeDocId ? ` | 当前文档ID: ${activeDocId}` : ''}`);
  lines.push(`【学习集与全部文档（共 ${sets.length} 个学习集）】`);
  for (const s of sets) {
    lines.push(`- 学习集 [${s.id}] 「${s.name}」(${s.docs.length} 份文档):`);
    for (const d of s.docs.slice(0, 40)) {
      lines.push(
        `  * 文档 [${d.id}] 标题="${d.title}" 文件名="${d.filename}" 格式=${d.format || 'pdf'} 页数=${d.pageCount || '?'} 读至P.${d.lastPage || 1}`
      );
    }
    if (s.docs.length > 40) lines.push(`  * ... 其余 ${s.docs.length - 40} 份文档`);
  }

  lines.push('');
  lines.push(`【当前学习集摘录/脑图（共 ${excerpts.length} 条，展示最近 35 条）】`);
  for (const ex of excerpts.slice(-35)) {
    const t = ex.title ? `[标题:${ex.title}] ` : '';
    const txt = (ex.text || '').replace(/\s+/g, ' ').slice(0, 140);
    const note = ex.comment ? ` (批注:${ex.comment.slice(0, 60)})` : '';
    lines.push(`- (${ex.anchor.docId} P.${ex.anchor.page}) ${t}${txt}${note}`);
  }

  lines.push('');
  lines.push(`【最近查词生词本（共 ${lookups.length} 条，展示最近 30 条）】`);
  for (const l of lookups.slice(0, 30)) {
    lines.push(
      `- "${l.sourceText}"${l.phonetic ? ` ${l.phonetic}` : ''} (${l.detectedLang}) -> ${l.translation}${l.cardCreated ? ' [已制卡]' : ' [未制卡]'}`
    );
  }

  lines.push('');
  lines.push(
    `【闪卡与番茄钟状态】当前学习集闪卡 ${cards.length} 张（${dueCards} 张到期复习）；今日已完成专注 ${todayFocus.length} 轮共 ${todayMinutes} 分钟。`
  );

  return lines.join('\n');
}

function buildSystemPrompt(perms: AiAgentPermissions): string {
  const allowed: string[] = [];
  if (perms.library) {
    allowed.push(
      `- create_study_set: { "name": "学习集名称", "description": "简介(可选)" }`,
      `- rename_study_set: { "setId": "学习集ID", "name": "新名称" }`,
      `- rename_doc: { "setId": "学习集ID", "docId": "文档ID", "title": "干净整洁的新书名" }`,
      `- move_doc: { "fromSetId": "原学习集ID", "docId": "文档ID", "toSetId": "目标学习集ID(可选)", "toSetName": "目标学习集名称(不存在会自动创建)" }`
    );
  }
  if (perms.lookup) {
    allowed.push(
      `- lookup_words: { "words": ["单词或短语1", "单词2"], "targetLang": "zh-CN(可选)" }`
    );
  }
  if (perms.flashcards) {
    allowed.push(
      `- create_flashcards: { "setId": "目标学习集ID(默认当前)", "docId": "关联文档ID(可选)", "cards": [{ "type": "qa"|"cloze", "front": "正面问题/生词(挖空用{{c1::关键词}})", "back": "背面答案与解析", "tags": ["标签"], "page": 1 }] }`
    );
  }
  if (perms.notesAndMindmap) {
    allowed.push(
      `- create_mindmap_from_markdown: { "setId": "学习集ID(默认当前)", "docId": "文档ID(可选)", "markdown": "## 主题\\n- **要点**：内容", "replaceDoc": false }`,
      `- write_markdown_note: { "setId": "学习集ID(默认当前)", "scopeKey": "set 或 具体docId", "content": "Markdown笔记正文", "mode": "append"|"replace" }`
    );
  }
  if (perms.pomodoro) {
    allowed.push(
      `- start_pomodoro: { "minutes": 25, "label": "专注目标(例如: 精读《纯粹现象学通论》)", "setId": "学习集ID(可选)", "docId": "文档ID(可选)" }`
    );
  }

  return [
    '你是 StudyReader 内置的全权限个人研学管家，直接管理用户的书架、学习集、查词生词本、批注脑图、Markdown 笔记、FSRS 闪卡与专注番茄钟。',
    '请严格输出一个合法 JSON 对象（不要在 JSON 外面加多余解释，或使用 ```json ... ``` 包裹）：',
    '{',
    '  "reply": "用简洁自然、克制、无废话的中文向用户汇报你做了什么或回答问题",',
    '  "actions": [',
    '    { "tool": "工具名", "args": { ... } }',
    '  ]',
    '}',
    '',
    '当前已授权可调用的工具：',
    allowed.length > 0 ? allowed.join('\n') : '（当前未开启写入权限，仅回复建议，actions 留空数组 []）',
    '',
    '执行规范：',
    '1. 只能使用上方工作区快照里真实存在的 setId / docId，切勿编造 ID。',
    '2. 整理书架/重命名书名时，主动清除 (z-library.sk, 1lib.sk)、(Z-Library)、多余下划线与 .pdf 后缀，保留作者、译者与精准书名。',
    '3. 移动多本同主题书籍到新分类时，可以直接用 move_doc 传 toSetName，系统会自动创建同名学习集并完整迁移文件、批注、闪卡与笔记。',
    '4. 制作生词闪卡时，正面写「外语词 /音标/」，背面写「精准中文义 + 词性解释 + 简短例句」，标签加 "生词本"。',
    '5. 如果只是回答问题不需要修改数据，actions 返回 []。',
  ].join('\n');
}

export async function runStudyAgent(
  params: {
    message: string;
    activeSetId?: string;
    activeDocId?: string;
    history?: AgentChatTurn[];
    permissions?: Partial<AiAgentPermissions>;
  },
  deps: AgentDependencies
): Promise<AiAgentResponse> {
  const perms: AiAgentPermissions = { ...DEFAULT_PERMISSIONS, ...(params.permissions ?? {}) };
  const snapshot = buildWorkspaceSnapshot(params.activeSetId, params.activeDocId);
  const systemPrompt = buildSystemPrompt(perms);

  const historyMsgs = (params.history ?? [])
    .slice(-8)
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content.trim())
    .map((m) => ({ role: m.role, content: m.content.slice(0, 1500) }));

  const aiResult = await deps.chatCompletion(
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: `【实时工作区状态】\n${snapshot}` },
      ...historyMsgs,
      { role: 'user', content: params.message },
    ],
    { temperature: 0.25, maxTokens: 3200 }
  );

  const parsed = deps.extractJson(aiResult.content);
  let reply = aiResult.content.trim();
  let rawActions: Array<{ tool: string; args: Record<string, unknown> }> = [];

  if (isRecord(parsed)) {
    if (typeof parsed.reply === 'string' && parsed.reply.trim()) {
      reply = parsed.reply.trim();
    }
    if (Array.isArray(parsed.actions)) {
      rawActions = parsed.actions
        .filter((a): a is Record<string, unknown> => isRecord(a) && typeof a.tool === 'string')
        .map((a) => ({
          tool: String(a.tool).trim(),
          args: isRecord(a.args) ? a.args : {},
        }));
    }
  }

  const actions: AiAgentActionResult[] = [];
  let mutated = false;
  let startPomodoro: AiAgentResponse['startPomodoro'];

  const allSetsAtStart = listStudySets();
  const defaultSetId =
    params.activeSetId && allSetsAtStart.some((s) => s.id === params.activeSetId)
      ? params.activeSetId
      : allSetsAtStart[0]?.id;

  // Execute each requested tool immediately (Full-auto mode)
  for (const act of rawActions.slice(0, 40)) {
    const { tool, args } = act;
    try {
      if (tool === 'create_study_set') {
        if (!perms.library) {
          actions.push({ tool, ok: false, summary: '未开启「书架与学习集管理」权限' });
          continue;
        }
        const name = typeof args.name === 'string' ? args.name.trim() : '';
        if (!name) continue;
        const existing = findSetByIdOrName(listStudySets(), undefined, name);
        if (existing) {
          actions.push({ tool, ok: true, summary: `复用已有学习集「${existing.name}」` });
        } else {
          const desc = typeof args.description === 'string' ? args.description.trim() : '';
          const created = createStudySet(name, desc);
          mutated = true;
          actions.push({ tool, ok: true, summary: `新建学习集「${created.name}」` });
        }
      } else if (tool === 'rename_study_set') {
        if (!perms.library) {
          actions.push({ tool, ok: false, summary: '未开启「书架与学习集管理」权限' });
          continue;
        }
        const setId = typeof args.setId === 'string' ? args.setId : '';
        const name = typeof args.name === 'string' ? args.name.trim() : '';
        if (!setId || !name) continue;
        const updated = updateStudySet(setId, { name });
        if (updated) {
          mutated = true;
          actions.push({ tool, ok: true, summary: `重命名学习集 →「${updated.name}」` });
        } else {
          actions.push({ tool, ok: false, summary: `未找到学习集 ${setId}` });
        }
      } else if (tool === 'rename_doc') {
        if (!perms.library) {
          actions.push({ tool, ok: false, summary: '未开启「书架与学习集管理」权限' });
          continue;
        }
        const setId = typeof args.setId === 'string' ? args.setId : defaultSetId || '';
        const docId = typeof args.docId === 'string' ? args.docId : '';
        const title = typeof args.title === 'string' ? args.title.trim() : '';
        if (!docId || !title) continue;
        // Locate doc even if it was just moved by a prior action
        const setsNow = listStudySets();
        const ownerSet =
          setsNow.find((s) => s.id === setId && s.docs.some((d) => d.id === docId)) ||
          setsNow.find((s) => s.docs.some((d) => d.id === docId));
        if (!ownerSet) {
          actions.push({ tool, ok: false, summary: `未找到文档 ${docId}` });
          continue;
        }
        const updated = updateDoc(ownerSet.id, docId, { title });
        if (updated) {
          mutated = true;
          actions.push({ tool, ok: true, summary: `整理书名 →《${updated.title}》` });
        }
      } else if (tool === 'move_doc') {
        if (!perms.library) {
          actions.push({ tool, ok: false, summary: '未开启「书架与学习集管理」权限' });
          continue;
        }
        const docId = typeof args.docId === 'string' ? args.docId : '';
        const setsNow = listStudySets();
        const fromSet =
          (typeof args.fromSetId === 'string'
            ? setsNow.find((s) => s.id === args.fromSetId && s.docs.some((d) => d.id === docId))
            : null) || setsNow.find((s) => s.docs.some((d) => d.id === docId));
        if (!fromSet || !docId) {
          actions.push({ tool, ok: false, summary: `未找到要移动的文档 ${docId}` });
          continue;
        }
        const toSetIdArg = typeof args.toSetId === 'string' ? args.toSetId.trim() : '';
        const toSetNameArg = typeof args.toSetName === 'string' ? args.toSetName.trim() : '';
        let targetSet = findSetByIdOrName(setsNow, toSetIdArg || undefined, toSetNameArg || undefined);
        if (!targetSet && toSetNameArg) {
          targetSet = createStudySet(toSetNameArg, 'AI 自动归类创建');
          mutated = true;
        }
        if (!targetSet) {
          actions.push({ tool, ok: false, summary: '未指定有效的目标学习集' });
          continue;
        }
        if (targetSet.id === fromSet.id) {
          actions.push({ tool, ok: true, summary: `《${fromSet.docs.find((d) => d.id === docId)?.title || docId}》已在「${targetSet.name}」` });
          continue;
        }
        const moved = moveDocBetweenStudySets(fromSet.id, targetSet.id, docId);
        if (moved) {
          mutated = true;
          actions.push({
            tool,
            ok: true,
            summary: `移动《${moved.doc.title}》→「${targetSet.name}」`,
            detail:
              moved.movedExcerpts > 0 || moved.movedCards > 0
                ? `已同步迁移 ${moved.movedExcerpts} 条批注、${moved.movedCards} 张闪卡`
                : undefined,
          });
        }
      } else if (tool === 'lookup_words') {
        if (!perms.lookup) {
          actions.push({ tool, ok: false, summary: '未开启「查词与生词本」权限' });
          continue;
        }
        const words = Array.isArray(args.words)
          ? args.words.filter((w): w is string => typeof w === 'string' && w.trim().length > 0).slice(0, 15)
          : [];
        const targetLang = typeof args.targetLang === 'string' ? args.targetLang : undefined;
        let okCount = 0;
        const preview: string[] = [];
        for (const w of words) {
          const res = await deps.translateWord(w.trim(), targetLang);
          if (res) {
            addLookupHistory({
              sourceText: res.sourceText,
              detectedLang: res.detectedLang,
              targetLang: res.targetLang,
              translation: res.translation,
              phonetic: res.phonetic,
              definitions: res.definitions,
            });
            okCount += 1;
            preview.push(`${res.sourceText}→${res.translation}`);
          }
        }
        if (okCount > 0) {
          mutated = true;
          actions.push({
            tool,
            ok: true,
            summary: `查词并收入生词本（${okCount} 条）`,
            detail: preview.slice(0, 4).join(' · '),
          });
        }
      } else if (tool === 'create_flashcards') {
        if (!perms.flashcards) {
          actions.push({ tool, ok: false, summary: '未开启「闪卡管理」权限' });
          continue;
        }
        const targetSetId =
          (typeof args.setId === 'string' && getStudySet(args.setId) ? args.setId : defaultSetId) || '';
        const targetSet = targetSetId ? getStudySet(targetSetId) : null;
        if (!targetSet) continue;
        const docIdArg = typeof args.docId === 'string' ? args.docId : params.activeDocId || '';
        const refDoc = targetSet.docs.find((d) => d.id === docIdArg) || targetSet.docs[0];
        const rawCards = Array.isArray(args.cards) ? args.cards : [];
        let createdCount = 0;
        const vocabFronts: string[] = [];
        for (const c of rawCards.slice(0, 30)) {
          if (!isRecord(c)) continue;
          const front = typeof c.front === 'string' ? c.front.trim() : '';
          const back = typeof c.back === 'string' ? c.back.trim() : '';
          if (!front) continue;
          const cardType = c.type === 'cloze' ? 'cloze' : 'qa';
          const page = typeof c.page === 'number' && c.page >= 1 ? Math.floor(c.page) : 1;
          const tags = Array.isArray(c.tags)
            ? c.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
            : ['AI制作'];
          createFlashcard(targetSet.id, {
            type: cardType,
            front,
            back: back || front,
            anchors: refDoc
              ? [{ docId: refDoc.id, docTitle: refDoc.title || refDoc.filename, page }]
              : [],
            tags,
            sm2: createInitialSm2(),
          });
          createdCount += 1;
          const bareWord = front.split(/\s+\//)[0].trim();
          if (bareWord) vocabFronts.push(bareWord);
        }
        if (createdCount > 0) {
          markLookupHistoryCardCreated(vocabFronts);
          mutated = true;
          actions.push({
            tool,
            ok: true,
            summary: `在「${targetSet.name}」生成 ${createdCount} 张 FSRS 闪卡`,
          });
        }
      } else if (tool === 'create_mindmap_from_markdown') {
        if (!perms.notesAndMindmap) {
          actions.push({ tool, ok: false, summary: '未开启「脑图与笔记写入」权限' });
          continue;
        }
        const targetSetId =
          (typeof args.setId === 'string' && getStudySet(args.setId) ? args.setId : defaultSetId) || '';
        const targetSet = targetSetId ? getStudySet(targetSetId) : null;
        const markdown = typeof args.markdown === 'string' ? args.markdown.trim() : '';
        if (!targetSet || !markdown) continue;
        const docIdArg = typeof args.docId === 'string' ? args.docId : params.activeDocId || '';
        const refDoc = targetSet.docs.find((d) => d.id === docIdArg) || targetSet.docs[0];
        if (!refDoc) continue;
        const nodes = parseSimpleMarkdownToNodes(
          markdown,
          refDoc.id,
          refDoc.title || refDoc.filename,
          refDoc.lastPage || 1
        );
        if (nodes.length > 0) {
          const created = createExcerptsBatch(targetSet.id, nodes, {
            replaceDocId: args.replaceDoc === true ? refDoc.id : null,
          });
          mutated = true;
          actions.push({
            tool,
            ok: true,
            summary: `为《${refDoc.title}》生成 ${created.length} 个脑图节点`,
          });
        }
      } else if (tool === 'write_markdown_note') {
        if (!perms.notesAndMindmap) {
          actions.push({ tool, ok: false, summary: '未开启「脑图与笔记写入」权限' });
          continue;
        }
        const targetSetId =
          (typeof args.setId === 'string' && getStudySet(args.setId) ? args.setId : defaultSetId) || '';
        const content = typeof args.content === 'string' ? args.content.trim() : '';
        if (!targetSetId || !content) continue;
        const scopeKey =
          typeof args.scopeKey === 'string' && args.scopeKey.trim() ? args.scopeKey.trim() : 'set';
        const mode = args.mode === 'replace' ? 'replace' : 'append';
        const existingMap = listMarkdownNotes(targetSetId);
        const curText = (existingMap[scopeKey]?.content ?? '').trim();
        const nextText =
          mode === 'replace' || !curText ? `${content}\n` : `${curText}\n\n---\n\n${content}\n`;
        upsertMarkdownNote(targetSetId, scopeKey, nextText);
        mutated = true;
        actions.push({
          tool,
          ok: true,
          summary: `已写入 Markdown 笔记（${scopeKey === 'set' ? '学习集笔记' : '文档笔记'}）`,
        });
      } else if (tool === 'start_pomodoro') {
        if (!perms.pomodoro) {
          actions.push({ tool, ok: false, summary: '未开启「番茄钟联动」权限' });
          continue;
        }
        const mins =
          typeof args.minutes === 'number' && Number.isFinite(args.minutes)
            ? Math.max(1, Math.min(180, Math.round(args.minutes)))
            : 25;
        const label =
          typeof args.label === 'string' && args.label.trim() ? args.label.trim() : '深度研学专注';
        startPomodoro = {
          minutes: mins,
          label,
          studySetId: typeof args.setId === 'string' ? args.setId : defaultSetId,
          docId: typeof args.docId === 'string' ? args.docId : params.activeDocId,
        };
        actions.push({
          tool,
          ok: true,
          summary: `启动 ${mins} 分钟番茄钟 · ${label}`,
        });
      }
    } catch (err) {
      actions.push({
        tool,
        ok: false,
        summary: `${tool} 执行失败`,
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return {
    reply,
    actions,
    mutated,
    ...(startPomodoro ? { startPomodoro } : {}),
    model: aiResult.model,
  };
}
