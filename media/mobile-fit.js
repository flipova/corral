'use strict';
/* What is made for a wide window, on a narrow screen: buttons that would take several lines go behind one, a button alone
 * stays beside its text, long explanations are folded. Done after each drawing, before it is painted; the screens and
 * the views of the plugins need to know nothing of it. */
window.corralFit = ({ T, ic, h, btn, dialog }) => {
  const narrow = matchMedia('(max-width: 760px)');
  const OUT = '.bar, .overlay, .floating, .segmented, .tabs, .tv-actions, .tv-order, .empty, .ai-layout, .term-line, .tour-card, .phone-more';
  const opened = new Set(), LONG = 170;
  const lines = list => { const tops = []; for (const b of list) { const r = b.getBoundingClientRect(), m = (r.top + r.bottom) / 2; if (r.width && !tops.some(t => Math.abs(t - m) < 12)) tops.push(m); } return tops.length; };
  const nameOf = b => [...b.childNodes].filter(x => !x.classList?.contains('plugin-badge')).map(x => x.textContent).join('').trim() || b.getAttribute('aria-label') || b.title;

  /** One line of buttons: the main one, those that fit, and the others in a list. */
  function gather(parent, list) {
    if (list.length < 3 || lines(list) < 2) return;
    const more = btn('', () => dialog(T('Actions', 'Actions'), done => ({ body: h('div', { class: 'panel-b' }, h('div', { class: 'ask-list' }, ...hidden.map(b => {
      const icon = b.querySelector(':scope > svg')?.cloneNode(true), menu = b.getAttribute('aria-haspopup') === 'menu';
      return h('button', { type: 'button', class: 'ask-item' + (b.classList.contains('danger') ? ' danger' : ''), disabled: b.disabled, onclick: () => { done(null); b.click(); } }, icon || ic('dot'), h('span', { class: 'ask-main' }, menu ? T('More…', 'Plus…') : nameOf(b)));
    }))) })), { icon: 'dots', title: T('Other actions', 'Autres actions') });
    more.classList.add('phone-more'); more.setAttribute('aria-haspopup', 'dialog'); const hidden = [];
    list.at(-1).after(more);
    const main = list.find(b => b.classList.contains('primary')) || list[0];
    const order = [...list].reverse().filter(b => b !== main).sort((a, b) => (b.disabled || b.getAttribute('aria-haspopup') === 'menu') - (a.disabled || a.getAttribute('aria-haspopup') === 'menu'));
    for (const b of order) { b.classList.add('phone-away'); hidden.push(b); if (lines([...list.filter(x => !hidden.includes(x)), more]) < 2) break; }
    // still two lines, beside a field or tabs: the main one keeps its icon only, another one joins the list
    if (lines([main, more]) > 1) { if (main.classList.contains('primary') && main.querySelector(':scope > svg')) main.classList.add('phone-short'); else { main.classList.add('phone-away'); hidden.push(main); } }
    hidden.sort((a, b) => list.indexOf(a) - list.indexOf(b));
  }
  function fold(el) {
    const text = el.textContent; if (text.length < LONG) return;
    el.classList.add('phone-fold'); el.classList.toggle('open', opened.has(text));
    el.addEventListener('click', e => { if (e.target.closest('a, button')) return; opened.has(text) ? opened.delete(text) : opened.add(text); el.classList.toggle('open'); });
  }
  function fit(root) {
    if (!narrow.matches || root.querySelector('.tv-drag')) return;
    for (const r of root.querySelectorAll('.r:not(.phone-seen)')) {
      r.classList.add('phone-seen'); const act = r.querySelector(':scope > .r-act'); if (!act) continue;
      const wide = [...act.children].reduce((n, x) => n + x.getBoundingClientRect().width + 6, 0); if (wide > r.clientWidth * .42) r.classList.add('under');
    }
    const groups = new Map();
    for (const b of root.querySelectorAll('.btn')) if (!b.closest(OUT) && !b.parentElement.dataset.fit) { const l = groups.get(b.parentElement) || []; l.push(b); groups.set(b.parentElement, l); }
    for (const [parent, list] of groups) { parent.dataset.fit = '1'; gather(parent, list); }
    for (const el of root.querySelectorAll('.note > span:not(.phone-fold), .gv-problems > span:not(.phone-fold), .panel-b > p:not(.phone-fold), .muted.small:not(.phone-fold)')) if (!el.closest('.overlay')) fold(el);
  }
  function undo(root) {
    for (const m of root.querySelectorAll('.phone-more')) m.remove();
    for (const c of ['phone-away', 'phone-short', 'phone-seen', 'under']) for (const x of root.querySelectorAll('.' + c)) x.classList.remove(c);
    for (const x of root.querySelectorAll('[data-fit]')) delete x.dataset.fit;
  }
  // a touch beside a menu closes it, and does nothing to what is under it
  let closing = false;
  addEventListener('pointerdown', e => { const m = narrow.matches && document.querySelector('.floating.menu'); closing = !!m && !m.contains(e.target); }, true);
  addEventListener('click', e => { if (!closing) return; closing = false; e.preventDefault(); e.stopPropagation(); }, true);
  return root => {
    const watch = new MutationObserver(() => again()), again = () => { watch.disconnect(); try { fit(root); } finally { watch.observe(root, { childList: true, subtree: true }); } };
    let width = innerWidth; addEventListener('resize', () => { if (innerWidth === width) return; width = innerWidth; undo(root); again(); }); // the keyboard only changes the height
    again();
  };
};
