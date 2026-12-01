// ========== MOUVEMENT ==========
// Couche purement visuelle : sans ce fichier la page fonctionne à l'identique,
// simplement immobile. Tout est désactivé si le système demande de réduire
// les animations. N'utilise que des transformations et de l'opacité.
//
// L'application l'appelle via window.Glass :
//   Glass.sync(animer)   place l'indicateur liquide sous l'onglet / la période choisis
//   Glass.enter(panneau) fait entrer les blocs d'un panneau qui vient d'apparaître
//   Glass.count(el, n, formater)  fait défiler un chiffre jusqu'à sa valeur
(function () {
  'use strict';

  const mq = (q) => !!(window.matchMedia && window.matchMedia(q).matches);
  const reduce = mq('(prefers-reduced-motion: reduce)');
  const fine = mq('(hover: hover) and (pointer: fine)');
  const SPRING = 'cubic-bezier(.34,1.56,.64,1)';
  const SOFT = 'cubic-bezier(.2,.8,.2,1)';
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));

  function anim(el, keyframes, options) {
    if (!el || !el.animate) return null;
    try { return el.animate(keyframes, Object.assign({ fill: 'backwards' }, options)); } catch { return null; }
  }

  // ---------- Fond : les taches dérivent lentement ----------
  function initBackground() {
    const bg = $('.bg');
    if (!bg) return;
    const grand = fine && window.innerWidth >= 861;
    if (!grand) bg.classList.add('lite');
    if (reduce) { bg.classList.remove('liquid'); return; }
    anim(bg, [{ opacity: 0.35, transform: 'scale(1.08)' }, { opacity: 1, transform: 'none' }], { duration: 1500, easing: SOFT });
    const trajets = [
      [[0, 0, 1], [-9, 7, 1.1], [-3, -5, 0.95], [6, 3, 1.12]],
      [[0, 0, 1], [-7, -8, 1.12], [5, -3, 0.94], [-2, 6, 1.06]],
      [[0, 0, 1], [7, -6, 1.08], [10, 4, 1.15], [-3, -2, 0.97]],
    ];
    $$('.blob', bg).forEach((blob, i) => {
      const p = trajets[i % trajets.length];
      const images = p.concat([p[0]]).map(([x, y, e]) => ({ transform: `translate3d(${x}%,${y}%,0) scale(${e})` }));
      try { blob.animate(images, { duration: 34000 + i * 8000, iterations: Infinity, easing: 'ease-in-out', delay: -i * 6000 }); } catch {}
    });
  }

  // ---------- Barre collante, onglets réduits au défilement (téléphone) ----------
  function initScroll() {
    const bar = $('.bar');
    let collee = false;
    let dernierY = window.scrollY;
    let cumul = 0;
    let reduite = false;
    const reduire = (v) => { if (v !== reduite) { reduite = v; document.body.classList.toggle('tabs-min', v); } };

    window.addEventListener('scroll', () => {
      const y = window.scrollY;
      if (bar && (y > 30) !== collee) { collee = y > 30; bar.classList.toggle('stuck', collee); }
      if (reduce) return;
      const dy = y - dernierY;
      dernierY = y;
      if (window.innerWidth > 860 || y < 90) { cumul = 0; reduire(false); return; }
      cumul = (dy > 0) === (cumul > 0) ? cumul + dy : dy;
      if (cumul > 36) reduire(true);
      else if (cumul < -16) reduire(false);
    }, { passive: true });
  }

  // ---------- Projecteur sous la souris (ordinateur) ----------
  function initSpotlight() {
    if (reduce || !fine) return;
    const CIBLES = '.card,.hero,.stat,.stat-card';
    let allumee = null;
    let dernier = null;
    let raf = 0;
    const appliquer = () => {
      raf = 0;
      const e = dernier;
      if (!e) return;
      const c = e.target && e.target.closest ? e.target.closest(CIBLES) : null;
      if (c !== allumee) {
        if (allumee) allumee.style.setProperty('--la', '0');
        allumee = c;
        if (c) c.style.setProperty('--la', '1');
      }
      if (c) {
        const r = c.getBoundingClientRect();
        c.style.setProperty('--px', (e.clientX - r.left).toFixed(0) + 'px');
        c.style.setProperty('--py', (e.clientY - r.top).toFixed(0) + 'px');
      }
    };
    document.addEventListener('pointermove', (e) => { dernier = e; if (!raf) raf = requestAnimationFrame(appliquer); }, { passive: true });
    document.documentElement.addEventListener('pointerleave', () => { if (allumee) allumee.style.setProperty('--la', '0'); allumee = null; });
  }

  // ---------- Onde au toucher ----------
  function initRipple() {
    if (reduce) return;
    document.addEventListener('pointerdown', (e) => {
      if (e.button > 0 || !e.target.closest) return;
      const t = e.target.closest('.btn,.tab,.seg button,.chipb');
      if (!t) return;
      const r = t.getBoundingClientRect();
      const d = Math.hypot(r.width, r.height) * 1.25 / 16;
      const s = document.createElement('span');
      s.className = 'rp';
      s.setAttribute('aria-hidden', 'true');
      s.style.left = (e.clientX - r.left) + 'px';
      s.style.top = (e.clientY - r.top) + 'px';
      if (getComputedStyle(t).position === 'static') t.style.position = 'relative';
      t.appendChild(s);
      const a = anim(s, [{ transform: 'scale(0)', opacity: 1 }, { transform: `scale(${d.toFixed(2)})`, opacity: 0 }], { duration: 600, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'none' });
      if (a) a.onfinish = () => s.remove(); else s.remove();
    }, { passive: true });
  }

  // ---------- Indicateur liquide sous l'onglet / la période choisis ----------
  const DERNIERE = new Map();
  const choisi = (boite) => boite.querySelector(':scope > [aria-selected="true"], :scope > [aria-checked="true"]');

  function placer(boite, animer) {
    const bouton = choisi(boite);
    if (!bouton || !bouton.offsetWidth) return;
    let ind = boite.querySelector(':scope > .ind');
    if (!ind) {
      ind = document.createElement('span');
      ind.className = 'ind';
      ind.setAttribute('aria-hidden', 'true');
      boite.insertBefore(ind, boite.firstChild);
    }
    boite.classList.add('has-ind');
    const freres = $$(':scope > button', boite);
    const vers = { x: bouton.offsetLeft, y: bouton.offsetTop, w: bouton.offsetWidth, h: bouton.offsetHeight, i: freres.indexOf(bouton) };
    const cle = boite.id || boite.className;
    const depuis = DERNIERE.get(cle);

    ind.style.width = vers.w + 'px';
    ind.style.height = vers.h + 'px';
    ind.style.transform = `translate(${vers.x}px,${vers.y}px)`;

    if (!reduce && animer && depuis && depuis.i !== vers.i) {
      // La goutte s'étire vers sa destination puis se resserre.
      const etendue = Math.max(depuis.x + depuis.w, vers.x + vers.w) - Math.min(depuis.x, vers.x);
      const milieu = Math.min(depuis.x, vers.x) + (vers.x > depuis.x ? etendue * 0.1 : 0);
      anim(ind, [
        { transform: `translate(${depuis.x}px,${depuis.y}px) scale(${(depuis.w / vers.w).toFixed(3)},1)`, transformOrigin: '0 50%' },
        { transform: `translate(${milieu.toFixed(1)}px,${vers.y}px) scale(${(etendue * 0.9 / vers.w).toFixed(3)},.82)`, transformOrigin: '0 50%', offset: 0.42 },
        { transform: `translate(${vers.x}px,${vers.y}px)`, transformOrigin: '0 50%' },
      ], { duration: 620, easing: 'cubic-bezier(.3,1.3,.45,1)', fill: 'none' });
      anim(bouton, [{ transform: 'scale(.9)' }, { transform: 'scale(1.07)', offset: 0.5 }, { transform: 'none' }], { duration: 520, easing: SOFT, fill: 'none' });
    }
    DERNIERE.set(cle, vers);
  }

  function sync(animer) { $$('.tabs,.seg').forEach((b) => placer(b, animer)); }

  // ---------- Entrée d'un panneau : ses blocs montent l'un après l'autre ----------
  function blocs(panneau) {
    const sortie = [];
    const parcourir = (el, profondeur) => {
      Array.from(el.children).forEach((c) => {
        if (c.hidden) return;
        const cl = c.classList;
        if (profondeur < 1 && (cl.contains('grid2') || cl.contains('stats') || cl.contains('eq'))) parcourir(c, profondeur + 1);
        else sortie.push(c);
      });
    };
    parcourir(panneau, 0);
    return sortie;
  }

  function enter(panneau) {
    if (reduce || !panneau || panneau.hidden) return;
    const vh = window.innerHeight;
    let n = 0;
    blocs(panneau).forEach((b) => {
      const r = b.getBoundingClientRect();
      if (r.bottom < -40 || r.top > vh * 1.05) return; // hors écran : pas d'animation inutile
      anim(b, [{ opacity: 0, transform: 'translateY(22px) scale(.97)' }, { opacity: 1, transform: 'none' }], { duration: 700, delay: Math.min(n, 7) * 55, easing: SPRING });
      n++;
    });
  }

  // ---------- Chiffre qui défile ----------
  const MEMOIRE = new Map();
  function count(el, cible, formater) {
    if (!el) return;
    const texte = (v) => (formater ? formater(v) : String(Math.round(v)));
    const cle = el.id || el;
    const depart = MEMOIRE.has(cle) ? MEMOIRE.get(cle) : 0;
    MEMOIRE.set(cle, cible);
    el.textContent = texte(cible);
    if (reduce || !isFinite(cible) || Math.abs(cible - depart) < 1) return;
    const duree = 1000;
    const t0 = performance.now();
    const fin = () => { el.textContent = texte(cible); };
    el.textContent = texte(depart);
    const pas = (maintenant) => {
      if (!el.isConnected) return;
      const t = Math.min(1, (maintenant - t0) / duree);
      if (t >= 1) { fin(); return; }
      el.textContent = texte(depart + (cible - depart) * (1 - Math.pow(1 - t, 4)));
      requestAnimationFrame(pas);
    };
    requestAnimationFrame(pas);
    setTimeout(fin, duree + 120); // filet de sécurité : la valeur finale s'affiche toujours
  }

  // ---------- Apparition de l'en-tête ----------
  function headerIn() {
    if (reduce) return;
    anim($('.brand-name'), [{ opacity: 0, transform: 'translateY(14px)', filter: 'blur(8px)' }, { opacity: 1, transform: 'none', filter: 'blur(0)' }], { duration: 950, delay: 60, easing: SOFT });
    anim($('.brand-sub'), [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 750, delay: 180, easing: SOFT });
    $$('.top-act > .btn').forEach((b, i) => anim(b, [{ opacity: 0, transform: 'translateY(10px) scale(.92)' }, { opacity: 1, transform: 'none' }], { duration: 750, delay: 240 + i * 70, easing: SPRING }));
    anim($('.tabs'), [{ opacity: 0, transform: 'translateY(18px) scale(.94)' }, { opacity: 1, transform: 'none' }], { duration: 900, delay: 280, easing: SPRING });
  }

  // ---------- Bandeau de source : petit rebond à chaque changement de message ----------
  function initStatus() {
    const dbx = $('#status');
    if (!dbx || reduce) return;
    let signature = '';
    new MutationObserver(() => {
      const sig = dbx.className + '|' + dbx.textContent.slice(0, 40);
      if (sig === signature) return;
      signature = sig;
      anim(dbx, [{ opacity: 0.6, transform: 'scale(.98)' }, { opacity: 1, transform: 'none' }], { duration: 420, easing: SPRING, fill: 'none' });
    }).observe(dbx, { attributes: true, attributeFilter: ['class'], childList: true, subtree: true, characterData: true });
  }

  window.Glass = { sync, enter, count };

  initBackground();
  initScroll();
  initSpotlight();
  initRipple();
  initStatus();
  headerIn();
  window.addEventListener('resize', () => sync(false));
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => sync(false));
  window.addEventListener('load', () => sync(false));
})();
