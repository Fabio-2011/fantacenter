// Tabella listone/statistiche dall'HTML di fantacalcio.it, con i ruoli (Classic e Mantra).
import * as cheerio from 'cheerio';
import { PLAYER_RE, parseNum } from './parse.mjs';

const clean = (s) => (s ?? '').replace(/\s+/g, ' ').trim();

// "t|a" -> "T;A", "pc" -> "Pc", "por" -> "Por"
const cap = (x) => x.charAt(0).toUpperCase() + x.slice(1).toLowerCase();
const mantra = (v) =>
  (v ?? '')
    .split('|')
    .map((x) => x.trim())
    .filter(Boolean)
    .map(cap)
    .join(';') || null;

export function parseHtmlPlayerTable(html, cols) {
  const $ = cheerio.load(html);
  const rows = [];
  $('tr').each((_, tr) => {
    const a = $(tr)
      .find('a')
      .filter((__, el) => PLAYER_RE.test($(el).attr('href') || ''))
      .first();
    if (!a.length) return;
    const p = PLAYER_RE.exec(a.attr('href'));
    const cells = $(tr)
      .find('td')
      .map((__, td) => clean($(td).text()))
      .get();
    const nome = clean(a.text()).replace(/\*/g, '').trim();
    // asterisco = giocatore non più nella lista (ceduto/uscito dalla Serie A): può stare nel nome, nella cella del nome o in una cella a parte
    const nameCell = clean($(tr).find('th.player-name').text());
    const asterisco = clean(a.text()).includes('*') || nameCell.includes('*') || cells.some((c) => c.includes('*'));
    const rest = cells.filter((c) => c !== '' && c !== nome && c !== '*');
    const vals = rest;

    // ruoli: attributi della riga, oppure le icone dentro la riga
    const classic =
      ($(tr).attr('data-filter-role-classic') || $(tr).find('.player-role-classic .role').attr('data-value') || '').trim().toUpperCase() || null;
    const mantraRaw = $(tr).attr('data-filter-role-mantra') || $(tr).find('.role-mantra').first().attr('data-value') || '';

    const obj = { id: Number(p[3]), nome, squadra_slug: p[1], asterisco, ruolo: classic, ruoloMantra: mantra(mantraRaw) };
    cols.forEach((c, i) => {
      const v = vals[i];
      obj[c] = c === 'squadra' || c === 'rig' ? (v ?? null) : parseNum(v);
    });
    rows.push(obj);
  });
  return { sheet: 'html', colonne: ['id', 'nome', 'ruolo', 'ruoloMantra', ...cols], righe: rows };
}
