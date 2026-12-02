import { sharePath, workspacePath } from "./base.js";
import { browserUuid } from '../uuid.js';
import { icon, avatar as memberAvatar } from './icons.js';
import { browserCredential, hostedDialog, dialogShell } from './hosted.js';

type Options = {
  context: any; hostedWorkspace: boolean; ensureParticipant: () => Promise<boolean>; demoLink?: string;
  hostedCommand: (action: string, fields?: object) => Promise<any>;
  api: (route: string, body?: unknown) => Promise<any>; refresh: () => Promise<void>;
  notice: (message: string, tone?: 'info' | 'error' | 'warning') => void;
  stopHostedView: (message: string) => void;
  invitation: () => string; saveInvitation: (credential: string) => void;
};
const node = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') => {
  const element = document.createElement(tag); element.textContent = text; element.className = className; return element;
};
const action = (label: string, run: () => unknown | Promise<unknown>, className = '') => {
  const button = node('button', label, className); button.type = 'button';
  button.onclick = async () => { button.disabled = true; try { await run(); } finally { button.disabled = false; } };
  return button;
};

export async function showSynchronizationHelp() {
  const instruction = '请检查如意设计 MCP 连接，修复连接异常，并恢复当前项目的同一评审会话。补齐在线评论，保留现有分享链接，不要自动修改设计。';
  const content = node('div'), steps = node('ol', '', 'sync-steps');
  for (const step of ['在当前智能体会话中检查如意设计 MCP 是否已连接。', '把下方说明发给智能体，请它恢复同一评审会话。', '恢复后自动补齐在线评论；修改设计仍需要你明确发起。']) steps.append(node('li', step));
  const field = node('textarea'); field.id = 'repair-instruction'; field.readOnly = true; field.value = instruction; field.rows = 4;
  const label = node('label', '发送给智能体'); label.htmlFor = field.id; content.append(steps, label, field);
  await hostedDialog({ title: '恢复本地同步', content, description: '在线评论继续保存。本地连接恢复后会补齐反馈。', submit: '复制修复说明', cancelLabel: '知道了', dialogClass: 'sync-dialog', onSubmit: async () => { await navigator.clipboard.writeText(instruction); } });
}

/** The server owns identity and permissions. Never derive invitation URLs from owner credentials. */
export function renderCollaboration(root: HTMLElement, options: Options): { showShare: (initialTab?: string) => Promise<void> } {
  const { context, hostedWorkspace, hostedCommand, refresh, notice } = options;
  const actor = context.hosted?.actor ?? (!hostedWorkspace ? { id: 'owner', role: 'owner', name: '发起人' } : undefined);
  const owner = actor?.role === 'owner';
  const members = [{ id: 'owner', name: '发起人', role: 'owner' }, ...(context.hosted?.members ?? []).filter((m: any) => !m.revoked)];
  root.hidden = false; root.replaceChildren();
  const safe = (run: () => Promise<unknown>) => async () => { try { await run(); } catch (error: any) { notice(error.message, 'error'); } };
  const personAvatar = (member: any) => {
    const avatar = memberAvatar(member.name, member.id);
    avatar.classList.toggle('avatar-ochre', member.id !== 'owner' && members.findIndex(m => m.id === member.id) % 2 === 0);
    return avatar;
  };
  const editName = async (member: any) => {
    await hostedDialog({ title: '你的评审身份', label: '你的名字', value: member.name, description: '无需注册，名字会显示在你的评论和需求旁。', submit: '保存名字', hideCancel: true, inputHelp: '改名保留当前身份与评论权限；重名不共享权限。', placeholder: '例如：小满', onSubmit: async name => { await hostedCommand('rename', { name }); await refresh(); } });
  };
  const profile = async (member: any) => {
    const self = member.id === actor?.id && member.id !== 'owner';
    const mayRemove = owner && member.id !== 'owner';
    const role = member.id === 'owner' ? '发起人' : '参与者';
    const { dialog, body, close } = dialogShell(member.name, `${role}${self ? ' · 这是你的当前浏览器身份' : ''}`, 'member-profile-dialog');
    const content = node('div', '', 'member-profile');
    const details = node('div'); details.append(node('strong', member.name), node('p', role));
    content.append(personAvatar(member), details); body.append(content);
    if (self) {
      body.append(action('修改我的名字', safe(async () => { dialog.close(); await editName(member); }), 'secondary profile-action'), node('p', '改名保留当前身份与评论权限；重名不共享权限。', 'dialog-help'));
    }
    if (mayRemove) {
      body.append(action('移除此浏览器身份', safe(async () => { await hostedCommand('revoke', { participantId: member.id }); dialog.close(); await refresh(); }), 'secondary danger profile-action'), node('p', '历史署名保留。持有邀请链接的人仍可能换浏览器重新加入。', 'dialog-help'));
    }
    document.body.append(dialog); dialog.showModal(); close.focus();
  };
  const create = async () => {
    const content = node('div', '', 'create-share-content'), summary = node('div', '', 'create-summary'), mark = node('img'); mark.src = workspacePath('/ruyi-mark.svg'); mark.alt = '';
    const text = node('div'); text.append(node('strong', '当前设计与评审记录'), node('small', '将保存到如意设计官方托管服务')); const version = node('span', `v${String(Math.max(1, (context.history?.findIndex((r: any) => r.id === context.revision.id) ?? 0) + 1)).padStart(2, '0')}`, 'dialog-pill'); summary.append(mark, text, version); content.append(summary);
    for (const [title, body] of [['谁可以参与', '任何持链接的人都可查看。取名后可以评论、回复，编辑自己的内容并验收自己的需求。'], ['保留历史', '你可以随时结束分享，远程设计稿和评审记录随后会被清理；本地已同步内容保留。']]) { const section = node('section', '', 'share-rule'); const heading = node('h3', title); if (title === '保留历史') heading.append(node('span', '当前版 + 最近 9 版', 'history-limit')); section.append(heading, node('p', body, 'hint')); content.append(section); }
    const created = await hostedDialog({ title: '创建分享', content, description: '让团队通过一个链接体验设计、评论并分别验收修改。', submit: '创建分享链接', pending: '正在创建分享…', retrySubmit: '重试创建', hideCancel: true, dialogClass: 'create-share-dialog', footnote: '创建完成后再将链接发给参与者。', onSubmit: async () => { await options.api('share', {}); await refresh(); notice('分享已创建，邀请链接已准备好。'); } });
    if (created) { const latest = await options.api('context'); await renderCollaboration(root, { ...options, context: latest }).showShare(); }
  };
  const syncHelp = showSynchronizationHelp;
  const share = async (initialTab = 'link') => {
    if (!hostedWorkspace && (!context.sharing || context.sharing.ended)) { await create(); return; }
    const { dialog, body, header, close } = dialogShell('分享评审', '邀请大家一起体验设计，让每个想法都有回应。', 'share-dialog');
    const tabs = node('div', '', 'share-tabs'); tabs.setAttribute('role', 'group'); tabs.setAttribute('aria-label', '分享设置');
    const content = node('div', '', 'share-content'); const error = node('p', '', 'hosted-error'); error.setAttribute('role', 'alert');
    const guarded = (run: () => Promise<unknown>) => async () => { try { await run(); } catch (cause: any) { error.textContent = cause.message; } };
    let tab = initialTab;
    let invitation = options.demoLink ?? context.sharing?.reviewUrl ?? '';
    if (hostedWorkspace && options.invitation()) {
      const url = new URL(sharePath(), location.origin); url.searchParams.set('session', context.sessionId); url.searchParams.set('hosted', '1'); url.hash = `token=${options.invitation()}`; invitation = url.href;
    }
    const draw = () => {
      content.replaceChildren();
      for (const button of tabs.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.dataset.tab === tab));
      if (tab === 'members') {
        for (const member of members) {
          const row = node('div', '', 'member-row');
          const avatar = personAvatar(member);
          const details = node('div', '', 'member-details'); details.append(node('strong', member.name), node('small', member.id === 'owner' ? '发起人' : '参与者')); row.append(avatar, details);
          if (member.id === 'owner') row.append(node('span', '管理者', 'dialog-pill'));
          if (member.id === actor?.id && member.id !== 'owner') row.append(action('修改名字', guarded(async () => { dialog.close(); await editName(member); }), 'secondary'));
          if (owner && member.id !== 'owner') row.append(action('移除', guarded(async () => { await hostedCommand('revoke', { participantId: member.id }); members.splice(members.indexOf(member), 1); await refresh(); draw(); }), 'danger'));
          content.append(row);
        }
        content.append(node('p', owner ? '移除会撤销该浏览器身份。仍持有邀请链接的人可能换浏览器重新加入；可在链接页撤销旧入口。' : '所有人都能查看、评论和回复；你可以编辑自己的内容，验收自己的需求。', 'hint'));
        return;
      }
      if (context.sharing && !context.sharing.initialized && !context.sharing.ended) {
        content.append(node('p', '分享创建未完成。本地评审和草稿已保留。', 'hint'), action('重试分享', guarded(async () => { await options.api('share', {}); await refresh(); dialog.close(); await share(); }), 'primary'), action('取消创建分享', guarded(async () => { await options.api('share/end', { discardUnsynchronized: true }); await refresh(); dialog.close(); }), 'danger'));
        return;
      }
      if (invitation) {
        const label = node('label', '评审链接'); label.htmlFor = 'share-invitation-link'; content.append(label);
        const row = node('div', '', 'share-link'); const link = node('input'); link.id = 'share-invitation-link'; link.readOnly = true; link.value = invitation; link.setAttribute('aria-label', '评审链接');
        const copy = action('复制', guarded(async () => { await navigator.clipboard.writeText(invitation); error.textContent = '链接已复制'; }), 'primary'); copy.setAttribute('aria-label', '复制链接'); copy.prepend(icon('copy')); row.append(link, copy); content.append(row);
      } else content.append(node('p', owner ? '此浏览器没有保存邀请链接。可重新生成入口；现有成员身份保持有效。' : '请使用发起人提供的邀请链接分享评审。', 'hint'));
      if (options.demoLink) { content.append(node('p', '每位访客打开链接都会进入自己的演示会话。', 'hint')); return; }
      content.append(node('p', '任何持链接的人都可查看原型，取名后可评论和回复。', 'hint'));
      const acceptance = node('section', '', 'share-rule'); acceptance.append(node('h3', '由提出者验收'), node('p', owner ? '每个人分别确认修改结果。你可以代操作，记录中会保留实际操作者。' : '每个人分别确认自己的修改结果，不会影响其他人的需求。', 'hint'));
      const history = node('section', '', 'share-rule'); history.append(node('h3', '历史版本 · 当前版 + 最近 9 版'), node('p', '归档评论随验收版本保留，版本过期后清理对应归档；进行中的需求继续保留。', 'hint')); const enabled = node('span', '已启用', 'dialog-pill enabled'); acceptance.firstElementChild!.append(enabled); history.firstElementChild!.textContent = '历史版本'; history.firstElementChild!.append(node('span', '当前版 + 最近 9 版', 'history-limit')); content.append(acceptance, history);
      if (owner) {
        history.append(action('了解同步', guarded(async () => { dialog.close(); await syncHelp(); }), 'sync-help-link'));
        history.append(action('撤销分享入口', guarded(async () => {
          await hostedDialog({ title: '撤销分享入口', description: '旧邀请链接将失效，已加入的成员保留身份。', submit: '生成新入口', onSubmit: async () => {
            const credential = browserCredential(); await hostedCommand('rotate', { invitationCredential: credential }); options.saveInvitation(credential);
            const url = new URL(context.sharing?.reviewUrl ?? sharePath(), location.origin); url.searchParams.set("session", context.sharing?.shareId ?? context.sessionId); url.searchParams.set("hosted", "1"); url.hash = `token=${credential}`; invitation = url.href; await refresh(); draw();
          } });
        }), 'secondary'));
        const danger = node('div', '', 'share-danger'); danger.append(node('p', '结束后将清理远程内容', 'hint'), action('结束分享', guarded(async () => {
          const latest = await options.api('context');
          const sync = latest.hosted?.localSync;
          const synced = hostedWorkspace ? sync?.status === 'synced' : !!latest.sharing?.connected;
          const warning = node('div', synced ? '反馈已同步到本地。结束后，本地已同步的设计和记录会保留。' : sync?.status === 'offline' ? '本地暂未连接，可能存在尚未同步的反馈。建议先恢复同步。' : sync?.status === 'syncing' ? '本地正在补齐反馈。建议等待同步完成后再结束。' : '尚未确认本地同步状态。结束后未同步的反馈将无法恢复。', 'warning-box');
          dialog.close();
          const ended = await hostedDialog({ title: '结束这次分享？', description: '分享链接将立即失效，远程设计稿、评论和历史版本随后会被清理。', content: warning, checkLabel: synced ? '我确认结束分享，并删除远程内容。' : '我确认结束分享，并删除远程内容，包括可能尚未同步的反馈。', submit: '结束并清理', cancelLabel: '继续评审', submitClass: 'primary danger', dialogClass: 'end-share-dialog', footnote: '仅关闭浏览器不会结束分享。', onSubmit: async (_value, checked) => {
            const discardUnsynchronized = !synced && checked;
            if (hostedWorkspace) { await hostedCommand('end', { synchronizedCursor: sync?.cursor ?? 0, discardUnsynchronized }); options.stopHostedView('分享已结束，远程数据正在清理。'); }
            else { await options.api('share/end', { discardUnsynchronized }); await refresh(); }
          } });
          if (!ended) await share();
        }), 'danger')); content.append(danger);
      }
    };
    for (const [label, id] of [['链接', 'link'], ['成员', 'members']]) { const button = action(label, () => { tab = id; draw(); }); button.dataset.tab = id; tabs.append(button); }
    header.after(tabs); body.append(content, error); document.body.append(dialog); draw(); dialog.showModal(); close.focus();
  };
  document.getElementById('guest-participation')?.remove();
  if (actor) {
    const avatars = node('div', '', 'collaborators');
    for (const member of members.slice(0, 3)) {
      const avatar = action(member.name.slice(0, 1), safe(() => profile(member)), 'member-avatar');
      const label = `${member.name} · ${member.id === 'owner' ? '发起人' : '参与者'}`;
      avatar.classList.toggle('avatar-owner', member.id === 'owner'); avatar.classList.toggle('avatar-ochre', member.id !== 'owner' && members.indexOf(member) % 2 === 0); avatar.setAttribute('aria-label', label);
      const anchor = node('span', '', 'member-anchor'), tooltip = node('span', label, 'participant-tooltip'); tooltip.id = browserUuid(); tooltip.setAttribute('role', 'tooltip'); avatar.setAttribute('aria-describedby', tooltip.id); anchor.append(avatar, tooltip); avatars.append(anchor);
    }
    if (members.length > 3) avatars.append(action(`${members.length} 人`, safe(() => share('members')), 'member-overflow'));
    root.append(avatars);
  }
  if (actor?.id === 'visitor') { const join = node('div', '', 'guest-participation'); join.id = 'guest-participation'; const button = action('取名参与评审', safe(options.ensureParticipant), 'primary panel-join'); button.setAttribute('aria-label', '取名参与'); join.append(button); root.closest('.feedback-heading')!.after(join); }
  const shareButton = action('分享', safe(() => share()), 'secondary panel-share');
  shareButton.prepend(icon('share')); shareButton.setAttribute('aria-label', '分享');
  if (actor?.role !== 'owner' && actor) { shareButton.replaceChildren(icon('share')); shareButton.classList.add('icon-only'); }
  if (!hostedWorkspace && !context.sharing && !context.hostingAvailable) { shareButton.disabled = true; shareButton.title = '官方托管服务尚未配置'; }
  root.append(shareButton);
  if (owner && context.sharing?.initialized && !context.sharing.connected && !context.sharing.ended) {
    const warning = action('同步中断 · 了解同步', safe(syncHelp), 'sync-warning'); root.append(warning);
  }
  return { showShare: share };
}
