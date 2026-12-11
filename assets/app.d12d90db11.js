(function () {
'use strict';
const __m = {};
__m["\\packages\\parser-ath\\src\\parser.js"] = (function () {

// Parser plików ATH (format wymiany kosztorysów). Czysty moduł: bajty lub tekst na wejściu,
// struktura danych na wyjściu. Nie korzysta z DOM ani z sieci.
// Znaczenie pól odczytano z publicznych plików próbnych, bez dokumentacji producenta.

const NAGLOWEK = 'KOSZTORYS ATHENASOFT';

/** Dekoduje bajty pliku: UTF-8 z BOM albo Windows-1250. */
function dekoduj(bajty) {
  const b = bajty instanceof Uint8Array ? bajty : new Uint8Array(bajty);
  if (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(b.subarray(3));
  }
  return new TextDecoder('windows-1250').decode(b);
}

/** Dzieli tekst na sekcje: { nazwa, numer, linie: [[klucz, [pola...]], ...], surowe: [] }. */
function sekcje(tekst) {
  const wynik = [];
  let biezaca = null;
  for (const surowa of tekst.split('\n')) {
    const linia = surowa.endsWith('\r') ? surowa.slice(0, -1) : surowa;
    const m = /^\[([^\]]+)\]\s*$/.exec(linia);
    if (m) {
      const n = /^(.*?)(?:\s+(\d+))?$/.exec(m[1].trim());
      biezaca = { nazwa: n[1], numer: n[2] ? Number(n[2]) : null, linie: [], surowe: [] };
      wynik.push(biezaca);
      continue;
    }
    if (!biezaca || linia.trim() === '') continue;
    const i = linia.indexOf('=');
    if (i <= 0) { biezaca.surowe.push(linia); continue; }
    biezaca.linie.push([linia.slice(0, i), linia.slice(i + 1).split('\t')]);
  }
  return wynik;
}

const pierwsze = (s, klucz) => {
  const l = s.linie.find(([k]) => k === klucz);
  return l ? l[1] : null;
};
const wszystkie = (s, klucz) => s.linie.filter(([k]) => k === klucz).map(([, v]) => v);
const tekst = (s, klucz, i = 0) => {
  const p = pierwsze(s, klucz);
  return p && p[i] != null ? p[i].trim() : '';
};
const liczba = (v) => {
  if (v == null) return null;
  const x = Number(String(v).trim().replace(',', '.'));
  return Number.isFinite(x) ? x : null;
};

function podstawa(s) {
  const pd = pierwsze(s, 'pd') || [];
  const katalog = (pd[1] || '').trim();
  const numer = (pd[2] || '').trim();
  const zlozona = [katalog, numer].filter(Boolean).join(' ');
  return {
    wydawca: (pd[0] || '').trim(),
    katalog,
    numer,
    opis: zlozona || tekst(s, 'uw'),
  };
}

/**
 * @param {Uint8Array|ArrayBuffer|string} wejscie
 * @returns {{naglowek:object, stronaTytulowa:object, dzialy:object[], pozycje:object[],
 *            zasoby:object[], narzuty:object[], ostrzezenia:string[]}}
 */
function parsujAth(wejscie) {
  const txt = typeof wejscie === 'string' ? wejscie : dekoduj(wejscie);
  const ss = sekcje(txt);
  const ostrzezenia = [];
  if (!ss.length || (ss[0].nazwa !== NAGLOWEK && !ss.some((s) => s.nazwa === 'POZYCJA'))) {
    throw new Error('To nie wygląda na plik ATH: brak sekcji [' + NAGLOWEK + '] i pozycji kosztorysu.');
  }
  if (ss[0].nazwa !== NAGLOWEK) ostrzezenia.push('Plik nie zaczyna się od nagłówka [' + NAGLOWEK + '].');

  const wynik = {
    naglowek: { program: '', wersja: '', nazwa: '', waluta: '', wersjaFormatu: '' },
    stronaTytulowa: { tytul: '', budowa: '', adresBudowy: '', inwestor: '', adresInwestora: '', branza: '', sporzadzil: '', data: '', cpv: [] },
    dzialy: [],
    pozycje: [],
    zasoby: [],
    narzuty: [],
    ostrzezenia,
  };
  const znane = new Set([NAGLOWEK, 'STRONA TYT', 'ELEMENT', 'POZYCJA', 'PRZEDMIAR', 'RMS', 'RMS ZEST',
    'NARZUTY NORMA', 'MNOŻNIKI RMS', 'DODATKOWY OBMIAR', 'CHARAKTERYSTYKA OBIEKTU', 'SUMA KONTROLNA']);
  const nieznane = new Map();
  let dzial = null;
  let pozycja = null;

  for (const s of ss) {
    switch (s.nazwa) {
      case NAGLOWEK: {
        const pr = pierwsze(s, 'pr') || [];
        wynik.naglowek = {
          program: (pr[0] || '').trim(), wersja: (pr[1] || '').trim(),
          nazwa: tekst(s, 'nan'), waluta: tekst(s, 'wan'), wersjaFormatu: tekst(s, 'wf'),
        };
        break;
      }
      case 'STRONA TYT': {
        const t = wynik.stronaTytulowa;
        t.tytul = (pierwsze(s, 'na') || []).map((x) => x.trim()).filter(Boolean).join(' / ');
        t.budowa = tekst(s, 'nb'); t.adresBudowy = tekst(s, 'ab');
        t.inwestor = tekst(s, 'ni'); t.adresInwestora = tekst(s, 'ai');
        t.branza = tekst(s, 'br'); t.sporzadzil = tekst(s, 'nk'); t.data = tekst(s, 'dt');
        t.cpv = wszystkie(s, 'cpv').map((v) => ({ kod: (v[0] || '').trim(), opis: (v[1] || '').trim() }));
        break;
      }
      case 'ELEMENT': {
        dzial = {
          indeks: wynik.dzialy.length, poziom: s.numer || 1,
          numer: tekst(s, 'nu'), nazwa: tekst(s, 'na'), liczbaPozycji: 0,
        };
        wynik.dzialy.push(dzial);
        pozycja = null;
        break;
      }
      case 'POZYCJA': {
        const jm = pierwsze(s, 'jm') || [];
        const obmiar = liczba((pierwsze(s, 'ob') || [])[0]);
        const cena = liczba((pierwsze(s, 'cj') || [])[0]);
        pozycja = {
          lp: wynik.pozycje.length + 1,
          numer: tekst(s, 'nu'),
          dzial: dzial ? dzial.indeks : null,
          podstawa: podstawa(s),
          opis: tekst(s, 'na'),
          uwagi: tekst(s, 'uw'),
          jednostka: (jm[0] || '').trim(),
          obmiar,
          cena: cena || null,
          wartosc: cena && obmiar != null ? Math.round(cena * obmiar * 100) / 100 : null,
          przedmiar: [],
          liczbaNakladow: 0,
        };
        wynik.pozycje.push(pozycja);
        if (dzial) dzial.liczbaPozycji += 1;
        break;
      }
      case 'PRZEDMIAR': {
        if (!pozycja) { ostrzezenia.push('Sekcja [PRZEDMIAR] bez pozycji — pominięta.'); break; }
        for (const v of wszystkie(s, 'wo')) {
          pozycja.przedmiar.push({
            wynik: liczba(v[0]), krotnosc: liczba(v[1]),
            wyrazenie: (v[2] || '').trim(), opis: (v[3] || '').trim(),
          });
        }
        break;
      }
      case 'RMS': {
        if (pozycja) pozycja.liczbaNakladow += 1;
        break;
      }
      case 'RMS ZEST': {
        const ty = pierwsze(s, 'ty') || [];
        const jm = pierwsze(s, 'jm') || [];
        wynik.zasoby.push({
          typ: (ty[0] || '').trim(), pomocniczy: (ty[1] || '') === '1',
          nazwa: tekst(s, 'na'), indeks: tekst(s, 'id'),
          jednostka: (jm[0] || '').trim(),
          ilosc: liczba((pierwsze(s, 'il') || [])[0]),
          cena: liczba((pierwsze(s, 'ce') || [])[0]) || null,
        });
        break;
      }
      case 'NARZUTY NORMA': {
        const na = pierwsze(s, 'na') || [];
        const wa = pierwsze(s, 'wa') || [];
        wynik.narzuty.push({ nazwa: (na[0] || '').trim(), skrot: (na[1] || '').trim(), stawka: liczba(wa[0]) });
        break;
      }
      default:
        if (!znane.has(s.nazwa)) nieznane.set(s.nazwa, (nieznane.get(s.nazwa) || 0) + 1);
    }
  }
  for (const [nazwa, ile] of nieznane) ostrzezenia.push(`Nieznana sekcja [${nazwa}] (${ile}×) — pominięta w widoku.`);
  if (!wynik.pozycje.length) ostrzezenia.push('Plik nie zawiera żadnej pozycji.');
  return wynik;
}

/** Wiersze tabeli w kolejności pliku: działy przeplatane pozycjami. */
function wiersze(k) {
  const wgDzialu = new Map();
  for (const p of k.pozycje) {
    if (!wgDzialu.has(p.dzial)) wgDzialu.set(p.dzial, []);
    wgDzialu.get(p.dzial).push(p);
  }
  const out = (wgDzialu.get(null) || []).map((p) => ({ rodzaj: 'pozycja', pozycja: p }));
  for (const d of k.dzialy) {
    out.push({ rodzaj: 'dzial', dzial: d });
    for (const p of wgDzialu.get(d.indeks) || []) out.push({ rodzaj: 'pozycja', pozycja: p });
  }
  return out;
}

/** Liczniki i suma wartości pozycji, które mają cenę jednostkową. */
function podsumowanie(k) {
  const zCena = k.pozycje.filter((p) => p.wartosc != null);
  return {
    pozycje: k.pozycje.length,
    dzialy: k.dzialy.length,
    zasoby: k.zasoby.length,
    pozycjeZCena: zCena.length,
    sumaWartosci: zCena.length ? Math.round(zCena.reduce((a, p) => a + p.wartosc, 0) * 100) / 100 : null,
  };
}

return { dekoduj, sekcje, parsujAth, wiersze, podsumowanie };
})();
__m["\\packages\\parser-ath\\src\\eksport.js"] = (function () {
const { wiersze } = __m["\\packages\\parser-ath\\src\\parser.js"];
// Zamiana sparsowanego kosztorysu na arkusze do zapisu XLSX. Bez DOM i bez sieci.

const TYPY = { R: 'Robocizna', M: 'Materiały', S: 'Sprzęt' };

/** @returns {{nazwa:string, wiersze:any[][], szerokosci:number[]}[]} */
function arkuszeKosztorysu(k) {
  const maCeny = k.pozycje.some((p) => p.cena != null);
  const t = k.stronaTytulowa;
  const naglowki = ['Lp.', 'Podstawa', 'Opis', 'J.m.', 'Obmiar', ...(maCeny ? ['Cena jedn.', 'Wartość'] : [])];
  const pozycje = [naglowki.map((v) => ({ v, s: 1 }))];
  for (const w of wiersze(k)) {
    if (w.rodzaj === 'dzial') {
      pozycje.push([{ v: w.dzial.numer, s: 2 }, { v: '', s: 2 }, { v: w.dzial.nazwa, s: 2 }]);
    } else {
      const p = w.pozycja;
      pozycje.push([p.lp, p.podstawa.opis, p.opis, p.jednostka, p.obmiar,
        ...(maCeny ? [p.cena, p.wartosc] : [])]);
    }
  }
  const przedmiar = [['Lp.', 'Opis pozycji', 'Wyrażenie', 'Opis wyliczenia', 'Krotność', 'Wynik', 'J.m.'].map((v) => ({ v, s: 1 }))];
  for (const p of k.pozycje) {
    for (const w of p.przedmiar) {
      przedmiar.push([p.lp, p.opis, w.wyrazenie, w.opis, w.krotnosc, w.wynik, p.jednostka]);
    }
  }
  const zasoby = [['Typ', 'Nazwa', 'Indeks', 'J.m.', 'Ilość', 'Cena'].map((v) => ({ v, s: 1 }))];
  for (const z of k.zasoby) {
    zasoby.push([TYPY[z.typ] || z.typ, z.nazwa, z.indeks, z.jednostka, z.ilosc, z.cena]);
  }
  const info = [
    [{ v: 'Tytuł', s: 1 }, t.tytul], [{ v: 'Budowa', s: 1 }, t.budowa], [{ v: 'Adres budowy', s: 1 }, t.adresBudowy],
    [{ v: 'Inwestor', s: 1 }, t.inwestor], [{ v: 'Adres inwestora', s: 1 }, t.adresInwestora],
    [{ v: 'Branża', s: 1 }, t.branza], [{ v: 'Sporządził', s: 1 }, t.sporzadzil], [{ v: 'Data', s: 1 }, t.data],
    [{ v: 'Program', s: 1 }, [k.naglowek.program, k.naglowek.wersja].filter(Boolean).join(' ')],
    ...t.cpv.map((c) => [{ v: 'CPV', s: 1 }, [c.kod, c.opis].filter(Boolean).join(' ')]),
    ...k.narzuty.map((n) => [{ v: 'Narzut', s: 1 }, `${n.nazwa}${n.stawka != null ? ': ' + n.stawka + '%' : ''}`]),
  ].filter((w) => w[1]);
  const out = [{ nazwa: 'Pozycje', wiersze: pozycje, szerokosci: [7, 24, 80, 10, 12, ...(maCeny ? [12, 14] : [])] }];
  if (przedmiar.length > 1) out.push({ nazwa: 'Przedmiar', wiersze: przedmiar, szerokosci: [7, 60, 40, 24, 10, 12, 10] });
  if (zasoby.length > 1) out.push({ nazwa: 'Zestawienie RMS', wiersze: zasoby, szerokosci: [12, 60, 12, 10, 14, 12] });
  if (info.length) out.push({ nazwa: 'Strona tytułowa', wiersze: info, szerokosci: [18, 90] });
  return out;
}

return { arkuszeKosztorysu };
})();
__m["\\packages\\parser-ath\\src\\przyklad.js"] = (function () {

// Własny, fikcyjny plik przykładowy w układzie ATH (do przycisku „wczytaj przykład” i testów).
const PRZYKLAD_ATH = "[KOSZTORYS ATHENASOFT]\r\nwf=4\r\npr=PRZYKLAD\t1.0\r\nnan=Remont łazienki w mieszkaniu — plik przykładowy\r\nwan=PLN\r\n\r\n[STRONA TYT]\r\nna=PRZEDMIAR ROBÓT\r\nnb=Remont łazienki w mieszkaniu (dane fikcyjne)\r\nab=ul. Przykładowa 1, 00-001 Miasto\r\nni=Jan Przykładowy\r\nai=ul. Przykładowa 1, 00-001 Miasto\r\nbr=Budowlana\r\ndt=11.12.2026\r\ncpv=45453000-7\tRoboty remontowe i renowacyjne\r\n\r\n[RMS ZEST 1]\r\nty=R\r\nna=Robocizna\r\njm=r-g\t149\r\nce=0\r\nil=46.5\r\n\r\n[RMS ZEST 2]\r\nty=M\r\nna=Płytki ceramiczne ścienne 30x60 cm\r\njm=m2\t050\r\nce=0\r\nil=24.15\r\n\r\n[RMS ZEST 3]\r\nty=M\r\nna=Zaprawa klejowa elastyczna\r\njm=kg\t033\r\nce=0\r\nil=115\r\n\r\n[RMS ZEST 4]\r\nty=S\r\nna=Wiertarka udarowa\r\njm=m-g\t148\r\nce=0\r\nil=3.2\r\n\r\n[ELEMENT 1]\r\nnu=1\r\nna=Roboty rozbiórkowe\r\n\r\n[POZYCJA]\r\npd=\t\t\t\t\t\t0\r\nna=Skucie starych płytek ściennych\r\nuw=kalk. własna\r\nnu=1\r\nob=21\r\njm=m2\t050\r\ncj=0\r\n\r\n[PRZEDMIAR]\r\nwo=14.4\t1\t2*(1.8+2.2)*1.8\tściany do wysokości 1,8 m\r\nwo=6.6\t1\t2*(1.8+2.2)*0.9-0.6\tpas nad wanną, bez okna\r\n\r\n[POZYCJA]\r\npd=\t\t\t\t\t\t0\r\nna=Demontaż umywalki i miski ustępowej\r\nuw=kalk. własna\r\nnu=2\r\nob=2\r\njm=szt.\t020\r\ncj=0\r\n\r\n[PRZEDMIAR]\r\nwo=2\t1\t1+1\t\r\n\r\n[ELEMENT 1]\r\nnu=2\r\nna=Okładziny i podłogi\r\n\r\n[POZYCJA]\r\npd=\t\t\t\t\t\t0\r\nna=Gruntowanie ścian pod płytki\r\nuw=kalk. własna\r\nnu=3\r\nob=21\r\njm=m2\t050\r\ncj=0\r\n\r\n[PRZEDMIAR]\r\nwo=21\t1\t21\tjak w poz. 1\r\n\r\n[POZYCJA]\r\npd=\t\t\t\t\t\t0\r\nna=Licowanie ścian płytkami ceramicznymi 30x60 cm na klej\r\nuw=kalk. własna\r\nnu=4\r\nob=21\r\njm=m2\t050\r\ncj=0\r\n\r\n[PRZEDMIAR]\r\nwo=21\t1\t21\tjak w poz. 1\r\n\r\n[POZYCJA]\r\npd=\t\t\t\t\t\t0\r\nna=Posadzka z płytek gresowych 60x60 cm\r\nuw=kalk. własna\r\nnu=5\r\nob=3.96\r\njm=m2\t050\r\ncj=0\r\n\r\n[PRZEDMIAR]\r\nwo=3.96\t1\t1.8*2.2\t\r\n\r\n[ELEMENT 1]\r\nnu=3\r\nna=Biały montaż\r\n\r\n[POZYCJA]\r\npd=\t\t\t\t\t\t0\r\nna=Montaż umywalki z baterią\r\nuw=kalk. własna\r\nnu=6\r\nob=1\r\njm=kpl.\t090\r\ncj=0\r\n\r\n[POZYCJA]\r\npd=\t\t\t\t\t\t0\r\nna=Montaż miski ustępowej podwieszanej ze stelażem\r\nuw=kalk. własna\r\nnu=7\r\nob=1\r\njm=kpl.\t090\r\ncj=0\r\n\r\n";

return { PRZYKLAD_ATH };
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
__m["\\apps\\site\\src\\app.js"] = (function () {
const { parsujAth, wiersze, podsumowanie } = __m["\\packages\\parser-ath\\src\\parser.js"];
const { arkuszeKosztorysu } = __m["\\packages\\parser-ath\\src\\eksport.js"];
const { PRZYKLAD_ATH } = __m["\\packages\\parser-ath\\src\\przyklad.js"];
const { zapiszXlsx } = __m["\\packages\\xlsx-mini\\src\\xlsx.js"];
// Interfejs czytnika ATH. Plik jest czytany lokalnie przez FileReader/ArrayBuffer;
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
const fmt = (x, max = 4) => (x == null ? '' : x.toLocaleString('pl-PL', { maximumFractionDigits: max }));
const TYPY = { R: 'Robocizna', M: 'Materiały', S: 'Sprzęt' };
const odmiana = (n, [jedna, kilka, wiele]) => {
  const d = n % 10; const s = n % 100;
  return `${n} ${n === 1 ? jedna : d >= 2 && d <= 4 && !(s >= 12 && s <= 14) ? kilka : wiele}`;
};

const stan = { kosztorys: null, nazwaPliku: '' };

function pokazBlad(tresc) {
  const b = $('ath-blad');
  b.textContent = tresc;
  b.hidden = !tresc;
}

function wczytaj(wejscie, nazwa) {
  const t0 = performance.now();
  pokazBlad('');
  let k;
  try {
    k = parsujAth(wejscie);
  } catch (e) {
    pokazBlad(e.message + ' Sprawdź, czy to plik z rozszerzeniem .ath zapisany z programu kosztorysowego.');
    return;
  }
  stan.kosztorys = k;
  stan.nazwaPliku = nazwa;
  rysuj();
  document.body.classList.add('ma-plik');
  $('ath-wynik').hidden = false;
  $('ath-wynik').dataset.czasMs = String(Math.round(performance.now() - t0));
  $('ath-wynik').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function rysujTytul(k) {
  const t = k.stronaTytulowa;
  const box = $('ath-tytul');
  box.replaceChildren();
  box.append(el('h2', { text: t.tytul || k.naglowek.nazwa || stan.nazwaPliku }));
  const dl = el('dl');
  const para = (nazwa, wartosc) => { if (wartosc) dl.append(el('dt', { text: nazwa }), el('dd', { text: wartosc })); };
  para('Budowa', t.budowa); para('Adres budowy', t.adresBudowy);
  para('Inwestor', [t.inwestor, t.adresInwestora].filter(Boolean).join(', '));
  para('Branża', t.branza); para('Sporządził', t.sporzadzil); para('Data', t.data);
  para('Kody CPV', t.cpv.map((c) => [c.kod, c.opis].filter(Boolean).join(' ')).join('; '));
  para('Narzuty', k.narzuty.map((n) => `${n.nazwa}${n.stawka != null ? ' ' + fmt(n.stawka) + '%' : ''}`).join('; '));
  para('Program', [k.naglowek.program, k.naglowek.wersja].filter(Boolean).join(' '));
  para('Plik', stan.nazwaPliku);
  box.append(dl);
  const p = podsumowanie(k);
  const czesci = [odmiana(p.pozycje, ['pozycja', 'pozycje', 'pozycji'])];
  if (p.dzialy) czesci.push(odmiana(p.dzialy, ['dział', 'działy', 'działów']));
  if (p.zasoby) czesci.push(`zestawienie RMS: ${odmiana(p.zasoby, ['wiersz', 'wiersze', 'wierszy'])}`);
  if (p.sumaWartosci != null) czesci.push(`wartość pozycji z ceną: ${fmt(p.sumaWartosci, 2)} ${k.naglowek.waluta || ''}`.trim());
  else czesci.push('bez cen (przedmiar lub kosztorys nakładczy)');
  $('ath-liczniki').textContent = czesci.join(' · ');
  const o = $('ath-ostrzezenia');
  o.replaceChildren(...k.ostrzezenia.map((x) => el('li', { text: x })));
  o.hidden = !k.ostrzezenia.length;
}

function rysujPozycje(k) {
  const maCeny = k.pozycje.some((p) => p.cena != null);
  const naglowki = ['Lp.', 'Podstawa', 'Opis', 'J.m.', 'Obmiar', ...(maCeny ? ['Cena jedn.', 'Wartość'] : [])];
  const kolumny = naglowki.length;
  const thead = el('thead', {}, el('tr', {}, ...naglowki.map((n, i) => el('th', { text: n, class: i >= 4 ? 'num' : '', scope: 'col' }))));
  const tbody = el('tbody');
  for (const w of wiersze(k)) {
    if (w.rodzaj === 'dzial') {
      const d = w.dzial;
      tbody.append(el('tr', { class: 'dzial poziom-' + Math.min(d.poziom, 3) },
        el('th', { text: d.numer, scope: 'row' }), el('th', { colspan: String(kolumny - 1), text: d.nazwa })));
      continue;
    }
    const p = w.pozycja;
    const tr = el('tr', { class: 'pozycja' },
      el('td', { text: String(p.lp) }), el('td', { text: p.podstawa.opis }), el('td', { text: p.opis }),
      el('td', { text: p.jednostka }), el('td', { class: 'num', text: fmt(p.obmiar) }),
      ...(maCeny ? [el('td', { class: 'num', text: fmt(p.cena, 2) }), el('td', { class: 'num', text: fmt(p.wartosc, 2) })] : []));
    tr.dataset.szukaj = `${p.lp} ${p.podstawa.opis} ${p.opis} ${p.jednostka}`.toLowerCase();
    tbody.append(tr);
    if (p.przedmiar.length && !(p.przedmiar.length === 1 && String(p.przedmiar[0].wynik) === p.przedmiar[0].wyrazenie.replace(',', '.'))) {
      const lista = el('ul');
      for (const x of p.przedmiar) {
        lista.append(el('li', { text: `${x.opis ? x.opis + ': ' : ''}${x.wyrazenie} = ${fmt(x.wynik)}${x.krotnosc != null && x.krotnosc !== 1 ? ' × ' + fmt(x.krotnosc) : ''}` }));
      }
      tbody.append(el('tr', { class: 'przedmiar' }, el('td'), el('td', { colspan: String(kolumny - 1) }, lista)));
    }
  }
  $('ath-tabela').replaceChildren(thead, tbody);
}

function rysujZasoby(k) {
  const thead = el('thead', {}, el('tr', {}, ...['Typ', 'Nazwa', 'Indeks', 'J.m.', 'Ilość', 'Cena'].map((n, i) => el('th', { text: n, class: i >= 4 ? 'num' : '', scope: 'col' }))));
  const tbody = el('tbody');
  for (const z of k.zasoby) {
    tbody.append(el('tr', {}, el('td', { text: TYPY[z.typ] || z.typ }), el('td', { text: z.nazwa }), el('td', { text: z.indeks }),
      el('td', { text: z.jednostka }), el('td', { class: 'num', text: fmt(z.ilosc) }), el('td', { class: 'num', text: fmt(z.cena, 2) })));
  }
  $('ath-zasoby').replaceChildren(thead, tbody);
  $('ath-zakladka-zasoby').hidden = !k.zasoby.length;
}

function rysuj() {
  const k = stan.kosztorys;
  rysujTytul(k);
  rysujPozycje(k);
  rysujZasoby(k);
  $('ath-szukaj').value = '';
  zakladka('pozycje');
}

function zakladka(ktora) {
  const poz = ktora === 'pozycje';
  $('ath-panel-pozycje').hidden = !poz;
  $('ath-panel-zasoby').hidden = poz;
  $('ath-zakladka-pozycje').setAttribute('aria-pressed', String(poz));
  $('ath-zakladka-zasoby').setAttribute('aria-pressed', String(!poz));
}

function filtruj() {
  const q = $('ath-szukaj').value.trim().toLowerCase();
  let widoczne = 0;
  let ostatniaPozycjaWidoczna = true;
  for (const tr of $('ath-tabela').tBodies[0].rows) {
    if (tr.classList.contains('pozycja')) {
      ostatniaPozycjaWidoczna = !q || tr.dataset.szukaj.includes(q);
      tr.hidden = !ostatniaPozycjaWidoczna;
      if (ostatniaPozycjaWidoczna) widoczne += 1;
    } else if (tr.classList.contains('przedmiar')) {
      tr.hidden = !ostatniaPozycjaWidoczna;
    } else {
      tr.hidden = !!q;
    }
  }
  $('ath-znalezione').textContent = q ? `Znaleziono: ${widoczne}` : '';
}

function pobierzXlsx() {
  const bajty = zapiszXlsx(arkuszeKosztorysu(stan.kosztorys));
  const blob = new Blob([bajty], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const a = el('a', { href: URL.createObjectURL(blob), download: (stan.nazwaPliku.replace(/\.[^.]+$/, '') || 'kosztorys') + '.xlsx' });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

async function zPliku(plik) {
  if (!plik) return;
  if (plik.size > 50 * 1024 * 1024) { pokazBlad('Plik ma ponad 50 MB — to raczej nie jest kosztorys ATH.'); return; }
  wczytaj(new Uint8Array(await plik.arrayBuffer()), plik.name);
}

function start() {
  const strefa = $('ath-strefa');
  if (!strefa) return;
  const input = $('ath-plik');
  input.addEventListener('change', () => { zPliku(input.files[0]); input.value = ''; });
  strefa.addEventListener('click', (e) => { if (e.target.tagName !== 'BUTTON') input.click(); });
  strefa.addEventListener('keydown', (e) => { if (e.target === strefa && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); input.click(); } });
  for (const typ of ['dragenter', 'dragover']) {
    strefa.addEventListener(typ, (e) => { e.preventDefault(); strefa.classList.add('nad'); });
  }
  for (const typ of ['dragleave', 'drop']) {
    strefa.addEventListener(typ, (e) => { e.preventDefault(); strefa.classList.remove('nad'); });
  }
  strefa.addEventListener('drop', (e) => zPliku(e.dataTransfer.files[0]));
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());
  $('ath-przyklad').addEventListener('click', () => wczytaj(PRZYKLAD_ATH, 'przyklad-remont-lazienki.ath'));
  $('ath-xlsx').addEventListener('click', pobierzXlsx);
  $('ath-druk').addEventListener('click', () => window.print());
  $('ath-inny').addEventListener('click', () => input.click());
  $('ath-szukaj').addEventListener('input', filtruj);
  $('ath-zakladka-pozycje').addEventListener('click', () => zakladka('pozycje'));
  $('ath-zakladka-zasoby').addEventListener('click', () => zakladka('zasoby'));
  // Do testów automatycznych: wczytanie bajtów bez okna wyboru pliku.
  window.__czytnikAth = { wczytaj, stan };
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();

return {  };
})();
})();
