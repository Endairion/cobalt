/**
 * Asking a question, in the app's own voice.
 *
 * These used to be `dialog.showMessageBox`, which draws a Windows message box:
 * a different typeface, a different grey, buttons in the other order, and a
 * title bar naming the executable. It reads as though something has gone wrong
 * rather than as part of the app.
 *
 * What the native one genuinely gave us was modality and keyboard handling, so
 * this keeps both: a layer over the whole window, Enter answers yes, Escape
 * answers no, and a destructive question opens with Cancel focused so leaning
 * on the space bar cannot drop a table.
 *
 * It does not go through `showOverlay`, which holds one modal at a time. Half
 * these questions are asked *from* a modal — "run this ALTER TABLE?" from the
 * schema dialog — and reusing that slot would tear the dialog behind it down.
 * So each question gets its own layer above whatever is already there, and
 * they stack.
 *
 * File pickers stay native. Those are the operating system's job and there is
 * no honest way to replace them.
 */

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * ask({ title, message, detail, confirmLabel, cancelLabel, destructive, code, okOnly })
 * resolves true if confirmed and false otherwise — including Escape and the
 * backdrop, because every one of those means "no".
 */
export function ask({
  title = 'Cobalt',
  message = '',
  detail = '',
  confirmLabel = 'OK',
  cancelLabel = 'Cancel',
  destructive = false,
  code = false,
  okOnly = false,
} = {}) {
  return new Promise((resolve) => {
    const returnTo = document.activeElement;
    let settled = false;

    const layer = document.createElement('div');
    layer.className = 'overlay ask-layer';
    layer.innerHTML = `
      <div class="modal ask-modal${destructive ? ' danger' : ''}" role="alertdialog" aria-modal="true">
        <h2>${esc(title)}</h2>
        <div class="body">
          <div class="ask-message">${esc(message)}</div>
          ${detail ? `<div class="ask-detail${code ? ' code' : ''}">${esc(detail)}</div>` : ''}
        </div>
        <div class="foot">
          <span class="spacer"></span>
          ${okOnly ? '' : `<button class="btn ghost" data-ask="no">${esc(cancelLabel)}</button>`}
          <button class="btn ${destructive ? 'danger' : 'primary'}" data-ask="yes">${esc(confirmLabel)}</button>
        </div>
      </div>`;

    const finish = (answer) => {
      if (settled) return;
      settled = true;
      // Capture phase on `window`, so it runs before the handler `showOverlay`
      // put on `document` — otherwise Escape would close the dialog underneath
      // as well as this question.
      window.removeEventListener('keydown', onKey, true);
      layer.remove();
      if (returnTo && returnTo.isConnected && returnTo.focus) returnTo.focus();
      resolve(answer);
    };

    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
      if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); finish(true); }
    };

    layer.addEventListener('mousedown', (e) => { if (e.target === layer) finish(false); });
    layer.addEventListener('click', (e) => {
      const b = e.target.closest('[data-ask]');
      if (b) finish(b.dataset.ask === 'yes');
    });

    window.addEventListener('keydown', onKey, true);
    document.body.append(layer);

    // A question that destroys something opens on Cancel. Everything else opens
    // on the answer you almost certainly want.
    const first = layer.querySelector(destructive && !okOnly ? '[data-ask="no"]' : '[data-ask="yes"]');
    if (first) setTimeout(() => first.focus(), 0);
  });
}

/**
 * A question with more than two answers.
 *
 * `buttons` is [{ key, label, kind }] in reading order, left to right, and it
 * resolves the key that was pressed. Escape and the backdrop resolve null,
 * which every caller should treat as "do nothing" — the safe answer is always
 * the one you get by refusing to answer.
 *
 * Two of these questions are worth having three answers: leaving work behind
 * is not a yes-or-no, because "keep it and don't go" is a different thing from
 * "go and throw it away".
 */
export function choose({
  title = 'Cobalt', message = '', detail = '', code = false, buttons = [],
} = {}) {
  return new Promise((resolve) => {
    const returnTo = document.activeElement;
    let settled = false;

    const layer = document.createElement('div');
    layer.className = 'overlay ask-layer';
    layer.innerHTML = `
      <div class="modal ask-modal" role="alertdialog" aria-modal="true">
        <h2>${esc(title)}</h2>
        <div class="body">
          <div class="ask-message">${esc(message)}</div>
          ${detail ? `<div class="ask-detail${code ? ' code' : ''}">${esc(detail)}</div>` : ''}
        </div>
        <div class="foot">
          <span class="spacer"></span>
          ${buttons.map((b) => `<button class="btn ${esc(b.kind || 'ghost')}" data-choice="${esc(b.key)}">${esc(b.label)}</button>`).join('')}
        </div>
      </div>`;

    const finish = (key) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('keydown', onKey, true);
      layer.remove();
      if (returnTo && returnTo.isConnected && returnTo.focus) returnTo.focus();
      resolve(key);
    };

    // No Enter shortcut here: with three answers there is no one obvious yes,
    // and guessing which one someone meant is how you lose their work.
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault(); e.stopPropagation(); finish(null);
    };

    layer.addEventListener('mousedown', (e) => { if (e.target === layer) finish(null); });
    layer.addEventListener('click', (e) => {
      const b = e.target.closest('[data-choice]');
      if (b) finish(b.dataset.choice);
    });

    window.addEventListener('keydown', onKey, true);
    document.body.append(layer);

    const first = layer.querySelector('[data-choice]');
    if (first) setTimeout(() => first.focus(), 0);
  });
}

/**
 * A question that wants typing rather than a button.
 *
 * `fields` is [{ key, label, value, placeholder, hint, type }] where type is
 * text, textarea or checkbox. Resolves an object keyed the same way, or null
 * if it was dismissed — null means "no" here as everywhere else.
 *
 * It stacks like the rest of these, which is the point: filling in the
 * placeholders of a saved query is asked from the library window, and that
 * window has to still be there afterwards.
 */
export function form({
  title = 'Cobalt', message = '', fields = [],
  confirmLabel = 'OK', cancelLabel = 'Cancel', wide = false,
} = {}) {
  return new Promise((resolve) => {
    const returnTo = document.activeElement;
    let settled = false;

    const layer = document.createElement('div');
    layer.className = 'overlay ask-layer';
    layer.innerHTML = `
      <div class="modal ask-modal form-modal${wide ? ' wide' : ''}" role="dialog" aria-modal="true">
        <h2>${esc(title)}</h2>
        <div class="body">
          ${message ? `<div class="ask-message">${esc(message)}</div>` : ''}
          ${fields.map((f) => {
            const id = `form-${esc(f.key)}`;
            if (f.type === 'checkbox') {
              return `<label class="checkline"><input type="checkbox" id="${id}" data-key="${esc(f.key)}"${f.value ? ' checked' : ''} /> ${esc(f.label)}</label>`;
            }
            const input = f.type === 'textarea'
              ? `<textarea id="${id}" data-key="${esc(f.key)}" rows="${Number(f.rows) || 5}" spellcheck="false" placeholder="${esc(f.placeholder || '')}">${esc(f.value || '')}</textarea>`
              : `<input type="text" id="${id}" data-key="${esc(f.key)}" value="${esc(f.value || '')}" placeholder="${esc(f.placeholder || '')}" spellcheck="false" />`;
            return `<div class="field">
              <label for="${id}">${esc(f.label)}</label>
              ${input}
              ${f.hint ? `<div class="field-hint">${esc(f.hint)}</div>` : ''}
            </div>`;
          }).join('')}
        </div>
        <div class="foot">
          <span class="spacer"></span>
          <button class="btn ghost" data-form="no">${esc(cancelLabel)}</button>
          <button class="btn primary" data-form="yes">${esc(confirmLabel)}</button>
        </div>
      </div>`;

    const values = () => {
      const out = {};
      for (const node of layer.querySelectorAll('[data-key]')) {
        out[node.dataset.key] = node.type === 'checkbox' ? node.checked : node.value;
      }
      return out;
    };

    const finish = (ok) => {
      if (settled) return;
      settled = true;
      const answer = ok ? values() : null;
      window.removeEventListener('keydown', onKey, true);
      layer.remove();
      if (returnTo && returnTo.isConnected && returnTo.focus) returnTo.focus();
      resolve(answer);
    };

    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
      // Enter submits, except in a textarea, where it is a newline and nothing
      // else. Ctrl+Enter submits from there, as it does everywhere in the app.
      if (e.key === 'Enter') {
        const inText = e.target && e.target.tagName === 'TEXTAREA';
        if (inText && !(e.ctrlKey || e.metaKey)) return;
        e.preventDefault(); e.stopPropagation(); finish(true);
      }
    };

    layer.addEventListener('mousedown', (e) => { if (e.target === layer) finish(false); });
    layer.addEventListener('click', (e) => {
      const b = e.target.closest('[data-form]');
      if (b) finish(b.dataset.form === 'yes');
    });

    window.addEventListener('keydown', onKey, true);
    document.body.append(layer);

    const first = layer.querySelector('input[type="text"], textarea, input[type="checkbox"]');
    if (first) setTimeout(() => { first.focus(); if (first.select) first.select(); }, 0);
  });
}

/** A statement rather than a question: one button, and nothing to decide. */
export function tell(opts) {
  return ask({ confirmLabel: 'OK', ...opts, okOnly: true });
}
