import { discussionPage, ARCHIVE_DISCUSSIONS_PER_PAGE } from '../../contracts/discussion-pagination.js';
import { commentActions, commentFacts, type CommentAction } from '../../contracts/comment-actions.js';
import { sameCommentElement } from '../../contracts/comment-actions.js';
import type { Target } from '../../contracts/catalog.js';
import { icon, avatar } from './icons.js';

export const cardActionProgress = { delete: '删除中', archive: '存档中', resolve: '存档中', reopen: '打开中' } as const;
export type CardAction = keyof typeof cardActionProgress;

type Options = {
  context: any; view: { kind: string; id: string; state?: string; device: string }; selectedId?: string; selection?: Target; activeCommentId?: string;
  button: (text: string, fn: () => unknown | Promise<unknown>, className?: string) => HTMLButtonElement;
  onAction: (comment: any, action: CommentAction) => unknown;
  onReply: (comment: any) => unknown; onAdd: (target: Target) => unknown;
  onEditReply: (message: any) => unknown; locate: (comment: any, original?: boolean) => unknown;
  onArchivePageChange: () => void;
  pendingSubmission?: (id: string) => { failed: boolean } | undefined;
  pendingAction?: (id: string) => CardAction | undefined;
  onResubmit: (id: string) => void;
  local?: boolean;
  filter: string; versionName: (id: string) => string;
};
const archivePages = new Map<string, { page: number; selection?: string }>();
export function followArchiveSelection(sessionId: string) {
  const paging = archivePages.get(sessionId);
  if (paging) paging.selection = undefined;
}
const node = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') => {
  const element = document.createElement(tag); element.textContent = text; element.className = className; return element;
};
export function targetLabel(target: Target, manifest: any) {
  const page = target.kind === 'page' ? manifest.pages.find((p: any) => p.id === target.objectId)?.name : target.kind === 'component' ? manifest.components.find((p: any) => p.id === target.objectId)?.name : '设计令牌';
  const anchor = target.context?.anchor as any;
  const selector = anchor?.selector ?? '';
  const element = /^[#.\[]/.test(selector) ? `${anchor?.tag?.toLowerCase() ?? ''}${selector}` : selector || anchor?.tag?.toLowerCase() || target.objectId;
  return `${page ?? target.objectId} · ${element}`;
}
export function renderTeamComments(options: Options) {
  const { context, button, filter } = options, actor = context.hosted.actor, manifest = context.revision.manifest;
  const list = document.getElementById('comments')!; list.before(document.getElementById('composer')!); list.replaceChildren();
  const groups = new Map<string, any[]>();
  for (const c of context.comments) { const key = c.discussionId ?? c.id; const group = groups.get(key) ?? []; group.push(c); groups.set(key, group); }
  const entries = [...groups.entries()];
  const inView = (c: any) => c.target.kind === options.view.kind && c.target.objectId === options.view.id && c.target.deviceId === options.view.device && (c.target.kind !== 'page' || c.target.stateId === options.view.state);
  const matches = (c: any) => filter === 'archive' ? c.status === 'resolved' : c.status !== 'resolved' && (filter !== 'mine' || c.authorId === actor.id) && (filter !== 'review' || c.authorId === actor.id && c.status === 'awaiting_review');
  // Selection, collapsed rows and expanded cards must use the same filter.
  const matchingEntries = entries.filter(([, comments]) => comments.some(matches));
  const paging = archivePages.get(context.sessionId) ?? { page: 1 };
  archivePages.set(context.sessionId, paging);
  const page = discussionPage(matchingEntries.map(([id]) => id), paging.page, options.selectedId, paging.selection !== options.selectedId);
  if (filter === 'archive') { paging.page = page.page; paging.selection = options.selectedId; }
  const visibleEntries = filter === 'archive' ? matchingEntries.slice(page.start, page.start + ARCHIVE_DISCUSSIONS_PER_PAGE) : matchingEntries;
  document.getElementById('archive-pagination')?.remove();
  const selected = options.selection && entries.find(([, comments]) => comments.some(c => sameCommentElement(c.target, options.selection!)))?.[0];
  const includes = (id: string | undefined) => id && visibleEntries.some(([key]) => key === id) ? id : undefined;
  const creating = !!options.selection && !selected;
  const current = selected ?? (creating ? undefined : includes(options.selectedId) ?? visibleEntries.find(([, comments]) => comments.some(inView))?.[0] ?? visibleEntries.at(-1)?.[0]);
  const active = context.comments.filter((c: any) => c.status !== 'resolved');
  const counts: Record<string, number> = { all: active.length, mine: active.filter((c: any) => c.authorId === actor.id).length, review: active.filter((c: any) => c.authorId === actor.id && c.status === 'awaiting_review').length, archive: context.comments.length - active.length };
  for (const [id, key, label] of [['active-tab', 'all', '进行中'], ['mine-tab', 'mine', '我的'], ['review-tab', 'review', '待我验收'], ['archive-tab', 'archive', '已归档']]) {
    const tab = document.getElementById(id)!; tab.hidden = false; tab.textContent = label; if (counts[key]) tab.append(node('b', String(counts[key]))); tab.setAttribute('aria-pressed', String(filter === key));
  }
  document.getElementById('count')!.textContent = String(options.local ? counts[filter] : context.comments.length);
  document.getElementById('mobile-count')!.textContent = String(context.comments.length);
  const activeList = node('div'); activeList.id = 'active-comments'; activeList.hidden = filter === 'archive';
  const archiveList = node('div'); archiveList.id = 'archived-comments'; archiveList.hidden = filter !== 'archive'; list.append(activeList, archiveList);
  const destination = filter === 'archive' ? archiveList : activeList;
  const names: Record<string, string> = { draft: '待处理', submitted: '已纳入更新', needs_clarification: '待澄清', awaiting_review: '待我验收', resolved: '已验收' };
  const author = (name: string, id: string, at?: number, status?: string) => {
    const head = node('div', '', 'comment-meta'); head.append(avatar(name, id), node('strong', name, 'person-name'));
    if (id === actor.id) head.append(node('span', '我', 'self-badge'));
    const meta = node('span', '', 'author-meta'); const time = node('time');
    if (at) { const date = new Date(at), minutes = Math.max(0, Math.floor((Date.now() - at) / 60000)); time.dateTime = date.toISOString(); time.title = date.toLocaleString(); time.textContent = minutes < 1 ? '刚刚' : minutes < 60 ? `${minutes} 分钟前` : minutes < 1440 ? `${Math.floor(minutes / 60)} 小时前` : date.toLocaleDateString(); }
    meta.append(time); if (status) meta.append(node('span', status, status === '已验收' ? 'request-status accepted' : 'request-status')); head.append(meta); return head;
  };
  const requestCard = (c: any) => {
    const submission = options.pendingSubmission?.(c.id);
    const pendingAction = options.pendingAction?.(c.id);
    const card = node('article', '', `comment-card${options.activeCommentId === c.id ? ' selected' : ''}`); card.dataset.commentId = c.id; card.dataset.status = submission ? 'pending-submission' : c.status; card.tabIndex = -1;
    const facts = commentFacts(c, context.batches); const status = submission ? '待提交' : facts.busy ? facts.processing ? '处理中' : '已纳入更新' : c.status === 'resolved' && c.resolution === 'archived' ? '已归档' : c.status === 'awaiting_review' && c.authorId !== actor.id ? '待作者验收' : names[c.status];
    card.append(author(c.authorName ?? '原参与者', c.authorId, c.createdAt, status), node('p', c.text, 'comment-body'));
    const resultBox = (result: any) => { const box = node('div', '', 'request-result'); const title = node('div', '', 'result-title'); title.append(icon('check'), document.createTextNode(`修改结果${result.revisionId ? ` · ${options.versionName(result.revisionId)}` : ''}`)); box.append(title, node('p', result.message)); return box; };
    if (c.results.length) {
      const result = resultBox(c.results.at(-1));
      const acceptance = c.acceptances?.at(-1);
      if (acceptance) { const name = acceptance.actorId === 'owner' ? '发起人' : context.hosted.members.find((m: any) => m.id === acceptance.actorId)?.name ?? '原参与者'; result.append(node('small', `由 ${name}${acceptance.actorId !== c.authorId ? ' 代为' : ' '}验收`)); }
      card.append(result);
      if (c.results.length > 1) { const history = node('details', '', 'result-history'); history.append(node('summary', `此前处理记录 ${c.results.length - 1}`)); for (const result of c.results.slice(0, -1)) history.append(resultBox(result)); card.append(history); }
    }
    const mayManage = actor.role === 'owner' || c.authorId === actor.id;
    let actions = commentActions(c, context.batches, context.revision.id).filter(action => !['locate', 'original'].includes(action) && (options.local || !['archive', 'cancel_reopen'].includes(action)) && (action === 'reply' || mayManage));
    if (actor.role !== 'owner' && c.thread.some((t: any) => t.authorId !== actor.id)) actions = actions.filter(action => action !== 'delete');
    if (!options.local) { if (!actions.includes('reply')) actions.unshift('reply'); else actions = ['reply', ...actions.filter(action => action !== 'reply')]; }
    const controls = node('div', '', 'comment-actions');
    const labels: Partial<Record<CommentAction, string>> = { reply: '回复', edit: actor.role === 'owner' && c.authorId !== actor.id ? '代为编辑' : '编辑', delete: '删除', resolve: actor.role === 'owner' && c.authorId !== actor.id ? '代为验收' : '确认解决', archive: '存档', reopen: '重新打开', cancel_reopen: '撤销重新打开' };
    if (submission) {
      if (submission.failed) controls.append(button('编辑', () => options.onAction(c, 'edit')), button('重新提交', () => options.onResubmit(c.id), 'danger'));
    } else for (const action of actions) {
      const label = pendingAction && pendingAction === action ? cardActionProgress[pendingAction] : labels[action] ?? action;
      const control = button(label, () => action === 'reply' ? options.onReply(c) : options.onAction(c, action), action === 'resolve' ? 'primary' : action === 'delete' ? 'danger' : '');
      control.disabled = !!pendingAction;
      controls.append(control);
    }
    if (actor.id !== 'visitor') card.append(controls);
    for (const t of c.thread) {
      const reply = node('div', '', 'thread'); reply.append(author(t.authorName ?? (t.author === 'agent' ? 'AI' : '原参与者'), t.authorId, t.at), node('p', t.text, 'reply-body'));
      if (!options.local && t.authorId !== 'agent' && (actor.role === 'owner' || t.authorId === actor.id)) reply.append(button('编辑回复', () => options.onEditReply(t), 'edit-reply'));
      card.append(reply);
    }
    return card;
  };
  const groupHeader = (target: Target, index: number) => {
    const head = node('div', '', 'discussion-context'); const number = node('span', String(index + 1).padStart(2, '0'), 'discussion-number');
    const text = node('div', '', 'discussion-description'); const title = node('h3', targetLabel(target, manifest)); title.title = title.textContent!;
    const page = manifest.pages.find((p: any) => p.id === target.objectId); const state = page?.states.find((s: any) => s.id === target.stateId)?.name;
    const device = manifest.devices.find((d: any) => d.id === target.deviceId)?.name; text.append(title, node('small', [state, device].filter(Boolean).join(' · '))); number.title = '元素讨论编号，与画布上的定位标记对应'; number.setAttribute('aria-label', `讨论 ${number.textContent}`); head.append(number, text); return head;
  };
  // Keep all matching discussions expanded in stable creation order. Selection
  // only highlights a group; it must not move that group or hide its neighbours.
  const appendGroup = (id: string, comments: any[], target: Target, index: number) => {
    const group = node('section', '', `discussion-group${id === current || id === 'new' ? ' selected' : ''}`);
    group.setAttribute('aria-label', `元素讨论 ${String(index + 1).padStart(2, '0')}`); group.dataset.discussionId = id;
    group.append(groupHeader(target, index));
    if (comments.length) {
      const locatable = comments.filter(c => commentActions(c, context.batches, context.revision.id).includes('locate'));
      const tools = node('div', '', 'discussion-tools'); const locate = button('定位元素', () => options.locate(locatable[0])); locate.prepend(icon('pin')); tools.append(locate);
      const originals = [...new Map(locatable.filter(c => c.target.revisionId !== context.revision.id).map(c => [c.target.revisionId, c])).values()] as any[];
      if (originals.length) { const original = button('查看原版本', () => options.locate(originals[0], true)); original.prepend(icon('history')); tools.append(original); }
      if (originals.length > 1) { const versions = node('select'); versions.setAttribute('aria-label', '其他评论的原版本'); versions.append(new Option('其他原版本…', '')); for (const c of originals.slice(1)) versions.append(new Option(`${c.authorName} · ${options.versionName(c.target.revisionId)}`, c.id)); versions.onchange = () => { const c = originals.find(c => c.id === versions.value); if (c) options.locate(c, true); }; tools.append(versions); }
      if (locatable.length) group.append(tools);
      for (const c of comments.filter(matches)) group.append(requestCard(c));
    }
    if (filter !== 'archive' && actor.id !== 'visitor' && (!options.local || !comments.length)) { const add = button('添加评论', () => options.onAdd({ ...target, revisionId: context.revision.id }), 'new-request'); add.prepend(icon('plus')); group.append(add); }
    destination.append(group);
  };
  for (const [id, comments] of visibleEntries) appendGroup(id, comments, id === selected && options.selection ? options.selection : comments[0].target, entries.findIndex(([key]) => key === id));
  // An explicit new draft also needs a home when its existing discussion has
  // only archived requests; those requests stay in the archive.
  if (filter !== 'archive' && selected && !visibleEntries.some(([id]) => id === selected) && options.selection) appendGroup(selected, [], options.selection, entries.findIndex(([id]) => id === selected));
  if (filter !== 'archive' && creating && options.selection) appendGroup('new', [], options.selection, entries.length);
  if (!destination.children.length) destination.append(node('p', filter === 'archive' ? '这里还没有归档评论。' : filter === 'mine' ? '这里还没有你提出的进行中评论。' : filter === 'review' ? '暂时没有需要你验收的评论。' : !active.length && context.comments.length ? '当前没有进行中的评论，已验收的内容请在「已归档」查看。' : '选择画布中的元素，留下你的想法。', 'discussion-empty'));
  if (filter === 'archive' && matchingEntries.length) {
    const pager = node('nav', '', 'archive-pagination'); pager.id = 'archive-pagination'; pager.setAttribute('aria-label', '归档讨论分页');
    const move = (next: number) => { paging.page = next; options.onArchivePageChange(); };
    const previous = button('上一页', () => move(page.page - 1), 'secondary'); previous.disabled = page.page === 1;
    const next = button('下一页', () => move(page.page + 1), 'secondary'); next.disabled = page.page === page.pages;
    const label = node('span', `第 ${page.page} / ${page.pages} 页 · ${matchingEntries.length} 个讨论`); label.setAttribute('role', 'status');
    pager.append(previous, label, next); list.after(pager);
    paging.selection = current;
  }
  const drafts = context.comments.filter((c: any) => c.status === 'draft' && !options.pendingSubmission?.(c.id)).length;
  document.getElementById('pending-count')!.textContent = drafts ? `${drafts} 条评论待处理` : '没有待处理评论';
  return current;
}
