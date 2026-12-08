/* Observe the official login page in the tab that owns an interrupted task. */
(() => {
'use strict';
const Auth = globalThis.MSAAuthRecovery;
const route = () => Auth.loginRoute(location.href);
if (window !== window.top || !route()) return;

function visible(el) {
  if (!el?.isConnected || !el.getClientRects().length || el.closest('[hidden],[inert],[aria-hidden="true"]') ||
      getComputedStyle(el).visibility !== 'visible') return false;
  for (let node=el; node; node=node.parentElement) {
    if (Number(getComputedStyle(node).opacity) === 0) return false;
  }
  return true;
}
const enabled = el => el && !el.matches(':disabled,[aria-disabled="true"]');
const unique = (root, selector, matches = () => true) => {
  const nodes = [...root.querySelectorAll(selector)].filter(matches);
  return nodes.length === 1 ? nodes[0] : null;
};
const challenge = () => [...document.querySelectorAll(
  '#use-captcha-container, #captcha, .yidun_popup, .yidun_modal, iframe[title*="验证码"]'
)].some(el => visible(el) && (el.childElementCount > 0 || el.localName === 'iframe'));

function controls(current) {
  if (current?.page !== 'center' || !current.course || challenge()) return null;
  const surface = unique(document,'#login_center_app .login-center.login-form',visible);
  if (!surface || !unique(surface,'form input[type="password"]',visible)) return null;
  const agreement = unique(surface,'.privacy-checkbox',visible);
  const checkbox = agreement && unique(agreement,'input[type="checkbox"]',enabled);
  const submit = unique(surface,'button.btn-block__grandient_login',el => visible(el) && enabled(el) &&
    /^(?:登录|log in)$/i.test(el.innerText.trim()));
  return checkbox && submit ? {checkbox,submit} : null;
}

let requested = false;

function probe() {
  const current = route();
  if (!current) return null;
  return {...current, challenge:challenge(), canSubmit:!requested && Boolean(controls(current))};
}

async function submit(course) {
  const current = route();
  const first = current?.course === course && !requested && controls(current);
  if (!first) return false;
  if (!first.checkbox.checked) first.checkbox.click();
  await Promise.resolve();
  const now = route();
  const next = now?.course === course && controls(now);
  if (requested || !next?.checkbox.checked || next.submit !== first.submit) return false;
  requested = true;
  next.submit.click();
  return true;
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.id !== chrome.runtime.id || sender.tab) return false;
  if (msg?.kind === 'auth-probe') reply(probe());
  if (msg?.kind === 'auth-submit' && msg.agreed === true) {
    submit(msg.course).then(reply,()=>reply(false));
    return true;
  }
  return false;
});

function detect() {
  if (route()?.course) chrome.runtime.sendMessage({kind:'auto-login-detected'}).catch(()=>{});
}

window.addEventListener('pageshow', detect);
detect();
})();
