// ========== APPLICATION ==========
// Affichage du dashboard à partir des relevés du Google Sheet.
// Les calculs sont dans calculs.js, les données personnelles dans config.js.

const state = {
  model: null,              // dernier jeu de données affiché
  sourceLabel: '',          // d'où il vient ("cache du …", "fichier …")
  charts: {},               // graphiques Chart.js, par id de <canvas>
  chartRange: 0,            // nombre de mois affichés dans les graphiques (0 = tout)
  projectionTouched: false, // l'apport mensuel a été réglé à la main
  loadSeq: 0,               // numéro du dernier chargement lancé
};

// Dernier relevé Google Sheet, lu par quotidien.js comme point de référence
// pour estimer les dépenses. Reste null tant qu'aucune donnée n'est chargée.
let sheetReference = null;

const CHART_RANGE_KEY = 'patrimoine_chart_range';

// ---------- Outils d'affichage ----------
const $ = (id) => document.getElementById(id);

const nf0 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const nf2 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const vraiMoins = (s) => s.replace('-', '−');

// Math.round peut donner -0, que Intl afficherait "-0".
const fmt = (n) => vraiMoins(nf0.format(Math.round(n) || 0));
const fmt2 = (n) => vraiMoins(nf2.format(n));
const fmtSigned = (n) => (Math.round(n) >= 0 ? '+' : '') + fmt(n);
const fmtK = (n) => (Math.abs(n) >= 1000 ? dec(n / 1000) + ' k' : fmt(n));

// Nombre décimal à la française ("12,5"), sans "-0,0".
function dec(n, decimales = 1) {
  const s = n.toFixed(decimales);
  return vraiMoins(parseFloat(s) === 0 ? s.replace('-', '') : s).replace('.', ',');
}
const signedDec = (n, decimales = 1) => (parseFloat(n.toFixed(decimales)) >= 0 ? '+' : '') + dec(n, decimales);

const formatDate = (iso, options) => {
  const d = parseLocalDate(iso);
  return d ? d.toLocaleDateString('fr-FR', options) : iso;
};
const monthLabel = (iso) => formatDate(iso, { month: 'short', year: '2-digit' });
const moisAnnee = (iso) => formatDate(iso, { month: 'long', year: 'numeric' });
const dateLongue = (iso) => formatDate(iso, { day: 'numeric', month: 'long', year: 'numeric' });
const dateHeure = (date) => date.toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const signe = (n) => (n >= 0 ? 'pos' : 'neg');
const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;

function setStatus(text, cls = '') {
  $('statusMsg').textContent = text;
  $('status').className = 'dbx ' + cls;
}

// ---------- Modèle ----------
// Tout ce que les sections affichent, calculé une seule fois par chargement.
function buildModel(rows) {
  const breakdown = monthlyBreakdown(rows);
  const latest = rows[rows.length - 1];
  const capital = capInvested(latest);
  const pv = pvLatente(latest);
  const recul = (key) => rendementAnnualise(rows, r => r[key] || 0, r => r[key + '_Invest'] || 0);

  const postes = POSTES.map(p => {
    const valeur = latest[p.key] || 0;
    const investi = latest[p.key + '_Invest'] || 0;
    const suivi = investi > 0;
    return {
      ...p, valeur, investi, suivi,
      pv: suivi ? valeur - investi : null,
      pvPct: suivi ? (valeur - investi) / investi * 100 : null,
      tri: suivi ? recul(p.key) : null,
    };
  });

  return {
    rows, breakdown, latest, postes,
    first: rows[0],
    previous: rows.length > 1 ? rows[rows.length - 2] : null,
    stats: computeStats(rows, breakdown),
    total: totalAssets(latest),
    net: netOf(latest),
    investi: investedValue(latest),
    capital, pv,
    pvPct: capital > 0 ? pv / capital * 100 : 0,
    tri: rendementAnnualise(rows, investedValue, capInvested),
  };
}

// ---------- Rendu ----------
const SECTIONS = [
  ['En-tête', renderHeader],
  ['Patrimoine net', renderHero],
  ['Jalons', renderJalons],
  ['Budget du mois', renderBudgetRestant],
  ['Performance', renderPerformance],
  ['Détail par poste', renderPostes],
  ['Indicateurs', renderKpis],
  ['Analyse avancée', renderStatsAvancees],
  ['Variation mensuelle', renderDelta],
  ['Graphiques', renderCharts],
  ['Projections', setupProjections],
  ['Allocation', renderAllocation],
  ['Historique', renderHistoryTable],
  ['Pilotage quotidien', () => renderQuotidien()],
];

// Affiche le dashboard. Chaque section est isolée : si l'une échoue, les
// autres s'affichent quand même. Renvoie le nom des sections en échec.
function renderDashboard(rows) {
  const m = buildModel(rows);
  state.model = m;
  sheetReference = { liquidites: m.latest.Liquidites, date: m.latest.Date };

  const echecs = [];
  SECTIONS.forEach(([nom, render]) => {
    try {
      render(m);
    } catch (err) {
      console.error(`Section « ${nom} » :`, err);
      echecs.push(nom);
    }
  });

  document.body.dataset.ready = '1';
  refreshTabs();
  return echecs;
}

function renderHeader(m) {
  $('lastUpdate').textContent = moisAnnee(m.latest.Date);
  $('userAge').textContent = CURRENT_AGE;
  $('avgRev').textContent = fmt(m.stats.avgRev);
}

function renderHero(m) {
  if (window.Glass) Glass.count($('net-worth'), m.net, fmt);
  else $('net-worth').textContent = fmt(m.net);
  $('heroSub').textContent = `Relevé du ${dateLongue(m.latest.Date)}`;
  $('assets-total').textContent = fmt(m.total) + ' €';
  $('debt-total').textContent = '− ' + fmt(m.latest.Dette) + ' €';
  $('invested-total').textContent = fmt(m.investi) + ' €';
  $('liquid-total').textContent = fmt(m.latest.Liquidites) + ' €';
  $('caution-total').textContent = fmt(m.latest.Caution) + ' €';
  $('caution-total').closest('.item').hidden = !(m.latest.Caution > 0);

  const evolution = (ancien, libelle) => {
    const base = netOf(ancien);
    const delta = m.net - base;
    const pct = base !== 0 ? dec(delta / Math.abs(base) * 100) : '—';
    return `<div class="hero-delta ${delta >= 0 ? 'up' : 'down'}">${delta >= 0 ? '↑' : '↓'} ${fmtSigned(delta)} € · ${pct} % ${libelle}</div>`;
  };
  const ilYAUnAn = releveIlYA(m.rows, 12);
  $('heroDeltas').innerHTML =
    (m.previous ? evolution(m.previous, 'sur 1 mois') : '') +
    (ilYAUnAn ? evolution(ilYAUnAn, 'sur 12 mois') : '');
}

function renderJalons(m) {
  const { avgDelta } = m.stats;
  const cibleFinale = JALONS[JALONS.length - 1];
  const pctFinal = Math.max(0, Math.min(m.net / cibleFinale * 100, 100));

  // Nombre de mois pour atteindre une cible au rythme actuel, ou null si le
  // patrimoine ne progresse pas.
  const moisPour = (cible) => (avgDelta > 0 ? Math.ceil((cible - m.net) / avgDelta) : null);
  const dateEstimee = (mois) => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth() + mois, 1).toLocaleDateString('fr-FR', { month: 'short', year: 'numeric' });
  };

  let estimation;
  if (m.net >= cibleFinale) {
    estimation = '<span class="jalon-ok">✓ Objectif atteint !</span>';
  } else if (moisPour(cibleFinale)) {
    estimation = `<span>Estimé <strong>${dateEstimee(moisPour(cibleFinale))}</strong> (dans ${moisPour(cibleFinale)} mois)</span>`;
  } else {
    estimation = '<span>Pas d’estimation : le patrimoine ne progresse pas en ce moment</span>';
  }

  const prochain = JALONS.find(cible => m.net < cible);
  const cartes = JALONS.map(cible => {
    if (m.net >= cible) {
      const franchi = m.breakdown.find(b => b.net >= cible);
      return `
        <div class="jalon-card done">
          <div class="jalon-done-badge">✓ atteint</div>
          <div class="jalon-card-label">Jalon</div>
          <div class="jalon-card-value">${fmt(cible)} €</div>
          <div class="jalon-card-sub">Franchi en ${monthLabel(franchi.row.Date)}</div>
        </div>`;
    }
    const mois = moisPour(cible);
    return `
      <div class="jalon-card${cible === prochain ? ' next' : ''}">
        <div class="jalon-card-label">${cible === prochain ? 'Prochain jalon' : 'Jalon'}</div>
        <div class="jalon-card-value">${fmt(cible)} €</div>
        <div class="jalon-card-sub">${mois ? `~${mois} mois · ${dateEstimee(mois)}` : 'Hors de portée au rythme actuel'}</div>
      </div>`;
  }).join('');

  $('jalonsSection').innerHTML = `
    <div class="card-h"><h3>Jalons patrimoniaux</h3><span class="card-sub">Cible ${fmt(cibleFinale)} €</span></div>
    <div class="jalon-top">
      <div class="jalon-title">Progression vers ${fmt(cibleFinale)} €</div>
      <div class="jalon-pct">${dec(pctFinal)} <small>%</small></div>
    </div>
    <div class="jalon-bar-track"><span class="jalon-bar-fill" id="jalonFill" style="width:0"></span></div>
    <div class="jalon-meta">
      <span>${fmt(m.net)} € <strong>actuels</strong></span>
      <span>Reste <strong>${fmt(Math.max(cibleFinale - m.net, 0))} €</strong></span>
      ${estimation}
      <span>Rythme <strong>${fmtSigned(avgDelta)} €/mois</strong></span>
    </div>
    <div class="jalons-row" style="--jalons:${JALONS.length}">${cartes}</div>
  `;
  // La barre se remplit après l'affichage : la transition CSS la fait glisser.
  requestAnimationFrame(() => requestAnimationFrame(() => { $('jalonFill').style.width = pctFinal + '%'; }));
}

function renderBudgetRestant(m) {
  const el = $('budgetRestant');
  const revenu = m.latest.Revenu || 0;
  el.hidden = revenu === 0;
  if (revenu === 0) return;

  // Charges réelles de ce mois-ci : un mois avec deux prélèvements Fitness
  // Park pèse 25 € de plus qu'un autre.
  const maintenant = new Date();
  const disponible = revenu - (totalChargesDuMois(maintenant) - REMBOURSEMENT_TGV);
  const cls = disponible > 800 ? 'pos' : disponible > 300 ? 'warn' : 'neg';

  el.innerHTML = `
    <div>
      <div class="budget-label">Revenu du mois</div>
      <div class="budget-value">${fmt(revenu)} €</div>
    </div>
    <div>
      <div class="budget-label">Charges déjà passées</div>
      <div class="budget-value neg">−${fmt(chargesPayeesMontant(maintenant))} €</div>
    </div>
    <div>
      <div class="budget-label">Reste à imputer</div>
      <div class="budget-value warn">−${fmt(chargesRestantesMontant(maintenant))} €</div>
    </div>
    <div>
      <div class="budget-label">Disponible net (après remb. employeur)</div>
      <div class="budget-value ${cls}">${fmt(disponible)} €</div>
    </div>
  `;
}

function renderPerformance(m) {
  $('capInvested').textContent = fmt(m.capital);
  $('capCurrent').textContent = fmt(m.investi);
  $('pvAbs').textContent = fmtSigned(m.pv);
  $('pvPct').textContent = signedDec(m.pvPct);
  $('pvCell').classList.toggle('negative', m.pv < 0);
}

function renderPostes(m) {
  const echelle = Math.max(1, ...m.postes.map(p => Math.max(p.valeur, p.investi)));
  const largeur = (v) => (v / echelle) * 100;

  $('posteList').innerHTML = m.postes.map(p => {
    const nom = `
      <div class="poste-name">
        <span class="poste-dot" style="background:${p.color}"></span>
        <span>${esc(p.label)}</span>
      </div>`;
    const barreValeur = `<div class="poste-bar-value" style="width:${largeur(p.valeur)}%; background:${p.color}; opacity:0.85;"></div>`;

    if (!p.suivi) {
      return `
        <div class="poste-row">
          ${nom}
          <div class="poste-bar-cell">${barreValeur}</div>
          <div class="poste-amount-wrap"><div class="poste-amount">${fmt(p.valeur)} €</div></div>
          <div class="poste-amount dim">—</div>
          <div class="poste-pv poste-nonsuivi">non suivi</div>
          <div class="poste-perf">—</div>
        </div>`;
    }

    const cls = signe(p.pv);
    const annuel = p.tri != null ? `${signedDec(p.tri * 100)} %/an` : '';
    return `
      <div class="poste-row">
        ${nom}
        <div class="poste-bar-cell">
          <div class="poste-bar-invest" style="width:${largeur(p.investi)}%"></div>
          ${barreValeur}
        </div>
        <div class="poste-amount-wrap">
          <div class="poste-amount poste-valeur">${fmt(p.valeur)} €</div>
          <div class="poste-pv-inline ${cls}">${fmtSigned(p.pv)} € · ${signedDec(p.pvPct)} %</div>
          ${annuel ? `<div class="poste-pv-inline poste-an">${annuel}</div>` : ''}
        </div>
        <div class="poste-amount dim">${fmt(p.investi)} €</div>
        <div class="poste-pv ${cls}">${fmtSigned(p.pv)} €</div>
        <div class="poste-perf">
          <span class="poste-pct ${cls}">${signedDec(p.pvPct)} %</span>
          ${annuel ? `<span class="poste-an">${annuel}</span>` : ''}
        </div>
      </div>`;
  }).join('');

  $('posteNote').hidden = !m.postes.some(p => p.tri != null);
}

function renderKpis(m) {
  const s = m.stats;
  const petit = (unite) => `<small>${unite}</small>`;
  const teinte = (n) => `color:var(--${n >= 0 ? 'good' : 'bad'})`;

  // Ligne 1
  $('kpiPerf').innerHTML = signedDec(m.pvPct) + petit('%');
  $('kpiPerfSub').textContent = `${fmtSigned(m.pv)} € de plus-value` + (m.tri != null ? ` · ${signedDec(m.tri * 100)} %/an` : '');

  const suivis = m.postes.filter(p => p.suivi).sort((a, b) => b.pvPct - a.pvPct);
  if (suivis.length) {
    const meilleur = suivis[0];
    const pire = suivis[suivis.length - 1];
    $('kpiBest').textContent = `${meilleur.label} / ${pire.label}`;
    $('kpiBestSub').innerHTML =
      `<span style="${teinte(meilleur.pvPct)}">${signedDec(meilleur.pvPct)} %</span> / ` +
      `<span style="${teinte(pire.pvPct)}">${signedDec(pire.pvPct)} %</span>`;
  }

  $('kpiDelta').innerHTML = fmt(s.avgDelta) + petit(' €');
  $('kpiDeltaSub').textContent = 'Moyenne sur 12 derniers mois';

  $('kpiEffort').innerHTML = fmt(s.avgEffort) + petit(' €');
  $('kpiEffortSub').textContent = `Hors marché · dont ${fmt(s.avgVersements)} € investis`;

  // Ligne 2
  const tauxEpargne = s.avgRev > 0 ? s.avgEffort / s.avgRev * 100 : null;
  const epargneSub = $('kpiSaveRateSub');
  if (tauxEpargne == null) {
    $('kpiSaveRate').textContent = '—';
    epargneSub.className = 'stat-s';
    epargneSub.textContent = 'Revenu non renseigné';
  } else {
    $('kpiSaveRate').innerHTML = dec(tauxEpargne, 0) + petit('%');
    epargneSub.className = 'stat-s' + (tauxEpargne >= 30 ? ' pos' : tauxEpargne >= 15 ? '' : ' neg');
    epargneSub.textContent = tauxEpargne >= 30 ? 'Excellent · > 30 %' : tauxEpargne >= 15 ? 'Bien · 15-30 %' : 'À améliorer';
  }

  $('kpiMarket').innerHTML = fmtSigned(s.avgMarket) + petit(' €');
  $('kpiMarketSub').textContent = s.avgMarket < 0
    ? 'Marché négatif en moyenne'
    : `Le marché ajoute ${dec(s.avgEffort > 0 ? s.avgMarket / s.avgEffort * 100 : 0, 0)} % à votre épargne`;

  $('kpiRatio').innerHTML = dec(m.total > 0 ? m.investi / m.total * 100 : 0, 0) + petit('%');
  $('kpiRatioSub').textContent = `${fmt(m.investi)} € investis / ${fmt(m.total)} € actifs`;

  // Dépenses estimées = revenu − épargne réelle (plancher à 500 €).
  if (s.avgRev > 0) {
    const depenses = Math.max(s.avgRev - s.avgEffort, 500);
    $('kpiRunway').innerHTML = dec(m.latest.Liquidites / depenses) + petit(' mois');
    $('kpiRunwaySub').textContent = `Liquide dispo / ${fmt(depenses)} € est. (caution exclue)`;
  } else {
    $('kpiRunway').textContent = '—';
    $('kpiRunwaySub').textContent = 'Revenu non renseigné';
  }

  // Ligne 3
  const detteInitiale = m.first.Dette;
  $('kpiDebt').innerHTML = fmt(m.latest.Dette) + petit(' €');
  $('kpiDebtSub').textContent = detteInitiale > 0
    ? `Sur ${fmt(detteInitiale)} € initiaux · ${Math.round((detteInitiale - m.latest.Dette) / detteInitiale * 100)} % remboursés`
    : 'Aucune dette suivie';

  $('kpiMonths').innerHTML = s.totalMonths + petit(' mois');
  $('kpiMonthsSub').textContent = `Depuis ${monthLabel(m.first.Date)}`;

  if (s.bestMonth) {
    $('kpiBestMonth').innerHTML = fmtSigned(s.bestMonth.delta) + petit(' €');
    $('kpiBestMonthSub').textContent = `En ${monthLabel(s.bestMonth.date)}`;
  }

  $('kpiVol').innerHTML = '±' + fmt(s.volatility) + petit(' €');
  $('kpiVolSub').textContent = 'Écart-type des variations mensuelles';
}

function renderStatsAvancees(m) {
  const el = $('statsAvancees');
  if (m.rows.length < 3) { el.innerHTML = ''; return; }

  const ligne = (label, valeur, cls = '') => `
    <div class="stat-row">
      <div class="stat-row-label">${label}</div>
      <div class="stat-row-value ${cls}">${valeur}</div>
    </div>`;
  const carte = (titre, contenu) => `<div class="stat-card"><div class="stat-card-title">${titre}</div>${contenu}</div>`;

  const variations = m.breakdown.slice(1);

  // Carte 1 : plus longues séries de mois en hausse / en baisse.
  const series = { pos: { max: 0, debut: '' }, neg: { max: 0, debut: '' } };
  let longueur = 0;
  let debut = '';
  let sens = null;
  variations.forEach(b => {
    const s = b.dTotal >= 0 ? 'pos' : 'neg';
    if (s !== sens) { sens = s; longueur = 0; debut = monthLabel(b.row.Date); }
    longueur++;
    if (longueur > series[s].max) series[s] = { max: longueur, debut };
  });
  const positifs = variations.filter(b => b.dTotal > 0).length;

  const carteSeries = carte('📈 Séquences de performance',
    ligne('Meilleure série positive', `${series.pos.max} mois consécutifs`, 'pos') +
    ligne('Débutée en', series.pos.debut || '—') +
    ligne('Pire série négative', `${series.neg.max} mois consécutifs`, 'neg') +
    ligne('Débutée en', series.neg.debut || '—') +
    ligne(`Mois positifs sur ${variations.length}`, `${positifs} mois (${Math.round(positifs / variations.length * 100)} %)`, 'pos'));

  // Carte 2 : un mois "prime" est un mois dont le revenu dépasse de 20 % le
  // revenu médian.
  const revenus = m.rows.map(r => r.Revenu).filter(v => v > 0).sort((a, b) => a - b);
  let cartePrimes = '';
  let revenuNormal = 0;
  if (revenus.length) {
    const seuil = revenus[Math.floor(revenus.length / 2)] * 1.2;
    const normaux = m.breakdown.filter(b => b.row.Revenu > 0 && b.row.Revenu <= seuil);
    const primes = m.breakdown.filter(b => b.row.Revenu > seuil);
    const hausseMoyenne = (groupe) => moyenne(groupe.map(b => b.dTotal || 0));
    const moyNormal = hausseMoyenne(normaux);
    const moyPrime = hausseMoyenne(primes);
    revenuNormal = moyenne(normaux.map(b => b.row.Revenu));

    cartePrimes = carte('🎯 Mois normaux vs mois primes',
      ligne('Seuil "prime" estimé', `> ${fmt(seuil)} €/mois`) +
      ligne(`Mois normaux (${normaux.length})`, `${fmtSigned(moyNormal)} €/mois`, signe(moyNormal)) +
      ligne(`Mois primes (${primes.length})`, primes.length ? `${fmtSigned(moyPrime)} €/mois` : '—', primes.length ? signe(moyPrime) : '') +
      ligne('Écart mois prime vs normal', primes.length ? `${fmtSigned(moyPrime - moyNormal)} €` : '—', primes.length ? signe(moyPrime - moyNormal) : '') +
      ligne('Primes par an (observé)', `~${dec(primes.length / (m.rows.length / 12))} mois`));
  }

  // Carte 3 : tendance des liquidités sur les 6 derniers relevés.
  const liquidites = m.rows.slice(-6).map(r => r.Liquidites);
  const tendance = (liquidites[liquidites.length - 1] - liquidites[0]) / (liquidites.length - 1);
  const actuelles = m.latest.Liquidites;
  const moisAvantSeuil = tendance < 0 ? Math.floor((actuelles - SEUIL_LIQUIDITE_ALERTE) / -tendance) : Infinity;

  let alerte = 'ok';
  let message = `✓ Liquidités saines · tendance ${fmtSigned(tendance)} €/mois (6 derniers mois).`;
  if (actuelles < SEUIL_LIQUIDITE_DANGER) {
    alerte = 'danger';
    message = `⚠ Niveau critique — sous ${fmt(SEUIL_LIQUIDITE_DANGER)} €. Pensez à renflouer.`;
  } else if (actuelles < SEUIL_LIQUIDITE_ALERTE) {
    alerte = 'warn';
    message = `⚡ Niveau bas — sous ${fmt(SEUIL_LIQUIDITE_ALERTE)} €. Gardez un œil.`;
  } else if (tendance < -200 && moisAvantSeuil < 6) {
    alerte = 'warn';
    message = `📉 Tendance baissière — seuil d'alerte dans ~${moisAvantSeuil} mois à ce rythme.`;
  }

  const carteLiquidites = carte('💧 Tendance liquidités',
    ligne('Liquidités actuelles', `${fmt(actuelles)} €`, actuelles < SEUIL_LIQUIDITE_ALERTE ? 'warn' : '') +
    ligne('Tendance 6 derniers mois', `${fmtSigned(tendance)} €/mois`, tendance >= 0 ? 'pos' : 'warn') +
    ligne("Seuil d'alerte", `${fmt(SEUIL_LIQUIDITE_ALERTE)} €`) +
    ligne('Min historique', `${fmt(Math.min(...m.rows.map(r => r.Liquidites)))} €`, 'warn') +
    `<div class="liq-alert ${alerte}">${message}</div>`);

  // Carte 4 : poids des charges fixes avant / après remboursement du TGV Max.
  const tgv = CHARGES.find(c => /tgv/i.test(c.nom));
  let carteTgv = '';
  if (tgv && REMBOURSEMENT_TGV > 0) {
    const taux = (charges) => (revenuNormal > 0 ? `${dec(charges / revenuNormal * 100)} % du revenu` : '—');
    carteTgv = carte('🚄 Impact remboursement TGV Max',
      ligne('Coût brut TGV Max', `−${fmt(tgv.montant)} €/mois`, 'neg') +
      ligne('Remboursement employeur', `+${fmt(REMBOURSEMENT_TGV)} €/mois`, 'pos') +
      ligne('Coût net réel', `${fmt(tgv.montant - REMBOURSEMENT_TGV)} €/mois`) +
      ligne('Taux charges brut', taux(TOTAL_CHARGES), 'warn') +
      ligne('Taux charges net (après remb.)', taux(TOTAL_CHARGES - REMBOURSEMENT_TGV), 'pos') +
      ligne('Économie annuelle (remboursement)', `+${fmt(REMBOURSEMENT_TGV * 12)} €/an`, 'pos'));
  }

  el.innerHTML = carteSeries + cartePrimes + carteLiquidites + carteTgv;
}

// Variation du dernier mois : total = effort + marché.
function renderDelta(m) {
  const dernier = m.breakdown[m.breakdown.length - 1];
  if (dernier.dTotal == null) return;

  const afficher = (id, valeur) => {
    $(id).textContent = fmtSigned(valeur) + ' €';
    $(id).className = 'stat-v ' + signe(valeur);
  };
  afficher('deltaTotal', dernier.dTotal);
  afficher('deltaEpargne', dernier.dEffort);
  afficher('deltaMarche', dernier.dMarche);
  $('deltaTotalSub').textContent = `${monthLabel(m.previous.Date)} → ${monthLabel(m.latest.Date)}`;
  $('deltaEpargneSub').textContent = 'Apports + dette remboursée · hors marché';
  $('deltaMarcheSub').textContent = dernier.dMarche >= 0 ? 'Marchés favorables ce mois' : 'Marchés défavorables ce mois';
}

// ---------- Graphiques ----------
// Les couleurs viennent des variables CSS : les graphiques suivent le thème
// clair / sombre (voir themeChanged).
const cssVar = (nom) => getComputedStyle(document.documentElement).getPropertyValue(nom).trim();
const couleur = (c) => { const v = /^var\((--[\w-]+)\)$/.exec(c); return v ? cssVar(v[1]) : c; };
function alpha(c, a) {
  const hex = /^#([0-9a-f]{6})$/i.exec(couleur(c));
  if (!hex) return couleur(c);
  const n = parseInt(hex[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}
const POLICE = 'Figtree, system-ui, sans-serif';

// Crée (ou recrée) un graphique. Si Chart.js n'a pas pu être chargé, le
// reste du dashboard doit rester utilisable : on affiche un simple message.
function makeChart(id, config) {
  if (state.charts[id]) { state.charts[id].destroy(); delete state.charts[id]; }
  const canvas = $(id);
  const boite = canvas.parentElement;
  let message = boite.querySelector('.chart-missing');

  if (typeof Chart === 'undefined') {
    if (!message) {
      message = document.createElement('p');
      message.className = 'chart-missing';
      message.textContent = 'Graphique indisponible : la bibliothèque Chart.js n’a pas pu être chargée. Vérifiez votre connexion puis actualisez la page.';
      boite.appendChild(message);
    }
    canvas.hidden = true;
    return;
  }
  if (message) message.remove();
  canvas.hidden = false;
  state.charts[id] = new Chart(canvas, config);
}

function tooltipStyle() {
  return {
    backgroundColor: cssVar('--tip-bg'), titleColor: cssVar('--tip-ink'), bodyColor: cssVar('--tip-ink'),
    borderColor: cssVar('--line-2'), borderWidth: 1, cornerRadius: 14, padding: 12, boxPadding: 4,
    titleFont: { family: POLICE, size: 13, weight: '700' }, bodyFont: { family: POLICE, size: 12 },
  };
}

function chartBaseOpts(unit) {
  const ticks = { font: { family: POLICE, size: 11 }, color: cssVar('--muted') };
  const grille = { color: cssVar('--line'), drawTicks: false };
  return {
    responsive: true, maintainAspectRatio: false,
    interaction: { intersect: false, mode: 'index' },
    plugins: {
      legend: { position: 'top', align: 'end', labels: { font: { family: POLICE, size: 12, weight: '600' }, color: cssVar('--ink-2'), usePointStyle: true, boxWidth: 8, padding: 16 } },
      tooltip: { ...tooltipStyle(), callbacks: { label: (ctx) => ` ${ctx.dataset.label || 'Valeur'} : ${fmt(ctx.parsed.y)} ${unit}` } },
    },
    scales: {
      x: { grid: { ...grille, display: false }, border: { display: false }, ticks: { ...ticks, maxTicksLimit: 12, maxRotation: 0 } },
      y: { grid: grille, border: { display: false }, ticks: { ...ticks, padding: 8, callback: (v) => fmtK(v) + unit } },
    },
  };
}

// Périodes proposées pour les graphiques, selon la longueur de l'historique.
function chartRangeOptions(m) {
  return [12, 24].filter(n => m.rows.length > n).concat(0);
}

// La période se choisit dans la capsule de la barre du haut (onglet Analyse).
function renderChartTools(m) {
  const options = chartRangeOptions(m);
  if (!options.includes(state.chartRange)) state.chartRange = 0;
  state.periodeProposee = options.length >= 2;
  $('periodSeg').innerHTML = !state.periodeProposee ? '' : options.map(n =>
    `<button type="button" role="radio" class="chart-range" data-range="${n}" aria-checked="${n === state.chartRange}">${n ? `${n} mois` : 'Tout'}</button>`
  ).join('');
  updatePeriod();
}

function renderCharts(m) {
  renderChartTools(m);

  const b = state.chartRange ? m.breakdown.slice(-state.chartRange) : m.breakdown;
  const labels = b.map(x => monthLabel(x.row.Date));
  const efforts = b.map(x => x.dEffort || 0);
  const marches = b.map(x => x.dMarche || 0);
  const valeurs = b.map(x => investedValue(x.row));
  const plusValues = b.map(x => x.pv);
  const bon = cssVar('--good');
  const mauvais = cssVar('--bad');
  const acc = cssVar('--acc');
  const encre = cssVar('--ink');
  const doux = cssVar('--muted');
  const or = cssVar('--d7');
  // Chaque graphique reçoit ses propres options : Chart.js réécrit l'objet
  // qu'on lui passe (il y range les réglages propres au type de graphique),
  // et un objet partagé ferait hériter un histogramme des réglages d'une courbe.
  const base = chartBaseOpts('€');
  const optionsPlusValues = chartBaseOpts('€');
  optionsPlusValues.plugins.legend = { display: false };
  const selonSigne = (xs, positif, negatif) => xs.map(v => (v >= 0 ? positif : negatif));
  const courbe = (label, data, extra) => ({ label, data, tension: 0.35, pointRadius: 0, pointHoverRadius: 5, backgroundColor: 'transparent', ...extra });

  makeChart('deltaChart', {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Votre effort (épargne)', data: efforts, stack: 'stack', borderWidth: 0, borderRadius: 6, borderSkipped: false,
          backgroundColor: selonSigne(efforts, alpha(bon, 0.85), alpha(mauvais, 0.85)),
        },
        {
          label: 'Contribution marché', data: marches, stack: 'stack', borderWidth: 0, borderRadius: 6, borderSkipped: false,
          backgroundColor: selonSigne(marches, alpha(acc, 0.7), alpha(mauvais, 0.45)),
        },
      ],
    },
    options: {
      ...base,
      plugins: {
        ...base.plugins,
        tooltip: {
          ...base.plugins.tooltip,
          callbacks: {
            label: (ctx) => ` ${ctx.dataset.label} : ${fmtSigned(ctx.parsed.y)} €`,
            afterBody: (items) => ['─────────', ` Total : ${fmtSigned(efforts[items[0].dataIndex] + marches[items[0].dataIndex])} €`],
          },
        },
      },
      scales: {
        x: { ...base.scales.x, stacked: true },
        y: { ...base.scales.y, stacked: true, ticks: { ...base.scales.y.ticks, callback: (v) => fmtSigned(v) + '€' } },
      },
    },
  });

  makeChart('investVsValueChart', {
    type: 'line',
    data: {
      labels,
      datasets: [
        courbe('Valeur de marché', valeurs, { borderColor: acc, backgroundColor: alpha(acc, 0.14), borderWidth: 2.5, fill: true }),
        courbe('Capital investi', b.map(x => capInvested(x.row)), { borderColor: or, backgroundColor: alpha(or, 0.12), borderWidth: 2, borderDash: [6, 5], fill: '-1' }),
      ],
    },
    options: chartBaseOpts('€'),
  });

  makeChart('pvChart', {
    type: 'bar',
    data: {
      labels,
      datasets: [{
        data: plusValues, borderWidth: 0, borderRadius: 6, borderSkipped: false,
        backgroundColor: selonSigne(plusValues, alpha(bon, 0.8), alpha(mauvais, 0.8)),
      }],
    },
    options: optionsPlusValues,
  });

  makeChart('historyChart', {
    type: 'line',
    data: {
      labels,
      datasets: [
        courbe('Patrimoine net', b.map(x => x.net), { borderColor: encre, backgroundColor: alpha(acc, 0.12), borderWidth: 2.5, fill: true }),
        courbe('Investi (valeur)', valeurs, { borderColor: acc, borderWidth: 2, borderDash: [5, 4] }),
        courbe('Liquidités', b.map(x => x.row.Liquidites), { borderColor: doux, borderWidth: 1.5, borderDash: [2, 3] }),
      ],
    },
    options: chartBaseOpts('€'),
  });
}

// ---------- Projections ----------
function setupProjections(m) {
  const apport = $('projApport');
  const taux = $('projRate');
  const annees = $('projYears');

  // Par défaut, l'apport mensuel est la moyenne des versements observés sur
  // les placements ; un réglage manuel est conservé d'une actualisation à l'autre.
  if (!state.projectionTouched) {
    apport.value = Math.max(0, Math.round(m.stats.avgVersements / 50) * 50);
  }

  const update = () => {
    const tauxPct = parseFloat(taux.value);
    $('projApportVal').textContent = fmt(parseFloat(apport.value));
    $('projRateVal').textContent = dec(tauxPct);
    $('projYearsVal').textContent = annees.value;
    renderProjection(m, parseFloat(apport.value), tauxPct / 100, parseInt(annees.value, 10));
  };
  apport.oninput = () => { state.projectionTouched = true; update(); };
  taux.oninput = update;
  annees.oninput = update;
  update();
}

function renderProjection(m, apportMensuel, tauxAnnuel, annees) {
  const depart = m.net;
  const acc = cssVar('--acc');
  const scenarios = [
    { name: 'Pessimiste', rate: tauxAnnuel * 0.5, color: cssVar('--muted') },
    { name: 'Central', rate: tauxAnnuel, color: acc, central: true },
    { name: 'Optimiste', rate: tauxAnnuel * 1.5, color: cssVar('--good') },
  ];

  const trajectoire = (taux) => {
    const points = [depart];
    let capital = depart;
    for (let annee = 1; annee <= annees; annee++) {
      for (let mois = 0; mois < 12; mois++) capital = capital * (1 + taux / 12) + apportMensuel;
      points.push(capital);
    }
    return points;
  };
  const central = trajectoire(tauxAnnuel);
  const base = chartBaseOpts('€');

  makeChart('projChart', {
    type: 'line',
    data: {
      labels: central.map((_, annee) => `${CURRENT_AGE + annee} ans`),
      datasets: scenarios.map(sc => ({
        label: sc.name,
        data: sc.central ? central : trajectoire(sc.rate),
        borderColor: sc.color,
        backgroundColor: sc.central ? alpha(sc.color, 0.14) : 'transparent',
        borderWidth: sc.central ? 2.5 : 1.5,
        borderDash: sc.central ? [] : [4, 4],
        tension: 0.35, pointRadius: 0, pointHoverRadius: 5,
        fill: !!sc.central,
      })),
    },
    options: {
      ...base,
      plugins: {
        ...base.plugins,
        tooltip: { ...base.plugins.tooltip, callbacks: { label: (ctx) => ` ${ctx.dataset.label} : ${fmtK(ctx.parsed.y)}€` } },
      },
    },
  });

  // Jusqu'à 4 étapes : 5, 10, 20, 30 ans et l'horizon choisi.
  const etapes = [5, 10, 20, 30].filter(a => a < annees).concat(annees).slice(-4);
  $('projMilestones').innerHTML = etapes.map(a => {
    const valeur = central[a];
    const marche = valeur - depart - apportMensuel * 12 * a;
    return `
      <div class="milestone">
        <div class="milestone-age">${CURRENT_AGE + a} ans · dans ${a} ans</div>
        <div class="milestone-value">${fmtK(valeur)}€</div>
        <div class="milestone-sub">× ${depart > 0 ? dec(valeur / depart) : '—'} · dont ${fmtK(marche)}€ de marché</div>
      </div>`;
  }).join('');
}

// ---------- Allocation ----------
function renderAllocation(m) {
  const parts = [
    ...m.postes.map(p => ({ name: p.label, note: p.note, value: p.valeur, color: p.color })),
    { name: 'Liquidités', note: 'Courant + Livret', value: m.latest.Liquidites, color: 'var(--d5)' },
    { name: 'Caution appart.', note: 'Bloqué · récupérable', value: m.latest.Caution || 0, color: 'var(--d6)' },
  ].filter(a => a.value > 0).sort((a, b) => b.value - a.value);

  const part = (v) => dec(v / m.total * 100);

  $('allocList').innerHTML = parts.map(a => `
    <div class="alloc-row">
      <span class="alloc-dot" style="background:${a.color}"></span>
      <div class="alloc-name">${esc(a.name)}<small>${esc(a.note)}</small></div>
      <span class="alloc-amount">${fmt(a.value)} €</span>
      <span class="alloc-pct">${part(a.value)} %</span>
    </div>`).join('');

  makeChart('allocChart', {
    type: 'doughnut',
    data: {
      labels: parts.map(a => a.name),
      datasets: [{
        data: parts.map(a => a.value),
        backgroundColor: parts.map(a => couleur(a.color)),
        borderColor: cssVar('--ring'), borderWidth: 3, hoverOffset: 12,
      }],
    },
    options: {
      responsive: true, maintainAspectRatio: false, cutout: '68%',
      plugins: {
        legend: { display: false },
        tooltip: { ...tooltipStyle(), callbacks: { label: (ctx) => ` ${fmt(ctx.parsed)} € · ${part(ctx.parsed)} %` } },
      },
    },
  });
}

// ---------- Historique ----------
function renderHistoryTable(m) {
  const variation = (v) => (v == null ? '<td class="vide">—</td>' : `<td class="delta-${signe(v)}">${fmtSigned(v)}</td>`);

  $('historyTable').innerHTML = [...m.breakdown].reverse().map(({ row: r, net, pv, dTotal, dEffort, dMarche }) => `
    <tr>
      <td>${monthLabel(r.Date)}</td>
      <td>${fmt(r.PEA)}</td>
      <td>${fmt(r.AV)}</td>
      <td>${fmt(r.PEE)}</td>
      <td>${fmt(r.CTO)}</td>
      <td>${fmt(r.Crypto)}</td>
      <td>${fmt(r.Liquidites)}</td>
      <td class="discret">${fmt(r.Dette)}</td>
      <td class="highlight">${fmt(net)}</td>
      ${variation(dTotal)}
      ${variation(dEffort)}
      ${variation(dMarche)}
      <td class="delta-${signe(pv)}">${fmtSigned(pv)}</td>
      ${r.Revenu > 0 ? `<td class="doux">${fmt(r.Revenu)} €</td>` : '<td class="vide">—</td>'}
    </tr>`).join('');
}

// ---------- Exports ----------
function historyData(m) {
  return [...m.breakdown].reverse().map(b => ({
    mois: monthLabel(b.row.Date),
    date: b.row.Date,
    PEA: b.row.PEA, AV: b.row.AV, PEE: b.row.PEE, CTO: b.row.CTO,
    Crypto: b.row.Crypto, Liquide: b.row.Liquidites,
    Dette: b.row.Dette, Net: b.net,
    dTotal: b.dTotal, dEffort: b.dEffort, dMarche: b.dMarche, pv: b.pv,
    Revenu: b.row.Revenu || 0,
  }));
}

function exportHistoryCSV() {
  if (!state.model) return;
  const entetes = ['Date', 'Mois', 'PEA', 'AV', 'PEE', 'CTO', 'Crypto', 'Liquide', 'Dette', 'Net', 'Δ Total', 'Δ Effort', 'Δ Marché', 'PV latente', 'Revenu'];
  const lignes = historyData(state.model).map(r => [
    r.date, r.mois, r.PEA, r.AV, r.PEE, r.CTO, r.Crypto, r.Liquide, r.Dette, r.Net,
    r.dTotal ?? '', r.dEffort ?? '', r.dMarche ?? '', r.pv, r.Revenu,
  ].join(','));
  // Le BOM permet à Excel de reconnaître l'UTF-8.
  download('\uFEFF' + [entetes.join(','), ...lignes].join('\n'), 'historique-patrimoine.csv', 'text/csv');
}

function buildMarkdown(m) {
  const montant = (n) => Math.round(n).toLocaleString('fr-FR') + ' €';
  const variation = (n) => (n == null ? '—' : (n >= 0 ? '+' : '') + montant(n));
  const r = m.latest;

  let md = '# Patrimoine — Historique mensuel\n\n';
  md += `**Dernière mise à jour :** ${moisAnnee(r.Date)}\n\n`;
  md += '## Résumé au dernier mois\n\n';
  md += '| Indicateur | Valeur |\n|---|---|\n';
  md += `| Patrimoine net | ${montant(m.net)} |\n`;
  md += `| Capital investi | ${montant(m.capital)} |\n`;
  md += `| Plus-value latente | ${variation(m.pv)} (${m.pvPct.toFixed(1)} %) |\n`;
  md += `| PEA | ${montant(r.PEA)} |\n`;
  md += `| Assurance-vie | ${montant(r.AV)} |\n`;
  md += `| PEE | ${montant(r.PEE)} |\n`;
  md += `| CTO | ${montant(r.CTO)} |\n`;
  md += `| Crypto | ${montant(r.Crypto)} |\n`;
  md += `| Liquidités | ${montant(r.Liquidites)} |\n`;
  md += `| Dette restante | ${montant(r.Dette)} |\n\n`;

  md += '## Historique complet\n\n';
  md += '| Mois | PEA | AV | PEE | CTO | Crypto | Liquide | Dette | **Net** | Δ Total | Δ Effort | Δ Marché | PV latente | Revenu |\n';
  md += '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|\n';
  historyData(m).forEach(h => {
    md += `| ${h.mois} | ${montant(h.PEA)} | ${montant(h.AV)} | ${montant(h.PEE)} | ${montant(h.CTO)} | ${montant(h.Crypto)} | ${montant(h.Liquide)} | ${montant(h.Dette)} | **${montant(h.Net)}** | ${variation(h.dTotal)} | ${variation(h.dEffort)} | ${variation(h.dMarche)} | ${variation(h.pv)} | ${h.Revenu ? montant(h.Revenu) : '—'} |\n`;
  });
  return md;
}

function exportHistoryMarkdown() {
  if (!state.model) return;
  download(buildMarkdown(state.model), 'historique-patrimoine.md', 'text/markdown');
}

async function copyHistoryMarkdown(bouton) {
  if (!state.model) return;
  try {
    await navigator.clipboard.writeText(buildMarkdown(state.model));
  } catch {
    exportHistoryMarkdown(); // presse-papiers refusé : on télécharge à la place
    return;
  }
  const libelle = bouton.textContent;
  bouton.textContent = '✓ Copié !';
  bouton.classList.add('copied');
  setTimeout(() => {
    bouton.textContent = libelle;
    bouton.classList.remove('copied');
  }, 2500);
}

function download(content, filename, type) {
  const url = URL.createObjectURL(new Blob([content], { type: type + ';charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// ---------- Charges fixes (indépendant du Sheet) ----------
function renderCharges() {
  const maintenant = new Date();
  const jour = maintenant.getDate();
  const prelevements = prelevementsDuMois(maintenant);
  const payes = prelevements.filter(p => p.jour <= jour);
  const restants = prelevements.filter(p => p.jour > jour);
  const prochain = restants[0];

  $('chargesTotalMensuel').textContent = fmt2(sommeMontants(prelevements));
  $('chargesPayees').innerHTML = fmt2(sommeMontants(payes)) + '<small> €</small>';
  $('chargesPayeesSub').textContent = `${pluriel(payes.length, 'charge')} prélevée${payes.length > 1 ? 's' : ''} (jours 1–${jour})`;
  $('chargesRestantes').innerHTML = fmt2(sommeMontants(restants)) + '<small> €</small>';
  $('chargesRestantesSub').textContent = `${pluriel(restants.length, 'charge')} à venir ce mois`;

  let cumul = 0;
  const lignes = prelevements.map(p => {
    cumul += p.montant;
    const etat = p.jour < jour ? 'done' : p.jour === jour ? 'today' : p === prochain ? 'next' : '';
    const badge = {
      done: '<span class="tl-badge done-badge">✓ fait</span>',
      today: '<span class="tl-badge today-badge">aujourd\'hui</span>',
      next: '<span class="tl-badge next-badge">prochain</span>',
    }[etat] || '';
    const cycle = estPeriodique(p.charge) ? ` <span class="tl-cycle">toutes les ${p.charge.toutesLesSemaines} sem.</span>` : '';
    return `
      <div class="timeline-row ${etat}">
        <div class="tl-day${etat === 'today' ? ' today-day' : ''}"><span class="day-num">${p.jour}</span>du mois</div>
        <div class="tl-name">${esc(p.charge.nom)}${cycle}${badge}</div>
        <div class="tl-amount">${fmt2(p.montant)} €</div>
        <div class="tl-cumul">${fmt2(cumul)} €</div>
      </div>`;
  }).join('');

  $('chargesTimeline').innerHTML = `
    <div class="timeline-header">
      <div>Jour</div>
      <div>Charge</div>
      <div class="droite">Montant</div>
      <div class="droite">Cumulé</div>
    </div>
    ${lignes}`;

  if (prochain) {
    const attente = prochain.jour - jour;
    $('chargesNext').innerHTML = `
      <span class="next-icon">⏳</span>
      <span>Prochaine charge : <strong>${esc(prochain.charge.nom)}</strong> — <strong>${fmt2(prochain.montant)} €</strong> dans <strong>${pluriel(attente, 'jour')}</strong> (jour ${prochain.jour})</span>`;
  } else {
    $('chargesNext').innerHTML = '<span class="next-icon">✅</span><span>Toutes les charges du mois ont été prélevées.</span>';
  }
}

// ---------- Chargement des données ----------
function readCache() {
  try {
    const text = localStorage.getItem(STORAGE_KEY);
    const date = localStorage.getItem(STORAGE_KEY + '_date');
    return text ? { text, date: date ? new Date(date) : null } : null;
  } catch {
    return null;
  }
}

function writeCache(text) {
  try {
    localStorage.setItem(STORAGE_KEY, text);
    localStorage.setItem(STORAGE_KEY + '_date', new Date().toISOString());
  } catch {}
}

async function fetchText(url, delaiMs) {
  const controller = new AbortController();
  const minuteur = setTimeout(() => controller.abort(), delaiMs);
  try {
    const res = await fetch(url, { redirect: 'follow', cache: 'no-store', signal: controller.signal });
    return res.ok ? await res.text() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(minuteur);
  }
}

// Lit le Sheet en direct puis, en dernier recours, via des relais CORS.
// Renvoie { text, parsed, source } ou { error } si rien d'exploitable.
async function fetchSheet() {
  const adresse = encodeURIComponent(SHEET_URL);
  const sources = [
    SHEET_URL,
    `https://api.allorigins.win/raw?url=${adresse}`,
    `https://corsproxy.io/?${adresse}`,
    `https://proxy.cors.sh/${SHEET_URL}`,
    `https://thingproxy.freeboard.io/fetch/${SHEET_URL}`,
  ];
  let error = null;
  for (const [i, url] of sources.entries()) {
    const text = await fetchText(url, i === 0 ? 20000 : 8000);
    if (!text) continue;
    try {
      return { text, parsed: parseCSV(text), source: i === 0 ? 'direct' : new URL(url).hostname };
    } catch (err) {
      error = err; // réponse reçue mais illisible : on tente la source suivante
    }
  }
  return { error };
}

// Affiche des relevés déjà lus et renvoie les remarques à signaler
// (lignes du Sheet écartées, sections en échec).
function showData(parsed, sourceLabel) {
  const echecs = renderDashboard(parsed.rows);
  state.sourceLabel = sourceLabel;
  const remarques = [];
  if (parsed.ignored.length) {
    remarques.push(`${pluriel(parsed.ignored.length, 'ligne')} ignorée${parsed.ignored.length > 1 ? 's' : ''} (${parsed.ignored.join(', ')})`);
  }
  if (echecs.length) remarques.push(`section${echecs.length > 1 ? 's' : ''} en erreur : ${echecs.join(', ')}`);
  return remarques;
}

function showStatus(prefixe, parsed, remarques) {
  const texte = [prefixe, `${parsed.rows.length} mois`, ...remarques].join(' · ');
  setStatus((remarques.length ? '⚠ ' : '✓ ') + texte, remarques.length ? 'warn' : 'ok');
}

async function loadFromSheet() {
  const seq = ++state.loadSeq;

  // Le cache s'affiche tout de suite ; le Sheet le remplace dès qu'il répond.
  const cache = readCache();
  if (!state.model && cache) {
    try {
      showData(parseCSV(cache.text), cache.date ? `cache du ${dateHeure(cache.date)}` : 'cache local');
    } catch {}
  }
  setStatus(state.model ? 'Actualisation depuis le Google Sheet…' : 'Connexion au Google Sheet…');

  const res = await fetchSheet();
  if (seq !== state.loadSeq) return; // un autre chargement a été lancé entre-temps

  if (res.parsed) {
    try {
      const remarques = showData(res.parsed, `Google Sheet lu le ${dateHeure(new Date())}`);
      writeCache(res.text);
      showStatus(`Google Sheet · via ${res.source}`, res.parsed, remarques);
    } catch (err) {
      console.error(err);
      setStatus(`✗ Affichage impossible : ${err.message}`, 'err');
    }
    return;
  }

  const raison = res.error ? `Google Sheet illisible : ${res.error.message}` : 'Google Sheet inaccessible';
  if (state.model) {
    setStatus(`⚠ ${raison} · affichage : ${state.sourceLabel}`, 'warn');
    return;
  }
  setStatus(`✗ ${raison}`, 'err');
  $('helpBox').innerHTML = `
    <h3>Données indisponibles</h3>
    <p>${esc(raison)}.</p>
    <p>Vérifiez votre connexion puis cliquez sur <strong>« Actualiser »</strong>. Vous pouvez aussi exporter le Sheet
    (Fichier → Télécharger → CSV) et glisser le fichier sur cette page.</p>`;
}

async function handleFile(file) {
  state.loadSeq++; // un fichier choisi à la main prime sur un chargement du Sheet en cours
  try {
    const parsed = parseCSV(await file.text());
    const remarques = showData(parsed, `fichier ${file.name}`);
    showStatus(`${file.name} (local)`, parsed, remarques);
  } catch (err) {
    setStatus('✗ ' + err.message, 'err');
  }
}

function clearCache() {
  try {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(STORAGE_KEY + '_date');
  } catch {}
  state.loadSeq++;
  state.model = null;
  sheetReference = null;
  delete document.body.dataset.ready;
  refreshTabs();
  $('helpBox').innerHTML = `
    <h3>Cache local effacé</h3>
    <p>Cliquez sur <strong>« Actualiser »</strong> pour recharger depuis Google Sheets, ou glissez un fichier CSV.</p>`;
  setStatus('Cache local effacé.');
  renderQuotidien();
}

// ---------- Onglets ----------
const ONGLETS = ['quotidien', 'patrimoine', 'analyse', 'projections', 'charges', 'historique'];
const TAB_KEY = 'patrimoine_onglet';

// La capsule de période n'a de sens que sur l'onglet Analyse, données chargées.
function updatePeriod() {
  $('period').hidden = !(document.body.dataset.tab === 'analyse' && document.body.dataset.ready && state.periodeProposee);
}

// Les graphiques d'un panneau masqué n'ont pas de taille : on les redessine
// (avec leur animation d'entrée) quand le panneau devient visible.
function redessiner(panneau) {
  Object.values(state.charts).forEach((c) => {
    if (c.canvas.closest('.panel') !== panneau) return;
    c.resize();
    c.reset();
    c.update();
  });
}

function setTab(id, { focus = false } = {}) {
  if (!ONGLETS.includes(id)) id = 'quotidien';
  const change = document.body.dataset.tab !== id;
  document.body.dataset.tab = id;
  document.querySelectorAll('#tabs .tab').forEach((b) => {
    const actif = b.dataset.tab === id;
    b.setAttribute('aria-selected', String(actif));
    b.tabIndex = actif ? 0 : -1;
    if (actif && focus) b.focus();
  });
  ONGLETS.forEach((t) => { $('p-' + t).hidden = t !== id; });
  updatePeriod();
  try { localStorage.setItem(TAB_KEY, id); } catch {}
  try { history.replaceState(null, '', '#' + id); } catch {}

  const panneau = $('p-' + id);
  if (change) window.scrollTo({ top: 0, behavior: 'auto' });
  redessiner(panneau);
  if (window.Glass) {
    Glass.sync(change);
    if (change) Glass.enter(panneau);
  }
}

function refreshTabs() { setTab(document.body.dataset.tab); }

function initTabs() {
  const onglets = [...document.querySelectorAll('#tabs .tab')];
  onglets.forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
  $('tabs').addEventListener('keydown', (e) => {
    const i = onglets.findIndex((b) => b.getAttribute('aria-selected') === 'true');
    const pas = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (pas) { e.preventDefault(); setTab(ONGLETS[(i + pas + ONGLETS.length) % ONGLETS.length], { focus: true }); }
    else if (e.key === 'Home') { e.preventDefault(); setTab(ONGLETS[0], { focus: true }); }
    else if (e.key === 'End') { e.preventDefault(); setTab(ONGLETS[ONGLETS.length - 1], { focus: true }); }
  });
  window.addEventListener('hashchange', () => {
    const cible = location.hash.slice(1);
    if (ONGLETS.includes(cible) && cible !== document.body.dataset.tab) setTab(cible);
  });
  let initial = location.hash.slice(1);
  if (!ONGLETS.includes(initial)) { try { initial = localStorage.getItem(TAB_KEY); } catch { initial = null; } }
  setTab(ONGLETS.includes(initial) ? initial : 'quotidien');
}

// Quand le thème clair / sombre change, les graphiques reprennent les nouvelles couleurs.
function themeChanged() {
  if (!state.model) return;
  [renderCharts, setupProjections, renderAllocation].forEach((rendre) => {
    try { rendre(state.model); } catch (err) { console.error(err); }
  });
}

// ---------- Événements ----------
function initEvents() {
  $('refreshBtn').addEventListener('click', loadFromSheet);
  $('clearBtn').addEventListener('click', clearCache);
  $('loadBtn').addEventListener('click', () => $('fileInput').click());
  $('fileInput').addEventListener('change', (e) => {
    if (e.target.files[0]) handleFile(e.target.files[0]);
    e.target.value = ''; // permet de recharger le même fichier
  });

  $('exportCsvBtn').addEventListener('click', exportHistoryCSV);
  $('exportMdBtn').addEventListener('click', exportHistoryMarkdown);
  $('copyMdBtn').addEventListener('click', (e) => copyHistoryMarkdown(e.currentTarget));

  // Choix de la période des graphiques (un jeu de boutons par graphique).
  document.addEventListener('click', (e) => {
    const bouton = e.target.closest('.chart-range');
    if (!bouton || !state.model) return;
    state.chartRange = parseInt(bouton.dataset.range, 10);
    try { localStorage.setItem(CHART_RANGE_KEY, state.chartRange); } catch {}
    renderCharts(state.model);
    if (window.Glass) Glass.sync(true); // la goutte glisse vers la période choisie
  });

  // Glisser-déposer d'un CSV n'importe où sur la page.
  const barre = $('status');
  let profondeur = 0;
  document.addEventListener('dragenter', (e) => { e.preventDefault(); profondeur++; barre.classList.add('drag-over'); });
  document.addEventListener('dragover', (e) => e.preventDefault());
  document.addEventListener('dragleave', () => { if (--profondeur <= 0) { profondeur = 0; barre.classList.remove('drag-over'); } });
  document.addEventListener('drop', (e) => {
    e.preventDefault();
    profondeur = 0;
    barre.classList.remove('drag-over');
    const file = e.dataTransfer.files[0];
    if (!file) return;
    if (/\.csv$/i.test(file.name)) handleFile(file);
    else setStatus('✗ Glissez un fichier .csv', 'err');
  });
}

// ---------- Démarrage ----------
try { state.chartRange = parseInt(localStorage.getItem(CHART_RANGE_KEY), 10) || 0; } catch {}
initEvents();
initTabs();
renderCharges();
initQuotidien();
if (window.matchMedia) {
  const sombre = window.matchMedia('(prefers-color-scheme: dark)');
  if (sombre.addEventListener) sombre.addEventListener('change', themeChanged);
}
loadFromSheet();
