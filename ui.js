/* ui.js — UI vrstva (Liquid Glass redesign)
   - collapsible sidebar (stav v localStorage), mobilní off-canvas
   - jednotné dropdowny: nativní <select> se vizuálně nahradí skleněným popoverem,
     <select> zůstává skrytý jako zdroj pravdy (app.js dál pracuje s .value / onchange)
   - umístění vlastních menu (.menu) do vrstvy nad obsahem, aby je nic neořezávalo
   - modály, správa klientů, uživatelský účet
   Logika dat zůstává v app.js; tady je jen prezentační vrstva.
*/
(function () {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

  /* =========================================================
     POPOVER VRSTVA – společné umístění pro všechny dropdowny
     ========================================================= */
  const layer = document.createElement('div');
  layer.id = 'popoverLayer';
  document.body.appendChild(layer);

  function placePopover(pop, anchor, opts = {}) {
    const r = anchor.getBoundingClientRect();
    const gap = 8, margin = 12;
    pop.style.position = 'fixed';
    pop.style.minWidth = Math.max(r.width, opts.minWidth || 180) + 'px';
    pop.style.maxHeight = '';
    pop.style.left = '0px';
    pop.style.top = '0px';
    const pw = pop.offsetWidth, ph = pop.offsetHeight;
    const vw = window.innerWidth, vh = window.innerHeight;

    let left = r.left;
    if (left + pw > vw - margin) left = Math.max(margin, r.right - pw);
    let top = r.bottom + gap;
    const spaceBelow = vh - r.bottom - gap - margin;
    const spaceAbove = r.top - gap - margin;
    let up = false;
    if (ph > spaceBelow && spaceAbove > spaceBelow) {
      up = true;
      top = Math.max(margin, r.top - gap - Math.min(ph, spaceAbove));
    }
    const maxH = up ? spaceAbove : spaceBelow;
    if (ph > maxH) pop.style.maxHeight = Math.max(120, maxH) + 'px';
    pop.style.left = Math.round(left) + 'px';
    pop.style.top = Math.round(top) + 'px';
    pop.classList.toggle('from-top', up);
  }

  /* vlastní menu z app.js (.menu) – volá se z toggleMenu() */
  function placeMenu(menu, anchor) {
    // uklid osiřelých menu (řádky tabulky se překreslují)
    $$('.menu', layer).forEach(m => {
      if (m !== menu && m.__anchor && !m.__anchor.isConnected) m.remove();
    });
    if (menu.parentElement !== layer) {
      menu.__anchor = anchor;
      layer.appendChild(menu);
    }
    closeSelect();
    const trigger = anchor.querySelector('button') || anchor;
    placePopover(menu, trigger);
  }

  function closeAllMenus() {
    $$('.menu:not([hidden])').forEach(m => { m.hidden = true; });
  }

  /* =========================================================
     GLASS SELECT – sjednocený vzhled a chování všech <select>
     ========================================================= */
  let openSel = null;      // { select, trigger, pop, idx }

  // když app.js nastaví select.value programově, aktualizujeme popisek
  ['value', 'selectedIndex'].forEach(prop => {
    const d = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, prop);
    if (!d || !d.set) return;
    Object.defineProperty(HTMLSelectElement.prototype, prop, {
      configurable: true, enumerable: d.enumerable,
      get() { return d.get.call(this); },
      set(v) { d.set.call(this, v); if (this.__gsSync) this.__gsSync(); }
    });
  });

  // chevron.up.chevron.down – indikátor pop-up tlačítka (macOS)
  const CHEVRON = '<svg class="gs-chevron" width="8" height="12" viewBox="0 0 8 12" fill="none" aria-hidden="true"><path d="M1.25 4.25L4 1.5l2.75 2.75M1.25 7.75L4 10.5l2.75-2.75" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const CHECK = '<svg class="gs-check" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  function statusTone(text) {
    const t = (text || '').toLowerCase();
    if (t.includes('nov')) return 'nova';
    if (t.includes('pro') || t.includes('běh')) return 'probiha';
    if (t.includes('hot')) return 'hotovo';
    return '';
  }

  function enhanceSelect(sel) {
    if (sel.__gs || sel.multiple || sel.closest('[data-native]')) return;
    sel.__gs = true;

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.innerHTML = '<span class="gs-label"></span>' + CHEVRON;
    const label = trigger.querySelector('.gs-label');

    const syncClasses = () => {
      const cls = Array.from(sel.classList).filter(c => c !== 'gs-native');
      trigger.className = ['gs-trigger', ...cls].join(' ');
    };
    const sync = () => {
      const o = sel.options[sel.selectedIndex];
      label.textContent = o ? o.text : '—';
      trigger.disabled = sel.disabled;
      const al = sel.getAttribute('aria-label');
      if (al) trigger.setAttribute('aria-label', al);
    };
    sel.__gsSync = sync;
    sel.__gsTrigger = trigger;

    sel.classList.add('gs-native');
    sel.tabIndex = -1;
    sel.setAttribute('aria-hidden', 'true');
    syncClasses();
    sync();
    sel.insertAdjacentElement('afterend', trigger);

    new MutationObserver(muts => {
      for (const m of muts) {
        if (m.type === 'attributes' && m.attributeName === 'class') syncClasses();
      }
      sync();
    }).observe(sel, { attributes: true, attributeFilter: ['class', 'disabled'], childList: true, subtree: true, characterData: true });
    sel.addEventListener('change', sync);

    trigger.addEventListener('click', (e) => {
      e.stopPropagation();
      if (openSel && openSel.select === sel) closeSelect();
      else openSelect(sel, trigger);
    });
    trigger.addEventListener('keydown', (e) => {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
        e.preventDefault();
        if (!openSel) openSelect(sel, trigger);
      }
    });
  }

  function openSelect(sel, trigger) {
    closeSelect();
    closeAllMenus();
    const pop = document.createElement('div');
    pop.className = 'popover gs-pop';
    pop.setAttribute('role', 'listbox');
    const isStatus = sel.classList.contains('statusSel');

    Array.from(sel.options).forEach((o, i) => {
      const it = document.createElement('div');
      it.className = 'gs-option' + (i === sel.selectedIndex ? ' is-selected' : '') + (o.disabled ? ' is-disabled' : '');
      it.setAttribute('role', 'option');
      it.dataset.index = i;
      const tone = isStatus ? statusTone(o.text) : '';
      it.innerHTML = CHECK + (tone ? `<span class="gs-dot tone-${tone}"></span>` : '') +
        `<span class="gs-text"></span>`;
      it.querySelector('.gs-text').textContent = o.text;
      it.addEventListener('mousemove', () => setActive(i));
      it.addEventListener('click', (e) => { e.stopPropagation(); choose(i); });
      pop.appendChild(it);
    });

    layer.appendChild(pop);
    openSel = { select: sel, trigger, pop, idx: sel.selectedIndex };
    trigger.setAttribute('aria-expanded', 'true');
    trigger.classList.add('is-open');
    placePopover(pop, trigger);
    setActive(Math.max(0, sel.selectedIndex), true);
    requestAnimationFrame(() => pop.classList.add('is-in'));
  }

  function setActive(i, scroll) {
    if (!openSel) return;
    const items = $$('.gs-option', openSel.pop);
    if (!items.length) return;
    i = Math.max(0, Math.min(items.length - 1, i));
    openSel.idx = i;
    items.forEach((el, k) => el.classList.toggle('is-active', k === i));
    if (scroll) items[i].scrollIntoView({ block: 'nearest' });
  }

  function choose(i) {
    if (!openSel) return;
    const { select, trigger } = openSel;
    const o = select.options[i];
    closeSelect();
    trigger.focus();
    if (!o || o.disabled || i === select.selectedIndex) return;
    select.selectedIndex = i;
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function closeSelect() {
    if (!openSel) return;
    openSel.pop.remove();
    openSel.trigger.setAttribute('aria-expanded', 'false');
    openSel.trigger.classList.remove('is-open');
    openSel = null;
  }

  document.addEventListener('keydown', (e) => {
    if (openSel) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setActive(openSel.idx + 1, true); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(openSel.idx - 1, true); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(openSel.idx); }
      else if (e.key === 'Escape' || e.key === 'Tab') { const t = openSel.trigger; closeSelect(); if (e.key === 'Escape') t.focus(); }
      return;
    }
    if (e.key === 'Escape') {
      if ($$('.menu:not([hidden])').length) { closeAllMenus(); return; }
      const open = $$('.modal-backdrop').filter(m => m.style.display === 'flex').pop();
      if (open) { closeModal(open.id); return; }
      if (document.documentElement.classList.contains('sb-mobile-open')) toggleMobileSidebar(false);
    }
  });
  document.addEventListener('click', (e) => {
    if (openSel && !openSel.pop.contains(e.target)) closeSelect();
  });
  // při změně velikosti okna popovery zavřeme; při scrollu je posuneme s tlačítkem
  // a zavřeme až ve chvíli, kdy tlačítko zmizí z obrazovky
  const closeFloating = () => { closeSelect(); closeAllMenus(); };
  const inView = (el) => {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    return r.bottom > 0 && r.top < window.innerHeight && r.width > 0;
  };
  const followScroll = (e) => {
    if (e && e.target && e.target.closest && e.target.closest('.popover, .menu')) return;
    if (openSel) {
      if (inView(openSel.trigger)) placePopover(openSel.pop, openSel.trigger); else closeSelect();
    }
    $$('.menu:not([hidden])').forEach(m => {
      const a = m.__anchor; const btn = a && (a.querySelector('button') || a);
      if (inView(btn)) placePopover(m, btn); else m.hidden = true;
    });
  };
  window.addEventListener('resize', closeFloating);
  window.addEventListener('scroll', followScroll, true);

  // vylepšit existující i nově přidané selecty
  $$('select').forEach(enhanceSelect);
  new MutationObserver(muts => {
    for (const m of muts) for (const n of m.addedNodes) {
      if (n.nodeType !== 1) continue;
      if (n.tagName === 'SELECT') enhanceSelect(n);
      else n.querySelectorAll && n.querySelectorAll('select').forEach(enhanceSelect);
    }
  }).observe(document.body, { childList: true, subtree: true });

  /* =========================================================
     MODÁLY
     ========================================================= */
  function openModal(id) {
    const m = document.getElementById(id);
    if (!m) return;
    closeSelect(); closeAllMenus();
    m.style.display = 'flex';
    const f = m.querySelector('input:not([readonly]):not([type="checkbox"]), .gs-trigger');
    if (f) setTimeout(() => f.focus(), 60);
  }
  function closeModal(id) {
    const m = document.getElementById(id);
    if (m) m.style.display = 'none';
  }
  document.addEventListener('click', (e) => {
    const closer = e.target.closest('[data-close]');
    if (closer) { closeModal(closer.dataset.close); return; }
    const opener = e.target.closest('[data-open]');
    if (opener) { openModal(opener.dataset.open); if (isMobile()) toggleMobileSidebar(false); }
  });
  $$('.modal-backdrop').forEach(bd => {
    bd.addEventListener('mousedown', (e) => { bd.__downOnBackdrop = e.target === bd; });
    bd.addEventListener('click', (e) => {
      if (e.target === bd && bd.__downOnBackdrop) bd.style.display = 'none';
    });
  });

  /* =========================================================
     SIDEBAR
     ========================================================= */
  const root = document.documentElement;
  const SB_KEY = 'vp.sidebarCollapsed';
  const isMobile = () => window.matchMedia('(max-width: 900px)').matches;

  if (localStorage.getItem(SB_KEY) === '1') root.classList.add('sb-collapsed');

  function toggleSidebar() {
    if (isMobile()) { toggleMobileSidebar(); return; }
    const c = root.classList.toggle('sb-collapsed');
    localStorage.setItem(SB_KEY, c ? '1' : '0');
    closeSelect(); closeAllMenus();
  }
  function toggleMobileSidebar(force) {
    const open = typeof force === 'boolean' ? force : !root.classList.contains('sb-mobile-open');
    root.classList.toggle('sb-mobile-open', open);
  }
  $('#sbToggle')?.addEventListener('click', toggleSidebar);
  $('#sbMobileBtn')?.addEventListener('click', () => toggleMobileSidebar(true));
  $('#sbScrim')?.addEventListener('click', () => toggleMobileSidebar(false));

  // po animaci šířky přepočítat zarovnání patičky
  $('#sidebar')?.addEventListener('transitionend', (e) => {
    if (e.propertyName === 'width') alignFooterBubbles();
  });

  // akce v sidebaru
  $('#navReport')?.addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (isMobile()) toggleMobileSidebar(false);
  });
  $('#btnExport')?.addEventListener('click', () => {
    if (typeof exportExcel === 'function') exportExcel();
  });

  /* =========================================================
     SCROLL EDGE EFFECT – rozmazání obsahu pod toolbarem jen při scrollu
     ========================================================= */
  const onScroll = () => root.classList.toggle('is-scrolled', window.scrollY > 4);
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  /* =========================================================
     ZAROVNÁNÍ SOUČTŮ V PATIČCE POD SLOUPCE DNŮ
     ========================================================= */
  function alignFooterBubbles() {
    const ths = document.querySelectorAll('.grid thead th.th-day');
    const footerWrap = document.querySelector('.sum-footer-wrap');
    if (!ths.length || !footerWrap) return;
    const wrapRect = footerWrap.getBoundingClientRect();
    ths.forEach((th, i) => {
      const bubble = document.getElementById('sumBubble' + i);
      if (!bubble) return;
      const thRect = th.getBoundingClientRect();
      bubble.style.left = Math.round(thRect.left + thRect.width / 2 - wrapRect.left) + 'px';
    });
  }
  window.addEventListener('resize', alignFooterBubbles);
  requestAnimationFrame(() => requestAnimationFrame(alignFooterBubbles));
  window.alignFooterBubbles = alignFooterBubbles;

  /* =========================================================
     UŽIVATEL – sidebar karta + modál účtu
     ========================================================= */
  function initialsOf(name) {
    const parts = String(name || '').trim().split(/[\s._-]+/).filter(Boolean);
    if (!parts.length) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  function syncUserCard() {
    const name = ($('#userAvatarInitials')?.textContent || '').trim();
    const email = window.__currentUserEmail || '';
    $$('[data-user-initials]').forEach(el => { el.textContent = initialsOf(name || email); });
    $$('[data-user-email]').forEach(el => { el.textContent = email; });
  }
  const nameEl = $('#userAvatarInitials');
  if (nameEl) new MutationObserver(syncUserCard).observe(nameEl, { childList: true, characterData: true, subtree: true });

  $('#btnUserMenu')?.addEventListener('click', () => {
    const email = window.__currentUserEmail || '';
    $('#modalUserEmail').textContent = email;
    const displayName = (typeof nameFromEmail === 'function') ? nameFromEmail(email) : email.split('@')[0];
    $('#userDisplayName').value = displayName;
    $('#userDisplayNameText').textContent = displayName;
    $('#modalUserAvatar').textContent = initialsOf(displayName || email);
    $('#userNewPass1').value = '';
    $('#userNewPass2').value = '';
    $('#userPassMsg').style.display = 'none';
    openModal('modalUser');
    if (isMobile()) toggleMobileSidebar(false);
  });

  function passMsg(text, ok) {
    const msg = $('#userPassMsg');
    msg.textContent = text;
    msg.className = 'form-msg ' + (ok ? 'is-ok' : 'is-err');
    msg.style.display = 'block';
  }
  $('#btnUserSavePass')?.addEventListener('click', async () => {
    const p1 = $('#userNewPass1').value;
    const p2 = $('#userNewPass2').value;
    if (!p1 || !p2) return passMsg('Vyplň obě pole.');
    if (p1 !== p2) return passMsg('Hesla se neshodují.');
    if (p1.length < 6) return passMsg('Heslo musí mít aspoň 6 znaků.');
    try {
      const sb = window.__sb || (typeof state !== 'undefined' && state.sb);
      if (!sb) throw new Error('Supabase není inicializováno');
      const { error } = await sb.auth.updateUser({ password: p1 });
      if (error) throw error;
      passMsg('Heslo bylo úspěšně změněno.', true);
      $('#userNewPass1').value = '';
      $('#userNewPass2').value = '';
    } catch (e) {
      passMsg(e.message || 'Změna hesla selhala.');
    }
  });

  async function logout() {
    try {
      const sb = window.__sb || (typeof state !== 'undefined' && state.sb);
      if (sb) await sb.auth.signOut();
    } catch (e) {}
    location.reload();
  }
  $('#btnUserLogout')?.addEventListener('click', logout);
  $('#navLogout')?.addEventListener('click', logout);

  /* =========================================================
     SPRÁVA KLIENTŮ
     ========================================================= */
  const clientSearch = $('#clientSearch');
  const clientList = $('#clientList');

  function jobsCount(clientId) {
    if (typeof state === 'undefined') return 0;
    return state.jobs.filter(j => String(j.client_id) === String(clientId)).length;
  }

  function renderClientsList() {
    if (!clientList || typeof state === 'undefined') return;
    const q = (clientSearch?.value || '').trim().toLowerCase();
    const items = state.clients.filter(c => !q || c.name.toLowerCase().includes(q));
    $('#clientCount').textContent = state.clients.length;
    clientList.innerHTML = '';
    if (!items.length) {
      clientList.innerHTML = `<div class="list-empty">${q ? 'Nic nenalezeno.' : 'Zatím žádní klienti.'}</div>`;
      return;
    }
    for (const c of items) {
      const n = jobsCount(c.id);
      const sub = [c.ico ? `IČO ${c.ico}` : '', c.contact_person || '', firstLine(c.address)].filter(Boolean).join(' · ');
      const row = document.createElement('div');
      row.className = 'list-row list-row-btn';
      row.tabIndex = 0;
      row.setAttribute('role', 'button');
      row.innerHTML = `
        <span class="list-avatar"></span>
        <span class="list-text"><span class="list-title"></span><span class="list-sub"></span></span>
        <span class="list-meta"></span>
        <button class="icon-btn danger" type="button" title="${n ? 'Klienta nelze smazat, má zakázky' : 'Smazat klienta'}" ${n ? 'disabled' : ''}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M3 4h10M6 4V2.5a.5.5 0 01.5-.5h3a.5.5 0 01.5.5V4M6.5 7v5M9.5 7v5M4 4l.8 8.5a1 1 0 001 .9h4.4a1 1 0 001-.9L12 4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
        <svg class="list-chevron" width="8" height="13" viewBox="0 0 8 13" fill="none"><path d="M1.5 1.5l5 5-5 5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
      row.querySelector('.list-avatar').textContent = initialsOf(c.name);
      row.querySelector('.list-title').textContent = c.name;
      const subEl = row.querySelector('.list-sub');
      if (sub) subEl.textContent = sub; else subEl.remove();
      row.querySelector('.list-meta').textContent = `${n} ${n === 1 ? 'zakázka' : (n >= 2 && n <= 4 ? 'zakázky' : 'zakázek')}`;
      row.addEventListener('click', (e) => { if (!e.target.closest('.icon-btn')) openClientForm(c); });
      row.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target === row) { e.preventDefault(); openClientForm(c); } });
      row.querySelector('.icon-btn').addEventListener('click', async () => {
        if (!confirm(`Opravdu smazat klienta „${c.name}“?`)) return;
        const { error } = await state.sb.from('client').delete().eq('id', c.id);
        if (error) return showErr(error.message);
        await reloadAfterClientChange();
      });
      clientList.appendChild(row);
    }
  }

  const firstLine = (s) => (s || '').split(/\r?\n/)[0].trim();

  /* ---- formulář klienta (přidání i úprava) ---- */
  let editingClient = null;
  // pole formuláře → sloupce tabulky client
  const CF = {
    ico: '#newClientIco', name: '#newClientName', dic: '#newClientDic', address: '#newClientAddress',
    contact_person: '#newClientContact', contact_phone: '#newClientPhone', contact_email: '#newClientEmail',
  };
  const field = (k) => $(CF[k]);

  function aresMsg(text, kind) {
    const el = $('#aresMsg');
    if (!el) return;
    el.hidden = !text;
    el.textContent = text || '';
    el.className = 'form-footnote' + (kind ? ` is-${kind}` : '');
  }

  function openClientForm(c) {
    editingClient = c || null;
    for (const k of Object.keys(CF)) field(k).value = (c && c[k]) || '';
    aresMsg('');
    $('#mClientTitle').textContent = c ? 'Upravit klienta' : 'Nový klient';
    $('#addClientBtn').textContent = c ? 'Uložit' : 'Přidat';
    openModal('modalClient');
  }
  // tlačítka „Přidat klienta“ otevírají prázdný formulář (modal otevře obecný handler)
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-open="modalClient"]')) openClientForm(null);
  }, true);

  // české IČO: 8 číslic, poslední je kontrolní (mod 11)
  function normalizeIco(raw) {
    const v = (raw || '').replace(/\s+/g, '');
    if (!v) return { ok: true, value: null };
    if (!/^\d{1,8}$/.test(v)) return { ok: false };
    const d = v.padStart(8, '0').split('').map(Number);
    let sum = 0; for (let i = 0; i < 7; i++) sum += d[i] * (8 - i);
    const r = sum % 11, check = r === 0 ? 1 : r === 1 ? 0 : 11 - r;
    return d[7] === check ? { ok: true, value: d.join('') } : { ok: false };
  }

  /* ---- ARES (registr ekonomických subjektů, veřejné API s CORS) ---- */
  const ARES_URL = 'https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty/';
  let aresSeq = 0;
  function aresAddress(d) {
    const r = d.adresaDorucovaci;
    const lines = r ? [r.radekAdresy1, r.radekAdresy2, r.radekAdresy3].filter(Boolean) : [];
    return lines.length ? lines.join('\n') : (d.sidlo?.textovaAdresa || '');
  }
  // overwrite=true (tlačítko) přepíše název/DIČ/adresu, jinak jen doplní prázdná pole
  async function aresLookup(overwrite) {
    const ico = normalizeIco(field('ico').value);
    if (!ico.ok || !ico.value) { aresMsg('Zadejte platné IČO (8 číslic).', 'err'); return; }
    const seq = ++aresSeq;
    const btn = $('#aresBtn');
    btn.disabled = true; btn.textContent = 'Načítám…';
    aresMsg('');
    try {
      const res = await fetch(ARES_URL + ico.value, { headers: { accept: 'application/json' } });
      if (seq !== aresSeq) return;
      if (res.status === 404) { aresMsg('Subjekt s tímto IČO v ARES není.', 'err'); return; }
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const d = await res.json();
      if (seq !== aresSeq) return;
      field('ico').value = ico.value;
      const put = (k, v) => { if (v && (overwrite || !field(k).value.trim())) field(k).value = v; };
      put('name', d.obchodniJmeno);
      put('dic', d.dic);
      put('address', aresAddress(d));
      aresMsg(`Načteno z ARES: ${d.obchodniJmeno || ico.value}`, 'ok');
    } catch (e) {
      if (seq === aresSeq) aresMsg('ARES se nepodařilo načíst. Údaje můžete vyplnit ručně.', 'err');
    } finally {
      if (seq === aresSeq) { btn.disabled = false; btn.textContent = 'Načíst z ARES'; }
    }
  }
  $('#aresBtn')?.addEventListener('click', () => aresLookup(true));
  field('ico')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); aresLookup(true); } });
  // po zadání platného IČO doplníme prázdná pole automaticky
  let lastAutoIco = '';
  field('ico')?.addEventListener('input', () => {
    const ico = normalizeIco(field('ico').value);
    if (ico.ok && ico.value && field('ico').value.replace(/\s+/g, '').length === 8 && ico.value !== lastAutoIco) {
      lastAutoIco = ico.value;
      aresLookup(false);
    } else if (!ico.ok && field('ico').value.replace(/\s+/g, '').length >= 8) {
      aresMsg('IČO nemá správnou kontrolní číslici.', 'err');
    } else aresMsg('');
  });

  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  async function saveClient() {
    if (typeof state === 'undefined' || !state.sb) return;
    const name = field('name').value.trim();
    if (!name) { showErr('Zadej název klienta'); field('name').focus(); return; }
    const ico = normalizeIco(field('ico').value);
    if (!ico.ok) { showErr('IČO není platné – má mít 8 číslic se správnou kontrolní číslicí.'); field('ico').focus(); return; }
    const email = field('contact_email').value.trim();
    if (email && !EMAIL_RE.test(email)) { showErr('E-mail kontaktní osoby nevypadá správně.'); field('contact_email').focus(); return; }
    const phone = field('contact_phone').value.trim();
    if (phone && !/^\+?[\d\s()\/-]{6,}$/.test(phone)) { showErr('Telefon může obsahovat jen číslice, mezery a +.'); field('contact_phone').focus(); return; }
    const extra = {
      ico: ico.value,
      dic: field('dic').value.replace(/\s+/g, '').toUpperCase() || null,
      address: field('address').value.trim() || null,
      contact_person: field('contact_person').value.trim() || null,
      contact_phone: phone || null,
      contact_email: email || null,
    };
    let payload;
    if (editingClient) payload = { name, ...extra };
    else { // nový klient: posíláme jen vyplněné údaje
      payload = { name };
      for (const [k, v] of Object.entries(extra)) if (v) payload[k] = v;
    }
    const btn = $('#addClientBtn'); btn.disabled = true;
    const q = editingClient
      ? state.sb.from('client').update(payload).eq('id', editingClient.id)
      : state.sb.from('client').insert(payload);
    const { error } = await q;
    btn.disabled = false;
    if (error) {
      const msg = String(error.message || '');
      if (error.code === 'PGRST204' || /column/i.test(msg))
        return showErr('V databázi zatím chybí sloupce pro údaje klienta. Spusťte v Supabase skript db/2026-12-client-details.sql.');
      return showErr(msg);
    }
    closeModal('modalClient');
    editingClient = null;
    await reloadAfterClientChange();
  }
  $('#addClientBtn')?.addEventListener('click', saveClient);

  async function reloadAfterClientChange() {
    state.clients = await loadClients();
    state.jobs = await loadJobs();
    buildShellControls();
    renderTable();
    renderClientsList();
  }

  clientSearch?.addEventListener('input', renderClientsList);
  $$('[data-open="modalClients"]').forEach(b => b.addEventListener('click', () => {
    if (clientSearch) clientSearch.value = '';
    renderClientsList();
  }));
  // po přidání klienta app.js přegeneruje filtr klientů → obnovíme seznam
  const fClient = $('#filterClient');
  if (fClient) new MutationObserver(renderClientsList).observe(fClient, { childList: true });
  ['#newClientName', '#newClientDic', '#newClientContact', '#newClientPhone', '#newClientEmail'].forEach(sel => $(sel)?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); saveClient(); }
  }));
  $('#newJobName')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); $('#addJobBtn')?.click(); }
  });

  /* =========================================================
     EXPORT pro app.js
     ========================================================= */
  window.UI = { placeMenu, closeSelect, closeAllMenus, openModal, closeModal, renderClientsList, openClientForm };
})();
