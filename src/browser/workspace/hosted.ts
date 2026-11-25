import { browserUuid } from '../uuid.js';
import { icon } from './icons.js';

/** Shared dialog shell keeps title, description, close control and body consistent. */
export function dialogShell(titleText: string, descriptionText: string, className = '') {
  const dialog = document.createElement('dialog'); dialog.className = `hosted-dialog ${className}`.trim();
  const header = document.createElement('div'); header.className = 'dialog-top';
  const text = document.createElement('div'); text.className = 'dialog-heading';
  const title = document.createElement('h2'); title.id = browserUuid(); title.textContent = titleText;
  dialog.setAttribute('aria-labelledby', title.id);
  const description = document.createElement('p'); description.className = 'hint'; description.textContent = descriptionText;
  text.append(title, description);
  const close = document.createElement('button'); close.type = 'button'; close.className = 'icon-button dialog-close'; close.setAttribute('aria-label', '关闭'); close.append(icon('close'));
  close.onclick = () => dialog.close(); header.append(text, close);
  const body = document.createElement('div'); body.className = 'dialog-body';
  dialog.append(header, body); dialog.onclose = () => dialog.remove();
  return { dialog, header, body, close };
}

/** Native dialogs preserve the underlying discussion and unsaved form nodes. */
export function hostedDialog(options: { title: string; label?: string; value?: string; description: string; submit: string; multiline?: boolean; checkLabel?: string; content?: Node; pending?: string; retrySubmit?: string; submitClass?: string; dialogClass?: string; cancelLabel?: string; hideCancel?: boolean; inputHelp?: string; placeholder?: string; footnote?: string; onSubmit: (value: string, checked: boolean) => Promise<void> }) {
  return new Promise<boolean>(resolve => {
    const { dialog, body, close } = dialogShell(options.title, options.description, options.dialogClass);
    const form = document.createElement('form'), input = document.createElement(options.multiline ? 'textarea' : 'input');
    input.id = browserUuid(); input.value = options.value ?? ''; input.placeholder = options.placeholder ?? '';
    const error = document.createElement('p'); error.setAttribute('role', 'alert'); error.className = 'hosted-error';
    if (options.content) body.append(options.content);
    if (options.label) {
      const label = document.createElement('label'); label.htmlFor = input.id; label.textContent = options.label;
      input.required = true; input.maxLength = options.multiline ? 20000 : 160; form.append(label, input);
      if (options.inputHelp) { const help = document.createElement('p'); help.className = 'dialog-help'; help.textContent = options.inputHelp; help.id = browserUuid(); input.setAttribute('aria-describedby', help.id); form.append(help); }
    }
    const checkbox = document.createElement('input'); checkbox.type = 'checkbox';
    if (options.checkLabel) {
      checkbox.required = true;
      const label = document.createElement('label'); label.className = 'hosted-confirm-loss';
      label.append(checkbox, document.createTextNode(options.checkLabel)); form.append(label);
    }
    const actions = document.createElement('div'); actions.className = 'row dialog-actions';
    const cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'secondary'; cancel.textContent = options.cancelLabel ?? '取消'; cancel.hidden = !!options.hideCancel;
    const submit = document.createElement('button'); submit.type = 'submit'; submit.className = options.submitClass ?? 'primary'; submit.textContent = options.submit;
    let busy = false, failed = false;
    const update = () => { submit.disabled = busy || !!options.checkLabel && !checkbox.checked; cancel.disabled = busy; checkbox.disabled = busy; close.disabled = busy; };
    checkbox.onchange = update; update();
    const finish = (ok: boolean) => { dialog.close(); resolve(ok); };
    cancel.onclick = () => { if (!busy) finish(false); };
    close.onclick = () => { if (!busy) finish(false); };
    dialog.oncancel = event => { event.preventDefault(); if (!busy) finish(false); };
    form.onsubmit = async event => {
      event.preventDefault(); if (busy || options.checkLabel && !checkbox.checked) return;
      error.textContent = ''; busy = true; update();
      if (options.pending) submit.textContent = options.pending;
      try { await options.onSubmit(input.value.trim(), checkbox.checked); finish(true); }
      catch (cause: any) { failed = true; error.textContent = cause.message; dialog.classList.add('has-error'); (options.label ? input : options.hideCancel ? submit : cancel).focus(); }
      finally { busy = false; update(); submit.textContent = failed ? options.retrySubmit ?? options.submit : options.submit; }
    };
    actions.append(cancel, submit); form.append(error, actions); body.append(form);
    if (options.footnote) { const note = document.createElement('p'); note.className = 'dialog-bottom-note'; note.textContent = options.footnote; body.append(note); }
    document.body.append(dialog); dialog.showModal(); (options.label ? input : options.hideCancel ? submit : cancel).focus();
  });
}

export const browserCredential = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('');
