(function () {
'use strict';
const __m = {};
__m["\\packages\\parser-epp\\src\\parser.js"] = (function () {

// Parser plików EDI++ (.epp) z programów InsERT i zgodnych. Czysty moduł: bez DOM i bez sieci.
// Struktura według publicznego opisu „Komunikacja – format danych EDI++” (wersje 1.05–1.12).

// Strona kodowa 852 (Latin 2) nie należy do standardu WHATWG, więc dekodujemy ją tabelą.
const CP852 = 'ÇüéâäůćçłëŐőîŹÄĆÉĹĺôöĽľŚśÖÜŤťŁ×čáíóúĄąŽžĘę¬źČş«»\u2591\u2592\u2593\u2502\u2524ÁÂĚŞ\u2563\u2551\u2557\u255dŻż\u2510\u2514\u2534\u252c\u251c\u2500\u253cĂă\u255a\u2554\u2569\u2566\u2560\u2550\u256c¤đĐĎËďŇÍÎě\u2518\u250c\u2588\u2584ŢŮ\u2580ÓßÔŃńňŠšŔÚŕŰýÝţ´\u00ad˝˛ˇ˘§÷¸°¨˙űŘř\u25a0\u00a0';

const TYPY_DOKUMENTOW = {
  FZ: 'Faktura zakupu', FR: 'Faktura zakupu RR', FS: 'Faktura sprzedaży', RZ: 'Rachunek zakupu', RS: 'Rachunek sprzedaży',
  KFZ: 'Korekta faktury zakupu', KFS: 'Korekta faktury sprzedaży', KRZ: 'Korekta rachunku zakupu', KRS: 'Korekta rachunku sprzedaży',
  MMW: 'Przesunięcie międzymagazynowe', PZ: 'Przyjęcie zewnętrzne', WZ: 'Wydanie zewnętrzne', VPZ: 'PZ z VAT', VWZ: 'WZ z VAT',
  PW: 'Przychód wewnętrzny', RW: 'Rozchód wewnętrzny', ZW: 'Zwrot ze sprzedaży detalicznej', ZD: 'Zamówienie do dostawcy',
  ZK: 'Zamówienie od klienta', PA: 'Paragon', FWN: 'Faktura wewnętrzna VAT należnego', FWO: 'Faktura wewnętrzna VAT naliczonego',
  KWN: 'Korekta faktury wewnętrznej VAT należnego', KWO: 'Korekta faktury wewnętrznej VAT naliczonego', FM: 'Faktura VAT marża',
  KFM: 'Korekta faktury VAT marża',
};
const TYPY_KASOWE = { KP: 'Kasa przyjmie', KW: 'Kasa wyda', BP: 'Bank przyjmie', BW: 'Bank wyda' };
const STATUSY = ['odłożony', 'wykonany', 'anulowany', 'zaksięgowany'];
const CELE = ['biuro rachunkowe', 'akwizytor', 'centrala', 'inny cel'];
const TYPY_TOWARU = { 1: 'towar', 2: 'usługa', 4: 'opakowanie', 8: 'komplet', 16: 'opłata dodatkowa' };

/** Zamienia bajty na tekst: UTF-8 (z BOM albo poprawny UTF-8), w przeciwnym razie strona kodowa z [INFO]. */
function dekoduj(wejscie) {
  if (typeof wejscie === 'string') return { tekst: wejscie.replace(/^\uFEFF/, ''), kodowanie: '' };
  const b = wejscie instanceof Uint8Array ? wejscie : new Uint8Array(wejscie);
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return { tekst: new TextDecoder('utf-8').decode(b.subarray(3)), kodowanie: 'UTF-8' };
  if (b.some((x) => x >= 0x80)) {
    try {
      return { tekst: new TextDecoder('utf-8', { fatal: true }).decode(b), kodowanie: 'UTF-8' };
    } catch { /* nie UTF-8 */ }
  }
  // Pole 3 sekcji [INFO] to strona kodowa; same cyfry ASCII, więc da się je odczytać przed dekodowaniem.
  let poczatek = '';
  for (let i = 0; i < Math.min(b.length, 400); i++) poczatek += String.fromCharCode(b[i]);
  const m = poczatek.match(/\[INFO\]\s*[\r\n]+\s*"?[^",\r\n]*"?\s*,\s*[^,\r\n]*,\s*"?(\d+)/i);
  if (m && m[1] === '852') {
    let t = '';
    for (const x of b) t += x < 0x80 ? String.fromCharCode(x) : CP852[x - 0x80];
    return { tekst: t, kodowanie: 'CP852 (Latin 2)' };
  }
  return { tekst: new TextDecoder('windows-1250').decode(b), kodowanie: 'Windows-1250' };
}

/** Dzieli treść sekcji na rekordy CSV: przecinki, teksty w cudzysłowach, "" jako cudzysłów. */
function rekordy(tekst) {
  const out = [];
  let pola = []; let pole = ''; let wCudz = false; let bylCudz = false; let cokolwiek = false;
  const zamknijPole = () => { pola.push(bylCudz ? { t: pole } : pole.trim()); pole = ''; bylCudz = false; };
  const zamknijRekord = () => { if (cokolwiek) { zamknijPole(); out.push(pola); } pola = []; pole = ''; bylCudz = false; cokolwiek = false; };
  for (let i = 0; i < tekst.length; i++) {
    const c = tekst[i];
    if (wCudz) {
      if (c === '"') {
        if (tekst[i + 1] === '"') { pole += '"'; i++; } else wCudz = false;
      } else pole += c;
      continue;
    }
    if (c === '"') { wCudz = true; bylCudz = true; cokolwiek = true; pole = ''; } else if (c === ',') { zamknijPole(); cokolwiek = true; } else if (c === '\r' || c === '\n') { zamknijRekord(); } else { pole += c; if (c.trim()) cokolwiek = true; }
  }
  zamknijRekord();
  // Pola tekstowe oznaczamy, żeby odróżnić "1" od 1 tylko tam, gdzie to potrzebne; na zewnątrz oddajemy napisy.
  return out.map((r) => r.map((p) => (typeof p === 'object' ? p.t : p)));
}

/** Dzieli plik na sekcje [INFO], [NAGLOWEK], [ZAWARTOSC] w kolejności wystąpienia. */
function sekcje(tekst) {
  const out = [];
  const re = /^[ \t]*\[(INFO|NAGLOWEK|ZAWARTOSC)\][ \t]*$/gim;
  let m; let poprzednia = null;
  while ((m = re.exec(tekst))) {
    if (poprzednia) poprzednia.tresc = tekst.slice(poprzednia.od, m.index);
    poprzednia = { etykieta: m[1].toUpperCase(), od: re.lastIndex, tresc: '' };
    out.push(poprzednia);
  }
  if (poprzednia) poprzednia.tresc = tekst.slice(poprzednia.od);
  return out.map(({ etykieta, tresc }) => ({ etykieta, rekordy: rekordy(tresc) }));
}

const liczba = (s) => {
  if (s == null || s === '') return null;
  const v = Number(String(s).replace(',', '.'));
  return Number.isFinite(v) ? v : null;
};
/** 20261104153012 → 2026-11-04 (czas pomijamy, gdy jest 00:00:00 albo gdy czas=false). */
function data(s, czas = false) {
  const m = String(s || '').match(/^(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?(\d{2})?$/);
  if (!m) return s || '';
  const d = `${m[1]}-${m[2]}-${m[3]}`;
  if (czas && m[4] && `${m[4]}${m[5]}${m[6]}` !== '000000') return `${d} ${m[4]}:${m[5]}`;
  return d;
}
const tekst = (s) => (s == null ? '' : String(s).trim());
const adres = (...czesci) => czesci.map(tekst).filter(Boolean).join(', ');

function info(r) {
  const p = (i) => tekst(r[i]);
  const cel = liczba(r[1]);
  return {
    wersja: p(0), cel, celNazwa: CELE[cel] ?? '', stronaKodowa: p(2), program: p(3),
    nadawca: { kod: p(4), nazwaSkrocona: p(5), nazwa: p(6), miasto: p(7), kodPocztowy: p(8), ulica: p(9), nip: p(10) },
    magazyn: { kod: p(11), nazwa: p(12), opis: p(13) },
    okres: r[15] === '1' || r[15] === 1 ? { od: data(r[16]), do: data(r[17]) } : null,
    wykonal: p(18), data: data(r[19], true), panstwo: p(20),
  };
}

function dokumentObrotowy(r) {
  const p = (i) => tekst(r[i]);
  const typ = p(0).toUpperCase();
  const status = liczba(r[1]);
  return {
    rodzaj: 'obrotowy', typ, typNazwa: TYPY_DOKUMENTOW[typ] || typ, status, statusNazwa: STATUSY[status] ?? '',
    numer: p(6) || [typ, p(3)].filter(Boolean).join(' '), numerDostawcy: p(4),
    korygowany: p(7) ? { numer: p(7), data: data(r[8]) } : null, zamowienie: p(9),
    kontrahent: { kod: p(11), nazwaSkrocona: p(12), nazwa: p(13) || p(12), adres: adres(r[16], [p(15), p(14)].filter(Boolean).join(' ')), nip: p(17) },
    kategoria: [p(18), p(19)].filter(Boolean).join(' – '), miejsce: p(20),
    dataWystawienia: data(r[21]), dataSprzedazy: data(r[22]), dataOtrzymania: data(r[23]),
    liczbaPozycji: liczba(r[24]), wgCenNetto: r[25] === '1', cena: p(26),
    netto: liczba(r[27]), vat: liczba(r[28]), brutto: liczba(r[29]),
    formaPlatnosci: p(33), terminPlatnosci: data(r[34]), zaplacono: liczba(r[35]), doZaplaty: liczba(r[36]),
    wystawil: p(41), odebral: p(42), waluta: p(46) || 'PLN', kurs: liczba(r[47]), uwagi: [p(48), p(49)].filter(Boolean).join(' '),
    pozycje: [], stawkiVat: [], pola: r,
  };
}

function dokumentKasowy(r) {
  const p = (i) => tekst(r[i]);
  const typ = p(0).toUpperCase();
  const status = liczba(r[1]);
  const typOdb = liczba(r[5]);
  const pracownik = [p(14), p(13)].filter(Boolean).join(' ');
  return {
    rodzaj: 'kasowy', typ, typNazwa: TYPY_KASOWE[typ] || typ, status, statusNazwa: STATUSY[status] ?? '',
    numer: p(3) || [typ, p(2)].filter(Boolean).join(' '),
    kontrahent: { kod: p(6), nazwaSkrocona: p(7), nazwa: typOdb === 2 ? pracownik : p(8) || p(7) || p(6), adres: adres(r[11], [p(10), p(9)].filter(Boolean).join(' ')), nip: p(12) },
    kategoria: [p(34), p(35)].filter(Boolean).join(' – '), tytulem: p(36), opis: p(40),
    dataWystawienia: data(r[4]), netto: null, vat: null, brutto: liczba(r[42]), waluta: 'PLN',
    wystawil: p(47), odebral: p(48), pozycje: [], stawkiVat: [], pola: r,
  };
}

function dokumentInny(r) {
  const typ = tekst(r[0]).toUpperCase();
  const numer = r.map(tekst).find((x) => /^[A-Za-z]{1,5} \S+/.test(x)) || typ;
  return { rodzaj: 'inny', typ, typNazwa: typ, numer, kontrahent: { nazwa: '', nip: '', adres: '' }, dataWystawienia: '', netto: null, vat: null, brutto: null, waluta: '', pozycje: [], stawkiVat: [], pola: r };
}

const nazwaKartoteki = (r) => (r.length === 1 && /^[A-Z_]{4,}$/.test(tekst(r[0])) ? tekst(r[0]) : null);

function pozycja(r, kartotekaTowarow) {
  const p = (i) => tekst(r[i]);
  const kod = p(2);
  const towar = kartotekaTowarow.get(kod);
  const poz = {
    lp: liczba(r[0]), typ: TYPY_TOWARU[liczba(r[1])] || '', kod,
    nazwa: p(21) || towar?.nazwa || '', opis: p(20), jednostka: p(9), ilosc: liczba(r[10]),
    cenaNetto: liczba(r[13]), cenaBrutto: liczba(r[14]), stawka: liczba(r[15]),
    rabat: liczba(r[8]), netto: liczba(r[16]), vat: liczba(r[17]), brutto: liczba(r[18]),
    przedKorekta: null,
  };
  // Korekty mają dodatkowe pola z wartościami pozycji sprzed korekty (tabela 8 opisu formatu).
  if (r.length >= 31) poz.przedKorekta = { ilosc: liczba(r[25]), jednostka: p(26), netto: liczba(r[28]), vat: liczba(r[29]), brutto: liczba(r[30]) };
  return poz;
}
function stawkaVat(r) {
  return { symbol: tekst(r[0]), stawka: liczba(r[1]), netto: liczba(r[2]), vat: liczba(r[3]), brutto: liczba(r[4]) };
}

/** Rozpoznaje, czy zawartość dokumentu to pozycje (Subiekt–Subiekt), czy tabela VAT (do biura rachunkowego). */
function rodzajZawartosci(wiersze, cel) {
  if (!wiersze.length) return 'brak';
  const r = wiersze[0];
  const wygladaNaPozycje = r.length >= 19 && /^\d+$/.test(tekst(r[0])) && /^\d+$/.test(tekst(r[1]));
  const wygladaNaVat = r.length <= 18 && r.length >= 5 && liczba(r[2]) != null;
  if (wygladaNaPozycje && !wygladaNaVat) return 'pozycje';
  if (wygladaNaVat && !wygladaNaPozycje) return 'vat';
  return cel === 0 ? 'vat' : 'pozycje';
}

const KOLUMNY_KARTOTEK = {
  TOWARY: (r) => ({ typ: TYPY_TOWARU[liczba(r[0])] || tekst(r[0]), kod: tekst(r[1]), kodProducenta: tekst(r[2]), ean: tekst(r[3]), nazwa: tekst(r[4]), opis: tekst(r[5]), pkwiu: tekst(r[8]), jednostka: tekst(r[9]), stawka: liczba(r[11]), cenaZakupu: liczba(r[14]) }),
  CENNIK: (r) => ({ kod: tekst(r[0]), nazwaCeny: tekst(r[1]), netto: liczba(r[2]), brutto: liczba(r[3]), narzut: liczba(r[4]), marza: liczba(r[5]), zysk: liczba(r[6]) }),
  KONTRAHENCI: (r) => ({ kod: tekst(r[1]), nazwaSkrocona: tekst(r[2]), nazwa: tekst(r[3]) || tekst(r[2]), adres: adres(r[6], [tekst(r[5]), tekst(r[4])].filter(Boolean).join(' ')), nip: tekst(r[7]), regon: tekst(r[8]), telefon: tekst(r[9]), email: tekst(r[12]), konto: tekst(r[26]) }),
};

/** @param {Uint8Array|ArrayBuffer|string} wejscie */
function parsujEpp(wejscie) {
  const { tekst: t, kodowanie } = dekoduj(wejscie);
  const sek = sekcje(t);
  if (!sek.length) throw new Error('To nie wygląda na plik EDI++: brak sekcji [INFO], [NAGLOWEK] i [ZAWARTOSC].');
  const wynik = { info: null, kodowanie, dokumenty: [], kartoteki: [], towary: [], cennik: [], kontrahenci: [], ostrzezenia: [] };
  if (sek[0].etykieta !== 'INFO') wynik.ostrzezenia.push('Plik nie zaczyna się od sekcji [INFO]. Odczytano resztę sekcji.');
  const iInfo = sek.find((s) => s.etykieta === 'INFO');
  if (iInfo && iInfo.rekordy[0]) wynik.info = info(iInfo.rekordy[0]);
  else if (iInfo) wynik.ostrzezenia.push('Sekcja [INFO] jest pusta: brak danych o nadawcy i programie.');
  const cel = wynik.info?.cel ?? null;

  // Najpierw kartoteki (towary bywają za dokumentami, a potrzebujemy ich nazw w pozycjach).
  const pary = [];
  for (let i = 0; i < sek.length; i++) {
    const s = sek[i];
    if (s.etykieta !== 'NAGLOWEK') continue;
    const nast = sek[i + 1];
    const zawartosc = nast && nast.etykieta === 'ZAWARTOSC' ? nast.rekordy : null;
    if (!s.rekordy.length) { wynik.ostrzezenia.push('Pusta sekcja [NAGLOWEK] została pominięta.'); continue; }
    pary.push({ naglowek: s.rekordy[0], zawartosc });
  }
  for (const { naglowek, zawartosc } of pary) {
    const nazwa = nazwaKartoteki(naglowek);
    if (!nazwa) continue;
    const wiersze = zawartosc || [];
    wynik.kartoteki.push({ nazwa, wiersze });
    const mapuj = KOLUMNY_KARTOTEK[nazwa];
    if (mapuj) {
      const klucz = nazwa === 'TOWARY' ? 'towary' : nazwa === 'CENNIK' ? 'cennik' : 'kontrahenci';
      wynik[klucz].push(...wiersze.map(mapuj));
    }
  }
  const towaryWgKodu = new Map(wynik.towary.map((x) => [x.kod, x]));
  const TRYBY_KSEF = ['normalny', 'awaryjny', 'offline', 'online'];
  const ksef = new Map();
  for (const k of wynik.kartoteki.filter((x) => x.nazwa === 'DOKUMENTYKSEF')) {
    for (const r of k.wiersze) ksef.set(tekst(r[0]), { numer: tekst(r[1]), tryb: TRYBY_KSEF[liczba(r[2])] ?? '' });
  }

  for (const { naglowek, zawartosc } of pary) {
    if (nazwaKartoteki(naglowek)) continue;
    const typ = tekst(naglowek[0]).toUpperCase();
    let d;
    if (TYPY_DOKUMENTOW[typ]) d = dokumentObrotowy(naglowek);
    else if (TYPY_KASOWE[typ]) d = dokumentKasowy(naglowek);
    else { d = dokumentInny(naglowek); wynik.ostrzezenia.push(`Dokument typu „${typ}” jest pokazany w uproszczeniu (bez rozpisania pól).`); }
    const wiersze = zawartosc || [];
    if (d.rodzaj === 'obrotowy') {
      const rodzaj = rodzajZawartosci(wiersze, cel);
      if (rodzaj === 'pozycje') d.pozycje = wiersze.map((r) => pozycja(r, towaryWgKodu));
      else if (rodzaj === 'vat') d.stawkiVat = wiersze.map(stawkaVat);
    } else if (wiersze.length) d.surowaZawartosc = wiersze;
    d.ksef = ksef.get(d.numer) || null;
    wynik.dokumenty.push(d);
  }
  if (!wynik.dokumenty.length && !wynik.kartoteki.length) wynik.ostrzezenia.push('Plik nie zawiera dokumentów ani kartotek.');
  return wynik;
}

/** Krótkie podsumowanie do nagłówka wyniku. */
function podsumowanie(e) {
  const wgTypu = new Map();
  for (const d of e.dokumenty) {
    const x = wgTypu.get(d.typ) || { typ: d.typ, nazwa: d.typNazwa, liczba: 0, brutto: 0, maBrutto: false };
    x.liczba += 1;
    if (d.brutto != null && (d.waluta || 'PLN') === 'PLN') { x.brutto += d.brutto; x.maBrutto = true; }
    wgTypu.set(d.typ, x);
  }
  return {
    dokumenty: e.dokumenty.length, typy: [...wgTypu.values()],
    pozycje: e.dokumenty.reduce((a, d) => a + d.pozycje.length, 0),
    towary: e.towary.length, kontrahenci: e.kontrahenci.length, cennik: e.cennik.length,
    inneKartoteki: e.kartoteki.filter((k) => !KOLUMNY_KARTOTEK[k.nazwa] && k.wiersze.length).map((k) => ({ nazwa: k.nazwa, wiersze: k.wiersze.length })),
  };
}

return { TYPY_DOKUMENTOW, TYPY_KASOWE, dekoduj, rekordy, sekcje, data, parsujEpp, podsumowanie };
})();
__m["\\packages\\parser-epp\\src\\eksport.js"] = (function () {

// Zamiana sparsowanego pliku EDI++ na arkusze do zapisu XLSX. Bez DOM i bez sieci.

const N = (v) => ({ v, s: 1 });

/** @returns {{nazwa:string, wiersze:any[][], szerokosci:number[]}[]} */
function arkuszeEpp(e) {
  const out = [];
  if (e.dokumenty.length) {
    const dok = [['Typ', 'Rodzaj', 'Numer', 'Data wystawienia', 'Data sprzedaży', 'Kontrahent', 'NIP', 'Adres', 'Netto', 'VAT', 'Brutto', 'Waluta', 'Forma płatności', 'Termin płatności', 'Status', 'Dokument korygowany', 'Nr KSeF', 'Uwagi'].map(N)];
    for (const d of e.dokumenty) {
      dok.push([d.typ, d.typNazwa, d.numer, d.dataWystawienia, d.dataSprzedazy || '', d.kontrahent.nazwa, d.kontrahent.nip, d.kontrahent.adres,
        d.netto, d.vat, d.brutto, d.waluta, d.formaPlatnosci || '', d.terminPlatnosci || '', d.statusNazwa || '', d.korygowany?.numer || '', d.ksef?.numer || '', d.uwagi || d.tytulem || '']);
    }
    out.push({ nazwa: 'Dokumenty', wiersze: dok, szerokosci: [6, 26, 18, 14, 14, 40, 14, 40, 12, 12, 12, 8, 14, 14, 12, 18, 36, 40] });
    const poz = [['Dokument', 'Lp.', 'Kod', 'Nazwa', 'J.m.', 'Ilość', 'Cena netto', 'Cena brutto', 'VAT %', 'Wartość netto', 'VAT', 'Wartość brutto', 'Ilość przed korektą', 'Brutto przed korektą'].map(N)];
    for (const d of e.dokumenty) {
      for (const p of d.pozycje) {
        poz.push([d.numer, p.lp, p.kod, p.nazwa || p.opis, p.jednostka, p.ilosc, p.cenaNetto, p.cenaBrutto, p.stawka, p.netto, p.vat, p.brutto,
          p.przedKorekta?.ilosc ?? '', p.przedKorekta?.brutto ?? '']);
      }
    }
    if (poz.length > 1) out.push({ nazwa: 'Pozycje', wiersze: poz, szerokosci: [18, 6, 16, 50, 8, 10, 12, 12, 8, 14, 12, 14, 12, 14] });
    const vat = [['Dokument', 'Stawka', 'VAT %', 'Netto', 'VAT', 'Brutto'].map(N)];
    for (const d of e.dokumenty) for (const s of d.stawkiVat) vat.push([d.numer, s.symbol, s.stawka, s.netto, s.vat, s.brutto]);
    if (vat.length > 1) out.push({ nazwa: 'Stawki VAT', wiersze: vat, szerokosci: [18, 8, 8, 14, 12, 14] });
  }
  if (e.towary.length) {
    const t = [['Kod', 'Nazwa', 'Typ', 'J.m.', 'VAT %', 'Kod paskowy', 'PKWiU', 'Ostatnia cena zakupu netto'].map(N)];
    for (const x of e.towary) t.push([x.kod, x.nazwa, x.typ, x.jednostka, x.stawka, x.ean, x.pkwiu, x.cenaZakupu]);
    out.push({ nazwa: 'Towary', wiersze: t, szerokosci: [18, 50, 12, 8, 8, 16, 12, 14] });
  }
  if (e.cennik.length) {
    const nazwy = new Map(e.towary.map((x) => [x.kod, x.nazwa]));
    const c = [['Kod', 'Nazwa towaru', 'Cena', 'Netto', 'Brutto', 'Narzut %', 'Marża %', 'Zysk'].map(N)];
    for (const x of e.cennik) c.push([x.kod, nazwy.get(x.kod) || '', x.nazwaCeny, x.netto, x.brutto, x.narzut, x.marza, x.zysk]);
    out.push({ nazwa: 'Cennik', wiersze: c, szerokosci: [18, 50, 14, 12, 12, 10, 10, 10] });
  }
  if (e.kontrahenci.length) {
    const k = [['Kod', 'Nazwa', 'NIP', 'REGON', 'Adres', 'Telefon', 'E-mail', 'Rachunek'].map(N)];
    for (const x of e.kontrahenci) k.push([x.kod, x.nazwa, x.nip, x.regon, x.adres, x.telefon, x.email, x.konto]);
    out.push({ nazwa: 'Kontrahenci', wiersze: k, szerokosci: [18, 50, 14, 12, 44, 16, 28, 30] });
  }
  if (e.info) {
    const i = e.info;
    const w = [
      ['Wersja formatu', i.wersja], ['Program', i.program], ['Cel komunikacji', i.celNazwa], ['Nadawca', i.nadawca.nazwa || i.nadawca.nazwaSkrocona],
      ['NIP nadawcy', i.nadawca.nip], ['Adres nadawcy', [i.nadawca.ulica, [i.nadawca.kodPocztowy, i.nadawca.miasto].filter(Boolean).join(' ')].filter(Boolean).join(', ')],
      ['Magazyn', [i.magazyn.kod, i.magazyn.nazwa].filter(Boolean).join(' ')], ['Okres', i.okres ? `${i.okres.od} – ${i.okres.do}` : ''],
      ['Wykonał', i.wykonal], ['Data utworzenia pliku', i.data], ['Kodowanie', e.kodowanie],
    ].filter((x) => x[1]).map(([a, b]) => [N(a), b]);
    out.push({ nazwa: 'Informacje o pliku', wiersze: w, szerokosci: [24, 70] });
  }
  return out;
}

return { arkuszeEpp };
})();
__m["\\packages\\parser-epp\\src\\przyklad.js"] = (function () {

// Własny, fikcyjny plik przykładowy w układzie EDI++ 1.11 (do przycisku „wczytaj przykład” i testów).
// Dane firm i dokumentów są zmyślone.
const W = [
  '[INFO]',
  '"1.11",3,1250,"Subiekt GT","PRZYK","Przykład","Hurtownia Przykład sp. z o.o.","Łódź","90-001","ul. Piotrkowska 1","1234563218","MAG","Główny","Magazyn główny",,1,20261101000000,20261130000000,"Anna Kowalska",20261201103000,"Polska","PL","1234563218",0',
  '',
  '[NAGLOWEK]',
  '"FS",1,0,41,,,"FS 41/2026",,,,,"ZIELONY","Zielony Ogród","Zielony Ogród Jan Zieliński","Kraków","30-002","ul. Długa 5","6762470001","Sprzedaż","Sprzedaż towarów","Łódź",20261105000000,20261105000000,,3,1,"Hurtowa",1250.0000,287.5000,1537.5000,980.0000,,0.0000,"Przelew",20261119000000,0.0000,1537.5000,0,0,1,0,"Anna Kowalska",,,0.0000,0.0000,"PLN",1.0000,,,,,0,0,0,,0.0000,,0.0000,"Polska","PL",0',
  '',
  '[ZAWARTOSC]',
  '1,1,"DON-30",1,1,0,0,0.0000,0.0000,"szt.",40.0000,40.0000,18.0000,25.0000,30.7500,23.0000,1000.0000,230.0000,1230.0000,720.0000,,',
  '2,1,"ZIEM-50",1,1,0,0,0.0000,0.0000,"szt.",10.0000,10.0000,14.0000,20.0000,24.6000,23.0000,200.0000,46.0000,246.0000,140.0000,,',
  '3,2,"TRANSPORT",1,1,0,0,0.0000,0.0000,"usł.",1.0000,1.0000,0.0000,50.0000,61.5000,23.0000,50.0000,11.5000,61.5000,0.0000,,',
  '',
  '[NAGLOWEK]',
  '"FS",1,0,42,,,"FS 42/2026",,,,,"KWIACIARNIA","Kwiaciarnia Róża","Kwiaciarnia Róża s.c.","Gdańsk","80-001","ul. Ogarna 12","5842000011","Sprzedaż","Sprzedaż towarów","Łódź",20261112000000,20261112000000,,1,1,"Detaliczna",180.0000,41.4000,221.4000,126.0000,,0.0000,"Gotówka",20261112000000,221.4000,0.0000,0,0,1,0,"Anna Kowalska",,,0.0000,0.0000,"PLN",1.0000,,,,,0,0,0,,0.0000,,0.0000,"Polska","PL",0',
  '',
  '[ZAWARTOSC]',
  '1,1,"DON-30",1,1,0,0,0.0000,0.0000,"szt.",6.0000,6.0000,18.0000,30.0000,36.9000,23.0000,180.0000,41.4000,221.4000,108.0000,,',
  '',
  '[NAGLOWEK]',
  '"KFS",1,0,3,,,"KFS 3/2026","FS 41/2026",20261105000000,,,"ZIELONY","Zielony Ogród","Zielony Ogród Jan Zieliński","Kraków","30-002","ul. Długa 5","6762470001","Sprzedaż","Korekta","Łódź",20261120000000,20261105000000,,1,1,"Hurtowa",-100.0000,-23.0000,-123.0000,-72.0000,,0.0000,"Przelew",20261204000000,0.0000,-123.0000,0,0,1,0,"Anna Kowalska",,"Zwrot uszkodzonych donic",0.0000,0.0000,"PLN",1.0000,,,,,0,0,0,,0.0000,,0.0000,"Polska","PL",0',
  '',
  '[ZAWARTOSC]',
  '1,1,"DON-30",1,1,0,0,0.0000,0.0000,"szt.",36.0000,36.0000,18.0000,25.0000,30.7500,23.0000,900.0000,207.0000,1107.0000,648.0000,,,25.0000,30.7500,23.0000,40.0000,"szt.",0.0000,1000.0000,230.0000,1230.0000',
  '',
  '[NAGLOWEK]',
  '"KP",1,17,"KP 17/2026",20261112000000,1,"KWIACIARNIA","Kwiaciarnia Róża","Kwiaciarnia Róża s.c.","Gdańsk","80-001","ul. Ogarna 12","5842000011",,,,,,,,,,,,,,,,,,,,,,"Sprzedaż",,"Zapłata za FS 42/2026",1,20261112000000,,,0.0000,221.4000,0,,,,"Anna Kowalska",,"KASA","Kasa główna",,,"Polska","PL",0',
  '',
  '[NAGLOWEK]',
  '"TOWARY"',
  '',
  '[ZAWARTOSC]',
  '1,"DON-30",,"5900000000017","Donica ceramiczna 30 cm",,"Donica 30cm",,,"szt.","23",23.0000,"23",23.0000,18.0000,,,,,,,,,,,,,,,,0,,0,0,,,,,,,,',
  '1,"ZIEM-50",,"5900000000024","Ziemia uniwersalna 50 l",,"Ziemia 50l",,,"szt.","23",23.0000,"23",23.0000,14.0000,,,,,,,,,,,,,,,,0,,0,0,,,,,,,,',
  '2,"TRANSPORT",,,"Transport do klienta",,"Transport",,,"usł.","23",23.0000,"23",23.0000,0.0000,,,,,,,,,,,,,,,,0,,0,0,,,,,,,,',
  '',
  '[NAGLOWEK]',
  '"CENNIK"',
  '',
  '[ZAWARTOSC]',
  '"DON-30","Detaliczna",30.0000,36.9000,66.6700,40.0000,12.0000',
  '"DON-30","Hurtowa",25.0000,30.7500,38.8900,28.0000,7.0000',
  '"ZIEM-50","Detaliczna",24.0000,29.5200,71.4300,41.6700,10.0000',
  '"ZIEM-50","Hurtowa",20.0000,24.6000,42.8600,30.0000,6.0000',
  '"TRANSPORT","Detaliczna",50.0000,61.5000,0.0000,0.0000,0.0000',
  '',
  '[NAGLOWEK]',
  '"KONTRAHENCI"',
  '',
  '[ZAWARTOSC]',
  '2,"ZIELONY","Zielony Ogród","Zielony Ogród Jan Zieliński","Kraków","30-002","ul. Długa 5","6762470001",,"12 000 00 01",,,"biuro@zielony.example",,,,,,,,,,,,,,,"Polska","PL",0,"PL"',
  '2,"KWIACIARNIA","Kwiaciarnia Róża","Kwiaciarnia Róża s.c.","Gdańsk","80-001","ul. Ogarna 12","5842000011",,,,,,,,,,,,,,,,,,,,"Polska","PL",0,"PL"',
  '',
];
const PRZYKLAD_EPP = W.join('\r\n');

return { PRZYKLAD_EPP };
})();
__m["\\packages\\xlsx-mini\\src\\xlsx.js"] = (function () {

// Minimalny zapis XLSX bez zależności: archiwum ZIP bez kompresji + arkusze z tekstem w komórkach.
// Komórka: liczba, tekst albo { v, s } gdzie s = 1 (pogrubienie) lub 2 (pogrubienie + tło).

const enc = new TextEncoder();

let TABLICA = null;
function crc32(bajty) {
  if (!TABLICA) {
    TABLICA = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      TABLICA[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < bajty.length; i++) c = TABLICA[(c ^ bajty[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** @param {{nazwa:string, dane:Uint8Array}[]} pliki */
function zip(pliki) {
  const czesci = [];
  const centralne = [];
  let offset = 0;
  for (const p of pliki) {
    const nazwa = enc.encode(p.nazwa);
    const crc = crc32(p.dane);
    const lok = new DataView(new ArrayBuffer(30));
    lok.setUint32(0, 0x04034b50, true); lok.setUint16(4, 20, true); lok.setUint16(6, 0x0800, true);
    lok.setUint16(8, 0, true); lok.setUint16(10, 0, true); lok.setUint16(12, 0x21, true);
    lok.setUint32(14, crc, true); lok.setUint32(18, p.dane.length, true); lok.setUint32(22, p.dane.length, true);
    lok.setUint16(26, nazwa.length, true); lok.setUint16(28, 0, true);
    czesci.push(new Uint8Array(lok.buffer), nazwa, p.dane);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true);
    cen.setUint16(8, 0x0800, true); cen.setUint16(10, 0, true); cen.setUint16(12, 0, true); cen.setUint16(14, 0x21, true);
    cen.setUint32(16, crc, true); cen.setUint32(20, p.dane.length, true); cen.setUint32(24, p.dane.length, true);
    cen.setUint16(28, nazwa.length, true); cen.setUint32(42, offset, true);
    centralne.push(new Uint8Array(cen.buffer), nazwa);
    offset += 30 + nazwa.length + p.dane.length;
  }
  const rozmiarCen = centralne.reduce((a, b) => a + b.length, 0);
  const koniec = new DataView(new ArrayBuffer(22));
  koniec.setUint32(0, 0x06054b50, true);
  koniec.setUint16(8, pliki.length, true); koniec.setUint16(10, pliki.length, true);
  koniec.setUint32(12, rozmiarCen, true); koniec.setUint32(16, offset, true);
  const wszystko = [...czesci, ...centralne, new Uint8Array(koniec.buffer)];
  const out = new Uint8Array(wszystko.reduce((a, b) => a + b.length, 0));
  let o = 0;
  for (const c of wszystko) { out.set(c, o); o += c.length; }
  return out;
}

const esc = (s) => String(s)
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function kolumna(i) {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function arkuszXml(arkusz) {
  const cols = (arkusz.szerokosci || []).map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
  const rows = arkusz.wiersze.map((w, r) => {
    const cells = w.map((kom, c) => {
      if (kom == null || kom === '') return '';
      const v = typeof kom === 'object' ? kom.v : kom;
      const s = typeof kom === 'object' && kom.s ? ` s="${kom.s}"` : '';
      if (v == null || v === '') return '';
      const ref = kolumna(c) + (r + 1);
      if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"${s}><v>${v}</v></c>`;
      return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
    }).join('');
    return `<row r="${r + 1}">${cells}</row>`;
  }).join('');
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    (cols ? `<cols>${cols}</cols>` : '') + `<sheetData>${rows}</sheetData></worksheet>`;
}

const STYLE = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
  '<fill><patternFill patternType="solid"><fgColor rgb="FFE8EEF4"/><bgColor indexed="64"/></patternFill></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  '</styleSheet>';

/**
 * @param {{nazwa:string, wiersze:any[][], szerokosci?:number[]}[]} arkusze
 * @returns {Uint8Array} zawartość pliku .xlsx
 */
function zapiszXlsx(arkusze) {
  const nazwaArkusza = (n) => esc(String(n).replace(/[\\/?*\[\]:]/g, ' ').slice(0, 31));
  const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const pliki = [
    { nazwa: '[Content_Types].xml', dane: X + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      arkusze.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
      '</Types>' },
    { nazwa: '_rels/.rels', dane: X + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { nazwa: 'xl/workbook.xml', dane: X + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
      arkusze.map((a, i) => `<sheet name="${nazwaArkusza(a.nazwa)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') +
      '</sheets></workbook>' },
    { nazwa: 'xl/_rels/workbook.xml.rels', dane: X + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      arkusze.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
      `<Relationship Id="rId${arkusze.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
      '</Relationships>' },
    { nazwa: 'xl/styles.xml', dane: STYLE },
    ...arkusze.map((a, i) => ({ nazwa: `xl/worksheets/sheet${i + 1}.xml`, dane: arkuszXml(a) })),
  ];
  return zip(pliki.map((p) => ({ nazwa: p.nazwa, dane: enc.encode(p.dane) })));
}

return { crc32, zip, kolumna, zapiszXlsx };
})();
__m["\\apps\\site\\src\\epp.js"] = (function () {
const { parsujEpp, podsumowanie } = __m["\\packages\\parser-epp\\src\\parser.js"];
const { arkuszeEpp } = __m["\\packages\\parser-epp\\src\\eksport.js"];
const { PRZYKLAD_EPP } = __m["\\packages\\parser-epp\\src\\przyklad.js"];
const { zapiszXlsx } = __m["\\packages\\xlsx-mini\\src\\xlsx.js"];
// Interfejs czytnika EPP (EDI++). Plik jest czytany lokalnie przez File.arrayBuffer();
// ten skrypt nie wykonuje żadnych żądań sieciowych.




const $ = (id) => document.getElementById(id);
const el = (tag, attrs = {}, ...dzieci) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else e.setAttribute(k, v);
  }
  for (const d of dzieci) if (d != null) e.append(d);
  return e;
};
const fmt = (x, max = 2) => (x == null ? '' : x.toLocaleString('pl-PL', { minimumFractionDigits: max === 2 ? 2 : 0, maximumFractionDigits: max }));
const ilosc = (x) => (x == null ? '' : x.toLocaleString('pl-PL', { maximumFractionDigits: 4 }));
const odmiana = (n, [jedna, kilka, wiele]) => {
  const d = n % 10; const s = n % 100;
  return `${n} ${n === 1 ? jedna : d >= 2 && d <= 4 && !(s >= 12 && s <= 14) ? kilka : wiele}`;
};
const ZAKLADKI = ['dokumenty', 'towary', 'cennik', 'kontrahenci', 'inne'];
const stan = { plik: null, nazwaPliku: '', zakladka: 'dokumenty' };

function pokazBlad(tresc) {
  const b = $('epp-blad');
  b.textContent = tresc;
  b.hidden = !tresc;
}

function wczytaj(wejscie, nazwa) {
  const t0 = performance.now();
  pokazBlad('');
  let e;
  try {
    e = parsujEpp(wejscie);
  } catch (err) {
    pokazBlad(err.message + ' Sprawdź, czy to plik .epp zapisany przez program zgodny z EDI++ (np. Subiekt, Rachmistrz, Rewizor).');
    return;
  }
  stan.plik = e;
  stan.nazwaPliku = nazwa;
  rysuj();
  document.body.classList.add('ma-plik');
  $('epp-wynik').hidden = false;
  $('epp-wynik').dataset.czasMs = String(Math.round(performance.now() - t0));
  $('epp-wynik').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function rysujInfo(e) {
  const box = $('epp-info');
  box.replaceChildren();
  const i = e.info;
  box.append(el('h2', { text: i?.nadawca.nazwa || i?.nadawca.nazwaSkrocona || stan.nazwaPliku }));
  const dl = el('dl');
  const para = (n, w) => { if (w) dl.append(el('dt', { text: n }), el('dd', { text: w })); };
  if (i) {
    para('NIP nadawcy', i.nadawca.nip);
    para('Adres', [i.nadawca.ulica, [i.nadawca.kodPocztowy, i.nadawca.miasto].filter(Boolean).join(' ')].filter(Boolean).join(', '));
    para('Program', i.program);
    para('Wersja formatu', i.wersja ? `EDI++ ${i.wersja}` : '');
    para('Cel komunikacji', i.celNazwa);
    para('Magazyn', [i.magazyn.kod, i.magazyn.nazwa].filter(Boolean).join(' – '));
    para('Okres', i.okres ? `${i.okres.od} – ${i.okres.do}` : '');
    para('Utworzono', [i.data, i.wykonal].filter(Boolean).join(', '));
  }
  para('Kodowanie', e.kodowanie);
  para('Plik', stan.nazwaPliku);
  box.append(dl);
  const p = podsumowanie(e);
  const czesci = [];
  for (const t of p.typy) czesci.push(`${t.nazwa}: ${t.liczba}${t.maBrutto ? ` (brutto ${fmt(t.brutto)} zł)` : ''}`);
  if (p.towary) czesci.push(odmiana(p.towary, ['towar', 'towary', 'towarów']));
  if (p.kontrahenci) czesci.push(odmiana(p.kontrahenci, ['kontrahent', 'kontrahentów', 'kontrahentów']));
  if (p.cennik) czesci.push(`cennik: ${odmiana(p.cennik, ['cena', 'ceny', 'cen'])}`);
  $('epp-liczniki').textContent = czesci.join(' · ') || 'Plik nie zawiera dokumentów ani kartotek.';
  const o = $('epp-ostrzezenia');
  o.replaceChildren(...e.ostrzezenia.map((x) => el('li', { text: x })));
  o.hidden = !e.ostrzezenia.length;
}

const naglowek = (kolumny, num = []) => el('thead', {}, el('tr', {}, ...kolumny.map((n, i) => el('th', { text: n, scope: 'col', class: num.includes(i) ? 'num' : '' }))));
const td = (text, num) => el('td', { text: text ?? '', class: num ? 'num' : '' });

function szczegolyDokumentu(d) {
  const box = el('div', { class: 'epp-szczegoly' });
  const info = [];
  if (d.typNazwa && d.typNazwa !== d.typ) info.push(d.typNazwa);
  if (d.statusNazwa) info.push(`status: ${d.statusNazwa}`);
  if (d.dataSprzedazy && d.dataSprzedazy !== d.dataWystawienia) info.push(`data sprzedaży: ${d.dataSprzedazy}`);
  if (d.formaPlatnosci) info.push(`płatność: ${d.formaPlatnosci}${d.terminPlatnosci ? ' do ' + d.terminPlatnosci : ''}`);
  if (d.korygowany) info.push(`koryguje: ${d.korygowany.numer}${d.korygowany.data ? ' z ' + d.korygowany.data : ''}`);
  if (d.ksef) info.push(`nr KSeF: ${d.ksef.numer}`);
  if (d.kontrahent.adres) info.push(`adres: ${d.kontrahent.adres}`);
  if (d.tytulem) info.push(`tytułem: ${d.tytulem}`);
  if (d.uwagi) info.push(`uwagi: ${d.uwagi}`);
  if (d.waluta && d.waluta !== 'PLN') info.push(`waluta: ${d.waluta}${d.kurs ? ', kurs ' + ilosc(d.kurs) : ''}`);
  if (info.length) box.append(el('p', { text: info.join(' · ') }));
  if (d.pozycje.length) {
    const korekta = d.pozycje.some((p) => p.przedKorekta);
    const t = el('table', { class: 'dane' });
    const kol = ['Lp.', 'Kod', 'Nazwa', 'Ilość', 'J.m.', 'Cena netto', 'VAT %', 'Netto', 'VAT', 'Brutto', ...(korekta ? ['Ilość przed', 'Brutto przed'] : [])];
    t.append(naglowek(kol, [0, 3, 5, 6, 7, 8, 9, 10, 11]));
    const tb = el('tbody');
    for (const p of d.pozycje) {
      tb.append(el('tr', {}, td(String(p.lp ?? '')), td(p.kod), td(p.nazwa || p.opis), td(ilosc(p.ilosc), true), td(p.jednostka),
        td(fmt(p.cenaNetto), true), td(ilosc(p.stawka), true), td(fmt(p.netto), true), td(fmt(p.vat), true), td(fmt(p.brutto), true),
        ...(korekta ? [td(ilosc(p.przedKorekta?.ilosc), true), td(fmt(p.przedKorekta?.brutto), true)] : [])));
    }
    t.append(tb);
    box.append(el('div', { class: 'tabela-przewijana' }, t));
  } else if (d.stawkiVat.length) {
    const t = el('table', { class: 'dane' });
    t.append(naglowek(['Stawka', 'Netto', 'VAT', 'Brutto'], [1, 2, 3]));
    const tb = el('tbody');
    for (const s of d.stawkiVat) tb.append(el('tr', {}, td(s.symbol === 'zw' || s.symbol === 'np' ? s.symbol : `${s.symbol}%`.replace('%%', '%')), td(fmt(s.netto), true), td(fmt(s.vat), true), td(fmt(s.brutto), true)));
    t.append(tb);
    box.append(el('div', { class: 'tabela-przewijana' }, t));
  } else if (d.rodzaj === 'obrotowy') {
    box.append(el('p', { text: 'Dokument nie ma w pliku pozycji ani tabeli VAT.' }));
  }
  if (d.rodzaj === 'inny') box.append(el('p', { text: 'Pola dokumentu: ' + d.pola.join(' | ') }));
  return box;
}

function rysujDokumenty(e) {
  const t = $('epp-tabela-dokumenty');
  const tb = el('tbody');
  e.dokumenty.forEach((d, i) => {
    const przycisk = el('button', { type: 'button', class: 'link', 'aria-expanded': 'false', 'aria-controls': `epp-dok-${i}`, text: d.numer });
    const tr = el('tr', { class: 'dokument' }, td(d.typ), el('td', {}, przycisk), td(d.dataWystawienia), td(d.kontrahent.nazwa), td(d.kontrahent.nip),
      td(fmt(d.netto), true), td(fmt(d.vat), true), td(fmt(d.brutto), true));
    tr.dataset.szukaj = `${d.typ} ${d.typNazwa} ${d.numer} ${d.kontrahent.nazwa} ${d.kontrahent.nip} ${d.pozycje.map((p) => p.kod + ' ' + p.nazwa).join(' ')}`.toLowerCase();
    const det = el('tr', { class: 'szczegoly', id: `epp-dok-${i}`, hidden: '' }, el('td', { colspan: '8' }, szczegolyDokumentu(d)));
    przycisk.addEventListener('click', () => {
      const otwarte = przycisk.getAttribute('aria-expanded') === 'true';
      przycisk.setAttribute('aria-expanded', String(!otwarte));
      det.hidden = otwarte;
    });
    tb.append(tr, det);
  });
  t.replaceChildren(naglowek(['Typ', 'Numer', 'Data', 'Kontrahent', 'NIP', 'Netto', 'VAT', 'Brutto'], [5, 6, 7]), tb);
}

function rysujProsta(id, kolumny, num, wiersze) {
  const tb = el('tbody');
  for (const w of wiersze) {
    const tr = el('tr', {}, ...w.map((x, i) => td(x, num.includes(i))));
    tr.dataset.szukaj = w.join(' ').toLowerCase();
    tb.append(tr);
  }
  $(id).replaceChildren(naglowek(kolumny, num), tb);
}

function rysuj() {
  const e = stan.plik;
  rysujInfo(e);
  rysujDokumenty(e);
  rysujProsta('epp-tabela-towary', ['Kod', 'Nazwa', 'Typ', 'J.m.', 'VAT %', 'Kod paskowy', 'Cena zakupu netto'], [4, 6],
    e.towary.map((x) => [x.kod, x.nazwa, x.typ, x.jednostka, ilosc(x.stawka), x.ean, fmt(x.cenaZakupu)]));
  const nazwy = new Map(e.towary.map((x) => [x.kod, x.nazwa]));
  rysujProsta('epp-tabela-cennik', ['Kod', 'Towar', 'Cena', 'Netto', 'Brutto', 'Narzut %', 'Marża %'], [3, 4, 5, 6],
    e.cennik.map((x) => [x.kod, nazwy.get(x.kod) || '', x.nazwaCeny, fmt(x.netto), fmt(x.brutto), ilosc(x.narzut), ilosc(x.marza)]));
  rysujProsta('epp-tabela-kontrahenci', ['Kod', 'Nazwa', 'NIP', 'Adres', 'Telefon', 'E-mail'], [],
    e.kontrahenci.map((x) => [x.kod, x.nazwa, x.nip, x.adres, x.telefon, x.email]));
  const inne = e.kartoteki.filter((k) => !['TOWARY', 'CENNIK', 'KONTRAHENCI'].includes(k.nazwa) && k.wiersze.length);
  rysujProsta('epp-tabela-inne', ['Sekcja', 'Wartości'], [], inne.flatMap((k) => k.wiersze.map((w) => [k.nazwa, w.join(' | ')])));
  const liczby = { dokumenty: e.dokumenty.length, towary: e.towary.length, cennik: e.cennik.length, kontrahenci: e.kontrahenci.length, inne: inne.reduce((a, k) => a + k.wiersze.length, 0) };
  for (const z of ZAKLADKI) {
    const b = $(`epp-zakladka-${z}`);
    b.hidden = !liczby[z];
    b.querySelector('span').textContent = String(liczby[z]);
  }
  $('epp-szukaj').value = '';
  $('epp-znalezione').textContent = '';
  zakladka(ZAKLADKI.find((z) => liczby[z]) || 'dokumenty');
}

function zakladka(ktora) {
  stan.zakladka = ktora;
  for (const z of ZAKLADKI) {
    $(`epp-panel-${z}`).hidden = z !== ktora;
    $(`epp-zakladka-${z}`).setAttribute('aria-pressed', String(z === ktora));
  }
  filtruj();
}

function filtruj() {
  const q = $('epp-szukaj').value.trim().toLowerCase();
  const tabela = $(`epp-tabela-${stan.zakladka}`);
  if (!tabela.tBodies[0]) return;
  let widoczne = 0;
  for (const tr of tabela.tBodies[0].rows) {
    if (tr.classList.contains('szczegoly')) continue;
    const ok = !q || tr.dataset.szukaj.includes(q);
    tr.hidden = !ok;
    if (ok) widoczne += 1;
    const det = tr.nextElementSibling;
    if (det && det.classList.contains('szczegoly') && !ok) det.hidden = true;
  }
  $('epp-znalezione').textContent = q ? `Znaleziono: ${widoczne}` : '';
}

function pobierzXlsx() {
  const bajty = zapiszXlsx(arkuszeEpp(stan.plik));
  const blob = new Blob([bajty], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const a = el('a', { href: URL.createObjectURL(blob), download: (stan.nazwaPliku.replace(/\.[^.]+$/, '') || 'plik-epp') + '.xlsx' });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

function drukuj() {
  for (const b of document.querySelectorAll('#epp-tabela-dokumenty button[aria-expanded]')) {
    b.setAttribute('aria-expanded', 'true');
    $(b.getAttribute('aria-controls')).hidden = false;
  }
  window.print();
}

async function zPliku(plik) {
  if (!plik) return;
  if (plik.size > 100 * 1024 * 1024) { pokazBlad('Plik ma ponad 100 MB — to raczej nie jest plik EPP.'); return; }
  wczytaj(new Uint8Array(await plik.arrayBuffer()), plik.name);
}

function start() {
  const strefa = $('epp-strefa');
  if (!strefa) return;
  const input = $('epp-plik');
  input.addEventListener('change', () => { zPliku(input.files[0]); input.value = ''; });
  strefa.addEventListener('click', () => input.click());
  strefa.addEventListener('keydown', (e) => { if (e.target === strefa && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); input.click(); } });
  for (const typ of ['dragenter', 'dragover']) strefa.addEventListener(typ, (e) => { e.preventDefault(); strefa.classList.add('nad'); });
  for (const typ of ['dragleave', 'drop']) strefa.addEventListener(typ, (e) => { e.preventDefault(); strefa.classList.remove('nad'); });
  strefa.addEventListener('drop', (e) => zPliku(e.dataTransfer.files[0]));
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());
  $('epp-przyklad').addEventListener('click', () => wczytaj(PRZYKLAD_EPP, 'przyklad-hurtownia.epp'));
  $('epp-xlsx').addEventListener('click', pobierzXlsx);
  $('epp-druk').addEventListener('click', drukuj);
  $('epp-inny').addEventListener('click', () => input.click());
  $('epp-szukaj').addEventListener('input', filtruj);
  for (const z of ZAKLADKI) $(`epp-zakladka-${z}`).addEventListener('click', () => zakladka(z));
  // Do testów automatycznych: wczytanie bajtów bez okna wyboru pliku.
  window.__czytnikEpp = { wczytaj, stan };
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();

return {  };
})();
})();
