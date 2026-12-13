function editorText(element) {
  const lines = [];
  let inline = '';
  for (const node of element.childNodes) {
    if (node.nodeName === 'BR') {
      lines.push(inline);
      inline = '';
    } else if (node.nodeName === 'DIV' || node.nodeName === 'P') {
      // Chromium represents an empty editor line as <div><br></div>.
      // innerText can count both the block and its placeholder as breaks.
      if (inline) lines.push(inline);
      inline = '';
      lines.push(editorText(node));
    } else {
      inline += node.textContent;
    }
  }
  if (inline) lines.push(inline);
  return lines.join('\n');
}

let dirty = false;
let allowNavigation = false;
const discardPrompt = '저장하지 않은 변경 사항이 있어요. 이 페이지를 떠날까요?';
function warnBeforeLeaving(event) {
  if (allowNavigation) return;
  event.preventDefault();
  event.returnValue = true;
}

function setDirty(value) {
  if (dirty === value) return;
  dirty = value;
  if (dirty) window.addEventListener('beforeunload', warnBeforeLeaving);
  else window.removeEventListener('beforeunload', warnBeforeLeaving);
}

const form = document.getElementById('haru-form');
if (form) {
  const field = document.getElementById('haru-field');
  const editor = document.getElementById('haru-entry');
  const status = document.getElementById('haru-save-status');
  const original = field.value;
  const originalStatus = status.textContent;
  const originalState = status.dataset.state;
  const retryDraft = form.dataset.draft === 'true';

  editor.textContent = original;
  editor.dataset.empty = String(!original.trim());
  field.hidden = true;
  editor.hidden = false;
  setDirty(retryDraft);

  editor.addEventListener('input', () => {
    const value = editorText(editor);
    editor.dataset.empty = String(!value.trim());
    editor.removeAttribute('aria-invalid');
    setDirty(retryDraft || value !== original);
    const nextState = dirty ? 'dirty' : originalState;
    if (status.dataset.state !== nextState) {
      status.dataset.state = nextState;
      status.textContent = dirty ? '저장하지 않은 변경 사항' : originalStatus;
    }
  });
  form.addEventListener('submit', () => {
    field.value = editorText(editor);
    allowNavigation = true;
  });
  document.addEventListener('click', event => {
    if (!dirty || event.defaultPrevented || event.button !== 0 ||
        event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element && event.target.closest('a[href]');
    if (!link || (link.target && link.target !== '_self')) return;
    if (window.confirm(discardPrompt)) allowNavigation = true;
    else event.preventDefault();
  });
}

if (document.body.dataset.signedIn === 'true') {
  let checking = false;
  let leaving = false;
  document.querySelector('form[action="/logout"]')?.addEventListener('submit', event => {
    if (dirty && !window.confirm('저장하지 않은 변경 사항이 있어요. 로그아웃할까요?')) {
      event.preventDefault();
      return;
    }
    leaving = true;
    allowNavigation = true;
  });

  async function checkSession() {
    if (checking || leaving) return;
    checking = true;
    try {
      const response = await fetch('/session', { cache: 'no-store' });
      if (!leaving && response.status === 401) {
        leaving = true;
        allowNavigation = true;
        window.location.replace(dirty ? '/signed-out?draft=discarded' : '/signed-out');
      }
    } catch {
      // A short interruption doesn't indicate logout; the next check retries.
    } finally {
      checking = false;
    }
  }

  window.setInterval(checkSession, 600);
  window.addEventListener('pageshow', () => {
    allowNavigation = false;
    leaving = false;
    checkSession();
  });
  window.addEventListener('focus', checkSession);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) checkSession();
  });
}
