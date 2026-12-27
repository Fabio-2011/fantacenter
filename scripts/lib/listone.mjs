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
    const nome = clean(a.text());
    const rest = cells.filter((c) => c !== '' && c !== nome);
    const asterisco = rest.includes('*');
    const vals = rest.filter((c) => c !== '*');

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
