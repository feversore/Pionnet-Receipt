const form = document.querySelector('#preview-login');
const modal = document.querySelector('.login-recovery');
const hint = document.querySelector('#credential-hint');

for (const input of form.querySelectorAll('input')) input.readOnly = false;
function retryLogin() {
  showLoading(loadingStates.authenticating);
}
form.addEventListener('submit', event => {
  event.preventDefault();
  retryLogin();
});
if (modal) {
  modal.showModal();
  modal.querySelector('[data-close]').addEventListener('click', () => modal.close());
  modal.querySelector('[data-retry]').addEventListener('click', () => {
    modal.close();
    retryLogin();
  });
  modal.addEventListener('close', () => {
    if (!document.querySelector('.shell').inert) form.querySelector('button').focus();
  });
}
if (hint) {
  form.elements.pw.focus();
  form.addEventListener('input', () => {
    hint.hidden = true;
    form.elements.pw.removeAttribute('aria-invalid');
    form.elements.pw.removeAttribute('aria-describedby');
  }, { once: true });
}
