import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { jsPDF } from 'jspdf';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'public', 'downloads');
const TMP_DIR = '/tmp/zeno_media';
const SLIDES_DIR = path.join(TMP_DIR, 'slides');
const PDF_IMG_DIR = path.join(TMP_DIR, 'pdf_imgs');

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(SLIDES_DIR, { recursive: true });
fs.mkdirSync(PDF_IMG_DIR, { recursive: true });

const FONT_REG = '/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf';
const FONT_BOLD = '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf';
const LOGO_ZENO = path.join(ROOT, 'public/assets/aistudio/ZenoIconaGold_f2bce325.png');
const LOGO_KS = path.join(ROOT, 'public/assets/aistudio/KS_df37eb08.png');

const SECTIONS = [
  {
    num: '01',
    file: 'public/assets/aistudio/01_cf58aa59.png',
    orientation: 'wide',
    category: 'ACCESSO & INSTALLAZIONE DESKTOP',
    title: 'Accesso rapido Google Workspace & App PC',
    subtitle:
      'La familiarità operativa di Outlook collegata nativamente a Google Workspace Business Starter, senza cambiare abitudini.',
    highlights: [
      'Accesso rapido con gli account aziendali salvati e cambio utente immediato.',
      'Integrazione nativa di Mail, Calendar, Drive, Chat, Meet, Rubrica e Attività.',
      'Installabile su Windows e macOS come app desktop dedicata (PWA) dal browser.',
    ],
    duration: 5.5,
  },
  {
    num: '02',
    file: 'public/assets/aistudio/02_a74c1d6f.png',
    orientation: 'wide',
    category: 'POSTA ELETTRONICA',
    title: 'Client Mail stile Outlook con azioni integrate',
    subtitle:
      'Gestione completa delle email Gmail con layout multi-pannello, drag & drop .EML/.MSG e strumenti rapidi direttamente sopra ogni messaggio.',
    highlights: [
      'Filtri immediati (Da leggere, Allegati, Solo per me), vista Classica o Gmail e ricerca avanzata.',
      'Azioni rapide: Popup, Riassumi con Gemini, Stampa / Stampa PDF, Esporta .MSG e .EML.',
      'Flussi diretti: Crea Task, Fissa Meet, Estrai evento Calendar, Condividi in Threads, WhatsApp e Regole.',
    ],
    duration: 6.0,
  },
  {
    num: '03',
    file: 'public/assets/aistudio/03_0eac96ec.png',
    orientation: 'wide',
    category: 'RUBRICA & PRESENZA TEAM',
    title: 'Contatti, Directory aziendale e stato dal vivo',
    subtitle:
      'Rubrica personale e Directory Google Workspace unificate, con stato presenza in tempo reale dei colleghi e storico email.',
    highlights: [
      'Scheda contatto completa con email, telefono, ruolo aziendale e modifica/copia in un clic.',
      'Indicatore di stato dal vivo del team (Online, Occupato, Ferie, Malattia, Non collegato).',
      'Elenco immediato delle ultime email scambiate con il contatto selezionato.',
    ],
    duration: 5.5,
  },
  {
    num: '04',
    file: 'public/assets/aistudio/04_a5a6bebd.png',
    orientation: 'wide',
    category: 'PRODUTTIVITÀ & DOCUMENTI',
    title: 'Google Fogli ufficiale integrato & Mail Merge',
    subtitle:
      'Apri, modifica e condividi fogli di calcolo Google Sheets direttamente dentro Zeno con salvataggio automatico su Drive.',
    highlights: [
      'Editor ufficiale Google Sheets con modalità completa o compatta e creazione nuovi fogli.',
      'Funzione Mail Merge integrata per generare invii email personalizzati a partire da un foglio.',
      'Disponibile nello stesso modo per Google Drive, Google Docs e Note condivise.',
    ],
    duration: 5.5,
  },
  {
    num: '05',
    file: 'public/assets/aistudio/05_41ec8074.png',
    orientation: 'wide',
    category: 'INTELLIGENZA ARTIFICIALE',
    title: 'Gemini per Google Workspace integrato',
    subtitle:
      'Assistente AI collegato in modo controllato ai dati del tuo ambiente di lavoro: email, calendario, Drive, Docs, Fogli e attività.',
    highlights: [
      'Briefing esecutivo della giornata basato su email prioritarie, eventi e attività in scadenza.',
      'Analisi documenti da Google Drive, stesura bozze professionali e ordini del giorno.',
      'Traduzioni aziendali multilingua e formule pronte per Google Fogli, convertibili in email o note.',
    ],
    duration: 5.5,
  },
  {
    num: '06',
    file: 'public/assets/aistudio/06_94cf0bc0.png',
    orientation: 'wide',
    category: 'COLLABORAZIONE PRIVATA',
    title: 'Threads condivisi & commenti interni del team',
    subtitle:
      'Spazio privato per commentare tra colleghi una email ricevuta da un cliente senza continui inoltri esterni.',
    highlights: [
      'Il cliente resta fuori dalla conversazione interna: zero rischi di invii accidentali.',
      'Menzioni @collega, emoji, stato discussione Aperto / Risolto e sincronia in tempo reale.',
      'Quando il team è allineato, si risponde direttamente al cliente con un solo clic.',
    ],
    duration: 6.0,
  },
  {
    num: '07',
    file: 'public/assets/aistudio/07_a6dbf229.png',
    orientation: 'wide',
    category: 'SUPPORTO IT AZIENDALE',
    title: 'Assistenza & Gestione Ticket Helpdesk',
    subtitle:
      'Portale interno per aprire e seguire richieste verso helpdesk@gruppoks.it con allegati, priorità e tracciamento completo.',
    highlights: [
      'Apertura guidata ticket con categoria, priorità, screenshot incollati e file salvati su Drive.',
      'Workflow completo: Nuovi, In lavorazione, Chiusi, presa in carico operatore e notifiche.',
      'Vista dedicata per operatori Helpdesk, richiedenti e supervisione CED in sola lettura.',
    ],
    duration: 6.0,
  },
  {
    num: '08',
    file: 'public/assets/aistudio/08_37066ce9.png',
    orientation: 'tall',
    category: 'PERSONALIZZAZIONE VISIVA',
    title: '17 Temi interfaccia & Colori personalizzati',
    subtitle:
      'Adatta Zeno al tuo stile di lavoro scegliendo tra temi chiari, scuri o tecnici ad alto contrasto e palette personalizzabili.',
    highlights: [
      'Temi inclusi: Outlook Classico, Swiss Industrial, SAP Fiori, Apple Minimal, Windows 11, Officina Dark.',
      'Possibilità di personalizzare singolarmente sfondo app, riquadri, barre laterali, linee e colore d’accento.',
      'Profilo salvato automaticamente sul dispositivo e sincronizzato su Google Drive per il tuo account.',
    ],
    duration: 5.5,
  },
  {
    num: '09',
    file: 'public/assets/aistudio/09_2e837311.png',
    orientation: 'tall',
    category: 'SPAZIO DI LAVORO SU MISURA',
    title: 'Sfondi ambientali & Proporzioni riquadri',
    subtitle:
      'Scegli uno sfondo ambientale o una tua immagine e regola al millimetro la larghezza di ogni colonna dell’interfaccia.',
    highlights: [
      'Sfondi ambientali predefiniti (Aurora Boreale, Carta Tecnica, Luce Zeno) o immagini personali.',
      'Regolazione diretta tramite cursori o trascinamento dei bordi tra i pannelli in Mail e Chat.',
      'Impostazione indipendente di barra moduli, cartelle, elenco email e colonna chat.',
    ],
    duration: 5.0,
  },
  {
    num: '10',
    file: 'public/assets/aistudio/10_8b883260.png',
    orientation: 'tall',
    category: 'SICUREZZA & ACCESSIBILITÀ',
    title: 'Logout automatico & Dimensione testo dal vivo',
    subtitle:
      'Controllo preciso sulla sicurezza della sessione inattiva e sulla leggibilità di menu, elenchi email e messaggi.',
    highlights: [
      'Timer personalizzabile "Segna email letta" e scelta della vista Mail predefinita.',
      'Logout automatico per inattività regolabile da 30 a 150 minuti per postazioni condivise.',
      'Scala testo dal 90% al 145% con anteprima in tempo reale su tutta l’applicazione.',
    ],
    duration: 5.0,
  },
  {
    num: '11',
    file: 'public/assets/aistudio/11_f5518845.png',
    orientation: 'tall',
    category: 'LAYOUT POSTA & TIPOGRAFIA',
    title: 'Font ad alta leggibilità, Conversazioni & Lettura',
    subtitle:
      'Configura il carattere tipografico preferito e il comportamento di lettura esattamente come in Outlook desktop.',
    highlights: [
      '18 font selezionabili tra cui Atkinson Hyperlegible, Inter, IBM Plex Sans e JetBrains Mono.',
      'Modalità conversazioni raggruppate o messaggi singoli, con ordine cronologico personalizzabile.',
      'Posizione flessibile del riquadro di lettura: a destra, in basso oppure nascosto.',
    ],
    duration: 5.0,
  },
  {
    num: '12',
    file: 'public/assets/aistudio/12_b5cf9e5b.png',
    orientation: 'tall',
    category: 'IDENTITÀ, AVVISI & ASSENZE',
    title: 'Firma HTML, Notifiche desktop & Risponditore Ferie',
    subtitle:
      'Gestisci firma aziendale con logo, avvisi nativi Windows/macOS e risposta automatica collegata allo stato presenza.',
    highlights: [
      'Editor firma aziendale con formattazione, link e logo ridimensionabile (S / M / L).',
      'Notifiche desktop native e badge contatore sull’icona per nuove email e messaggi Chat.',
      'Risponditore automatico Gmail: quando attivo imposta in automatico lo stato su Ferie o Malattia.',
    ],
    duration: 5.5,
  },
];

const EXTRA_MODULES = [
  {
    name: 'Calendar & La mia giornata',
    desc: 'Agenda settimanale/giornaliera con creazione eventi, estrazione automatica date dalle email e pannello rapido "La mia giornata" sempre accessibile in alto.',
  },
  {
    name: 'Google Chat & Google Meet',
    desc: 'Spazi e messaggi diretti di Google Chat con stato presenza dei colleghi; avvio immediato di stanze Google Meet dalla barra laterale o da una email.',
  },
  {
    name: 'Google Drive, Docs & Note condivise',
    desc: 'Esplorazione e allegati diretti da Google Drive, editor Google Docs integrato e bacheca Note a colori condivisibili con i colleghi in tempo reale.',
  },
  {
    name: 'Gruppi Google & Attività (Tasks)',
    desc: 'Consultazione dei gruppi aziendali e gestione delle liste Google Tasks con trasformazione immediata di qualsiasi email in attività tracciata.',
  },
  {
    name: 'Regole email automatiche',
    desc: 'Motore regole per filtrare e organizzare automaticamente la posta in arrivo (etichette, archiviazione, evidenziazione) come in Outlook.',
  },
  {
    name: 'Archivio locale .PST & File .EML/.MSG',
    desc: 'Apertura diretta in locale degli archivi storici Outlook (.PST) senza caricarli sul cloud, più anteprima ed esportazione di singoli messaggi .EML e .MSG.',
  },
  {
    name: 'Ponte WhatsApp aziendale',
    desc: 'Sezione dedicata e invio rapido del contenuto o di un riepilogo email verso WhatsApp per velocizzare le comunicazioni operative urgenti.',
  },
  {
    name: 'Stato Presenza & Avvisi in tempo reale',
    desc: 'Menu di stato rapido in testata (Online, Occupato, Ferie, Malattia, In riunione automatica da Calendar) visibile a tutto il dominio aziendale.',
  },
];

function run(cmd, args) {
  execFileSync(cmd, args, { stdio: 'inherit' });
}

console.log('1) Preparing stripped & optimized images for PDF...');
const pdfImages = [];
for (const sec of SECTIONS) {
  const srcPath = path.join(ROOT, sec.file);
  const jpgPath = path.join(PDF_IMG_DIR, `${sec.num}.jpg`);
  // Flatten alpha onto crisp white, strip bad iCCP profile, preserve full legibility with high quality
  run('convert', [
    srcPath,
    '-strip',
    '-background',
    '#FFFFFF',
    '-alpha',
    'remove',
    '-alpha',
    'off',
    '-resize',
    '2200x1500>',
    '-quality',
    '90',
    jpgPath,
  ]);
  const ident = execFileSync('identify', ['-format', '%w %h', jpgPath], { encoding: 'utf8' })
    .trim()
    .split(' ')
    .map(Number);
  pdfImages.push({
    ...sec,
    jpgPath,
    width: ident[0],
    height: ident[1],
  });
}

// Strip logos too for clean PDF embedding
const logoZenoClean = path.join(PDF_IMG_DIR, 'logo_zeno.png');
const logoKsClean = path.join(PDF_IMG_DIR, 'logo_ks.png');
run('convert', [LOGO_ZENO, '-strip', '-resize', '256x256', logoZenoClean]);
run('convert', [LOGO_KS, '-strip', '-resize', '256x256', logoKsClean]);

console.log('2) Building Zeno_Mail_Guida_Funzionalita.pdf...');
{
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const regB64 = fs.readFileSync(FONT_REG).toString('base64');
  const boldB64 = fs.readFileSync(FONT_BOLD).toString('base64');
  doc.addFileToVFS('NotoSans-Regular.ttf', regB64);
  doc.addFont('NotoSans-Regular.ttf', 'NotoSans', 'normal');
  doc.addFileToVFS('NotoSans-Bold.ttf', boldB64);
  doc.addFont('NotoSans-Bold.ttf', 'NotoSans', 'bold');

  const W = 297;
  const H = 210;
  const BG = [244, 243, 239]; // #F4F3EF
  const CARD = [252, 251, 249]; // #FCFBF9
  const BORDER = [216, 212, 202]; // #D8D4CA
  const DARK = [24, 34, 48]; // #182230
  const MUTED = [82, 96, 113]; // #526071
  const ACCENT = [234, 88, 12]; // #EA580C

  const drawPageChrome = (pageNum, totalPages, headerTag) => {
    doc.setFillColor(...BG);
    doc.rect(0, 0, W, H, 'F');
    // Top orange hairline
    doc.setFillColor(...ACCENT);
    doc.rect(0, 0, W, 1.4, 'F');
    // Footer
    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.25);
    doc.line(14, H - 10, W - 14, H - 10);
    doc.setFont('NotoSans', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    doc.text('Zeno Mail · Guida illustrata alle funzionalità · Gruppo KS', 14, H - 5.2);
    if (headerTag) {
      doc.text(headerTag, W / 2, H - 5.2, { align: 'center' });
    }
    doc.text(`Pagina ${pageNum} di ${totalPages}`, W - 14, H - 5.2, { align: 'right' });
  };

  const totalPages = 15;

  // --- PAGE 1: COVER ---
  drawPageChrome(1, totalPages, 'Edizione aziendale Google Workspace');
  doc.setFillColor(...CARD);
  doc.setDrawColor(...BORDER);
  doc.setLineWidth(0.4);
  doc.roundedRect(14, 14, W - 28, H - 30, 4, 4, 'FD');

  // Logos
  const zenoData = 'data:image/png;base64,' + fs.readFileSync(logoZenoClean).toString('base64');
  const ksData = 'data:image/png;base64,' + fs.readFileSync(logoKsClean).toString('base64');
  doc.addImage(zenoData, 'PNG', 26, 26, 22, 22);
  doc.addImage(ksData, 'PNG', 53, 26, 22, 22);

  doc.setFont('NotoSans', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(...ACCENT);
  doc.text('ZENO MAIL · GOOGLE WORKSPACE DESKTOP CLIENT', 26, 60);

  doc.setFont('NotoSans', 'bold');
  doc.setFontSize(28);
  doc.setTextColor(...DARK);
  doc.text('Guida completa alle funzionalità', 26, 73);

  doc.setFont('NotoSans', 'normal');
  doc.setFontSize(12.5);
  doc.setTextColor(...MUTED);
  const coverIntro = doc.splitTextToSize(
    'La familiarità operativa di Outlook collegata nativamente a Google Workspace Business Starter: posta elettronica, calendario, rubrica, Drive, Fogli, Docs, Chat, Meet, Threads privati del team, Helpdesk interno, Gemini AI, archivi .PST e ponte WhatsApp in un’unica app web e desktop.',
    145
  );
  doc.text(coverIntro, 26, 84);

  // Mini preview of screenshot 02 on cover right side
  const coverShot = 'data:image/jpeg;base64,' + fs.readFileSync(pdfImages[1].jpgPath).toString('base64');
  doc.setDrawColor(...BORDER);
  doc.setLineWidth(0.5);
  doc.roundedRect(178, 30, 93, 56, 2, 2, 'S');
  doc.addImage(coverShot, 'JPEG', 178.4, 30.4, 92.2, 55.2);

  // Index grid (01-12)
  doc.setFont('NotoSans', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(...DARK);
  doc.text('Indice illustrato delle schede (01 — 12)', 26, 118);
  doc.setDrawColor(...BORDER);
  doc.line(26, 121, W - 26, 121);

  const colWidth = 80;
  SECTIONS.forEach((sec, idx) => {
    const col = Math.floor(idx / 4);
    const row = idx % 4;
    const x = 26 + col * (colWidth + 6);
    const y = 129 + row * 14.5;
    doc.setFillColor(255, 247, 237);
    doc.setDrawColor(253, 186, 116);
    doc.roundedRect(x, y - 4.2, 8.5, 5.8, 1, 1, 'FD');
    doc.setFont('NotoSans', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(...ACCENT);
    doc.text(sec.num, x + 4.25, y, { align: 'center' });

    doc.setFont('NotoSans', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(...DARK);
    const titleShort = doc.splitTextToSize(sec.title, colWidth - 11);
    doc.text(titleShort[0], x + 10.5, y - 0.5);
    doc.setFont('NotoSans', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(...MUTED);
    doc.text(sec.category, x + 10.5, y + 3.6);
  });

  // --- PAGE 2: FULL WORKSPACE MAP ---
  doc.addPage();
  drawPageChrome(2, totalPages, 'Architettura & Moduli Zeno Mail');

  doc.setFont('NotoSans', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(...ACCENT);
  doc.text('PANORAMICA COMPLETA', 14, 15);
  doc.setFontSize(19);
  doc.setTextColor(...DARK);
  doc.text('Tutti i moduli integrati in Zeno Mail', 14, 23);
  doc.setFont('NotoSans', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(...MUTED);
  doc.text(
    'Oltre alle schermate illustrate nelle schede 01–12, la barra laterale mette a disposizione l’intero ecosistema Workspace e strumenti aziendali dedicati.',
    14,
    29.5
  );

  EXTRA_MODULES.forEach((mod, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const cw = (W - 28 - 8) / 2;
    const ch = 35;
    const x = 14 + col * (cw + 8);
    const y = 36 + row * (ch + 5);

    doc.setFillColor(...CARD);
    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.35);
    doc.roundedRect(x, y, cw, ch, 2.5, 2.5, 'FD');

    // Orange left accent bar
    doc.setFillColor(...ACCENT);
    doc.rect(x + 0.3, y + 4, 1.3, ch - 8, 'F');

    doc.setFont('NotoSans', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...DARK);
    doc.text(mod.name, x + 6, y + 9.5);

    doc.setFont('NotoSans', 'normal');
    doc.setFontSize(9.2);
    doc.setTextColor(...MUTED);
    const lines = doc.splitTextToSize(mod.desc, cw - 11);
    doc.text(lines, x + 6, y + 16.5);
  });

  // --- PAGES 3..14: SCREENSHOTS 01..12 ---
  pdfImages.forEach((sec, idx) => {
    const pageNum = idx + 3;
    doc.addPage();
    drawPageChrome(pageNum, totalPages, `Scheda ${sec.num} · ${sec.category}`);

    const imgData = 'data:image/jpeg;base64,' + fs.readFileSync(sec.jpgPath).toString('base64');

    if (sec.orientation === 'wide') {
      // Top structured header + full-width large screenshot card below
      doc.setFillColor(...CARD);
      doc.setDrawColor(...BORDER);
      doc.setLineWidth(0.35);
      doc.roundedRect(14, 10, W - 28, 36, 2.5, 2.5, 'FD');

      // Step badge
      doc.setFillColor(...ACCENT);
      doc.roundedRect(18, 14.5, 11, 7, 1.5, 1.5, 'F');
      doc.setFont('NotoSans', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(255, 255, 255);
      doc.text(sec.num, 23.5, 19.3, { align: 'center' });

      doc.setFont('NotoSans', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(...ACCENT);
      doc.text(sec.category, 32, 19.2);

      doc.setFont('NotoSans', 'bold');
      doc.setFontSize(15);
      doc.setTextColor(...DARK);
      doc.text(sec.title, 18, 28);

      doc.setFont('NotoSans', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(...MUTED);
      const subLines = doc.splitTextToSize(sec.subtitle, 128);
      doc.text(subLines, 18, 34);

      // Right column highlights in top header
      let hy = 15.5;
      for (const bullet of sec.highlights) {
        doc.setFillColor(...ACCENT);
        doc.circle(152, hy - 1.1, 0.9, 'F');
        doc.setFont('NotoSans', 'normal');
        doc.setFontSize(8.2);
        doc.setTextColor(...DARK);
        const blines = doc.splitTextToSize(bullet, W - 170);
        doc.text(blines, 155, hy);
        hy += blines.length * 3.9 + 1.8;
      }

      // Large crisp image stage
      const boxX = 14;
      const boxY = 50;
      const boxW = W - 28;
      const boxH = H - 64;
      const ratio = Math.min(boxW / sec.width, boxH / sec.height);
      const drawW = sec.width * ratio;
      const drawH = sec.height * ratio;
      const drawX = boxX + (boxW - drawW) / 2;
      const drawY = boxY + (boxH - drawH) / 2;

      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(...BORDER);
      doc.setLineWidth(0.45);
      doc.roundedRect(drawX - 1, drawY - 1, drawW + 2, drawH + 2, 2, 2, 'FD');
      doc.addImage(imgData, 'JPEG', drawX, drawY, drawW, drawH);
    } else {
      // Side-by-side layout for taller Settings screenshots (08..12)
      const leftW = 104;
      doc.setFillColor(...CARD);
      doc.setDrawColor(...BORDER);
      doc.setLineWidth(0.35);
      doc.roundedRect(14, 12, leftW, H - 27, 3, 3, 'FD');

      doc.setFillColor(...ACCENT);
      doc.roundedRect(20, 19, 13, 8, 1.5, 1.5, 'F');
      doc.setFont('NotoSans', 'bold');
      doc.setFontSize(11);
      doc.setTextColor(255, 255, 255);
      doc.text(sec.num, 26.5, 24.5, { align: 'center' });

      doc.setFont('NotoSans', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(...ACCENT);
      doc.text(sec.category, 36, 24.3);

      doc.setFont('NotoSans', 'bold');
      doc.setFontSize(16.5);
      doc.setTextColor(...DARK);
      const titleLines = doc.splitTextToSize(sec.title, leftW - 12);
      doc.text(titleLines, 20, 36);

      let curY = 36 + titleLines.length * 7 + 3;
      doc.setFont('NotoSans', 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor(...MUTED);
      const subLines = doc.splitTextToSize(sec.subtitle, leftW - 12);
      doc.text(subLines, 20, curY);

      curY += subLines.length * 4.5 + 7;
      doc.setDrawColor(...BORDER);
      doc.line(20, curY, 14 + leftW - 6, curY);
      curY += 7;

      doc.setFont('NotoSans', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(...DARK);
      doc.text('Funzionalità principali', 20, curY);
      curY += 6;

      for (const bullet of sec.highlights) {
        doc.setFillColor(...ACCENT);
        doc.circle(21.5, curY - 1.1, 1.0, 'F');
        doc.setFont('NotoSans', 'normal');
        doc.setFontSize(9);
        doc.setTextColor(...DARK);
        const blines = doc.splitTextToSize(bullet, leftW - 19);
        doc.text(blines, 25.5, curY);
        curY += blines.length * 4.4 + 4.5;
      }

      // Image on right side
      const boxX = 14 + leftW + 8;
      const boxY = 12;
      const boxW = W - 14 - boxX;
      const boxH = H - 27;
      const ratio = Math.min(boxW / sec.width, boxH / sec.height);
      const drawW = sec.width * ratio;
      const drawH = sec.height * ratio;
      const drawX = boxX + (boxW - drawW) / 2;
      const drawY = boxY + (boxH - drawH) / 2;

      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(...BORDER);
      doc.setLineWidth(0.45);
      doc.roundedRect(drawX - 1, drawY - 1, drawW + 2, drawH + 2, 2, 2, 'FD');
      doc.addImage(imgData, 'JPEG', drawX, drawY, drawW, drawH);
    }
  });

  // --- PAGE 15: CLOSING / WORKFLOW TIPS ---
  doc.addPage();
  drawPageChrome(15, totalPages, 'Guida operativa rapida · Gruppo KS');

  doc.setFillColor(...CARD);
  doc.setDrawColor(...BORDER);
  doc.setLineWidth(0.4);
  doc.roundedRect(14, 14, W - 28, H - 30, 4, 4, 'FD');

  doc.addImage(zenoData, 'PNG', 26, 24, 18, 18);
  doc.setFont('NotoSans', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(...ACCENT);
  doc.text('AVVIO RAPIDO PER I TEAM', 50, 31);
  doc.setFontSize(20);
  doc.setTextColor(...DARK);
  doc.text('Come iniziare subito con Zeno Mail', 50, 39);

  const tips = [
    {
      n: '1',
      t: 'Accedi con il tuo account Google Workspace aziendale',
      d: 'Alla prima apertura autorizza i permessi Workspace (Mail, Calendar, Drive, Chat, Meet, Rubrica e Attività). Da quel momento l’accesso rapido mantiene il profilo pronto sul tuo computer.',
    },
    {
      n: '2',
      t: 'Installa Zeno come app desktop su Windows o macOS',
      d: 'Dalla barra degli indirizzi di Chrome o Edge clicca l’icona "Installa": avrai Zeno nella barra applicazioni/Dock come programma indipendente con notifiche native e badge.',
    },
    {
      n: '3',
      t: 'Collabora senza inoltri con Threads e Assistenza',
      d: 'Usa "Condividi in Threads" sulle email dei clienti per discutere internamente con i colleghi in privato, e usa "Assistenza" per aprire richieste IT verso helpdesk@gruppoks.it.',
    },
    {
      n: '4',
      t: 'Personalizza layout, firma aziendale e ferie',
      d: 'Nelle Impostazioni scegli tema, font, disposizione del riquadro lettura (stile Outlook), salva la firma aziendale con logo e imposta il risponditore automatico per sincronizzare lo stato Ferie/Malattia.',
    },
  ];

  tips.forEach((tip, i) => {
    const y = 55 + i * 31;
    doc.setFillColor(255, 247, 237);
    doc.setDrawColor(253, 186, 116);
    doc.roundedRect(26, y, W - 52, 25, 2.5, 2.5, 'FD');

    doc.setFillColor(...ACCENT);
    doc.circle(36, y + 12.5, 5.2, 'F');
    doc.setFont('NotoSans', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(255, 255, 255);
    doc.text(tip.n, 36, y + 14.1, { align: 'center' });

    doc.setFont('NotoSans', 'bold');
    doc.setFontSize(11.5);
    doc.setTextColor(...DARK);
    doc.text(tip.t, 47, y + 9.5);

    doc.setFont('NotoSans', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(...MUTED);
    const tlines = doc.splitTextToSize(tip.d, W - 82);
    doc.text(tlines, 47, y + 16);
  });

  const pdfOut = path.join(OUT_DIR, 'Zeno_Mail_Guida_Funzionalita.pdf');
  fs.writeFileSync(pdfOut, Buffer.from(doc.output('arraybuffer')));
  console.log('PDF written:', pdfOut, fs.statSync(pdfOut).size, 'bytes');
}

console.log('3) Rendering 1920x1080 HD slides for MP4 presentation...');

function makeTextBoxPng(outPng, text, { width, font, pointSize, color, lineSpacing = 6 }) {
  run('convert', [
    '-background',
    'none',
    '-fill',
    color,
    '-font',
    font,
    '-pointsize',
    String(pointSize),
    '-interline-spacing',
    String(lineSpacing),
    '-size',
    `${width}x`,
    `caption:${text}`,
    outPng,
  ]);
}

const slideFiles = [];

// Slide 00: Intro (4.0s)
{
  const s0 = path.join(SLIDES_DIR, 'slide_00.png');
  const tTitle = path.join(TMP_DIR, 's0_title.png');
  const tSub = path.join(TMP_DIR, 's0_sub.png');
  const tTag = path.join(TMP_DIR, 's0_tag.png');
  makeTextBoxPng(tTag, 'ZENO MAIL  ·  GOOGLE WORKSPACE DESKTOP CLIENT', {
    width: 1100,
    font: FONT_BOLD,
    pointSize: 22,
    color: '#EA580C',
  });
  makeTextBoxPng(tTitle, 'La familiarità di Outlook,\ncollegata nativamente a Google Workspace.', {
    width: 1200,
    font: FONT_BOLD,
    pointSize: 54,
    color: '#182230',
    lineSpacing: 12,
  });
  makeTextBoxPng(
    tSub,
    'Posta, Calendar, Drive, Fogli, Docs, Note, Threads, Chat, Meet, Assistenza, Gemini AI, archivi .PST e WhatsApp in un’unica piattaforma per i team Gruppo KS.',
    {
      width: 1140,
      font: FONT_REG,
      pointSize: 28,
      color: '#526071',
      lineSpacing: 10,
    }
  );

  run('convert', [
    '-size',
    '1920x1080',
    'xc:#F4F3EF',
    '-fill',
    '#EA580C',
    '-draw',
    'rectangle 0,0 1920,8',
    '-fill',
    '#FCFBF9',
    '-stroke',
    '#D8D4CA',
    '-strokewidth',
    '2',
    '-draw',
    'roundrectangle 110,96 1810,984 22,22',
    logoZenoClean,
    '-geometry',
    '136x136+190+180',
    '-composite',
    logoKsClean,
    '-geometry',
    '136x136+354+180',
    '-composite',
    tTag,
    '-geometry',
    '+190+360',
    '-composite',
    tTitle,
    '-geometry',
    '+190+415',
    '-composite',
    tSub,
    '-geometry',
    '+190+605',
    '-composite',
    '-fill',
    '#EA580C',
    '-stroke',
    'none',
    '-draw',
    'roundrectangle 190,775 490,830 10,10',
    '-font',
    FONT_BOLD,
    '-pointsize',
    '22',
    '-fill',
    '#FFFFFF',
    '-annotate',
    '+222+811',
    'Tour guidato · 12 schermate',
    s0,
  ]);
  slideFiles.push({ file: s0, duration: 4.2 });
}

// Slides 01..12
for (let i = 0; i < pdfImages.length; i++) {
  const sec = pdfImages[i];
  const outSlide = path.join(SLIDES_DIR, `slide_${sec.num}.png`);
  const framedShot = path.join(TMP_DIR, `framed_${sec.num}.png`);
  const tTitle = path.join(TMP_DIR, `title_${sec.num}.png`);
  const tSub = path.join(TMP_DIR, `sub_${sec.num}.png`);
  const tCat = path.join(TMP_DIR, `cat_${sec.num}.png`);

  const progressW = Math.round(((i + 1) / pdfImages.length) * 1920);

  if (sec.orientation === 'wide') {
    // Top clean bar + centered crisp screenshot below (1780 x 775 stage)
    run('convert', [
      sec.jpgPath,
      '-resize',
      '1760x770',
      '-bordercolor',
      '#D8D4CA',
      '-border',
      '2',
      framedShot,
    ]);
    const shotDims = execFileSync('identify', ['-format', '%w %h', framedShot], {
      encoding: 'utf8',
    })
      .trim()
      .split(' ')
      .map(Number);
    const sx = Math.round((1920 - shotDims[0]) / 2);
    const sy = Math.round(240 + (800 - shotDims[1]) / 2);

    makeTextBoxPng(tCat, `${sec.category}`, {
      width: 900,
      font: FONT_BOLD,
      pointSize: 18,
      color: '#EA580C',
    });
    makeTextBoxPng(tTitle, sec.title, {
      width: 1120,
      font: FONT_BOLD,
      pointSize: 38,
      color: '#182230',
    });
    makeTextBoxPng(tSub, sec.subtitle, {
      width: 1450,
      font: FONT_REG,
      pointSize: 22,
      color: '#526071',
      lineSpacing: 5,
    });

    run('convert', [
      '-size',
      '1920x1080',
      'xc:#F4F3EF',
      '-fill',
      '#FCFBF9',
      '-stroke',
      '#D8D4CA',
      '-strokewidth',
      '2',
      '-draw',
      'rectangle 0,0 1920,214',
      '-fill',
      '#EA580C',
      '-stroke',
      'none',
      '-draw',
      'roundrectangle 80,34 156,82 10,10',
      '-font',
      FONT_BOLD,
      '-pointsize',
      '26',
      '-fill',
      '#FFFFFF',
      '-annotate',
      '+101+67',
      sec.num,
      tCat,
      '-geometry',
      '+174+46',
      '-composite',
      tTitle,
      '-geometry',
      '+80+94',
      '-composite',
      tSub,
      '-geometry',
      '+80+150',
      '-composite',
      '-font',
      FONT_BOLD,
      '-pointsize',
      '18',
      '-fill',
      '#64748B',
      '-annotate',
      '+1770+66',
      `${sec.num} / 12`,
      framedShot,
      '-geometry',
      `+${sx}+${sy}`,
      '-composite',
      '-fill',
      '#E2DFD7',
      '-draw',
      'rectangle 0,1072 1920,1080',
      '-fill',
      '#EA580C',
      '-draw',
      `rectangle 0,1072 ${progressW},1080`,
      outSlide,
    ]);
  } else {
    // Side-by-side layout for taller Settings panels (left info card 760px, right screenshot stage 1020x920)
    run('convert', [
      sec.jpgPath,
      '-resize',
      '1010x920',
      '-bordercolor',
      '#D8D4CA',
      '-border',
      '2',
      framedShot,
    ]);
    const shotDims = execFileSync('identify', ['-format', '%w %h', framedShot], {
      encoding: 'utf8',
    })
      .trim()
      .split(' ')
      .map(Number);
    const sx = Math.round(860 + (980 - shotDims[0]) / 2);
    const sy = Math.round(64 + (940 - shotDims[1]) / 2);

    makeTextBoxPng(tCat, sec.category, {
      width: 560,
      font: FONT_BOLD,
      pointSize: 19,
      color: '#EA580C',
    });
    makeTextBoxPng(tTitle, sec.title, {
      width: 660,
      font: FONT_BOLD,
      pointSize: 40,
      color: '#182230',
      lineSpacing: 8,
    });
    makeTextBoxPng(tSub, sec.subtitle, {
      width: 660,
      font: FONT_REG,
      pointSize: 23,
      color: '#526071',
      lineSpacing: 7,
    });

    const bulletsText = sec.highlights.map((b) => `•  ${b}`).join('\n\n');
    const tBul = path.join(TMP_DIR, `bul_${sec.num}.png`);
    makeTextBoxPng(tBul, bulletsText, {
      width: 650,
      font: FONT_REG,
      pointSize: 21,
      color: '#1E293B',
      lineSpacing: 7,
    });

    run('convert', [
      '-size',
      '1920x1080',
      'xc:#F4F3EF',
      '-fill',
      '#FCFBF9',
      '-stroke',
      '#D8D4CA',
      '-strokewidth',
      '2',
      '-draw',
      'roundrectangle 64,64 810,1004 20,20',
      '-fill',
      '#EA580C',
      '-stroke',
      'none',
      '-draw',
      'roundrectangle 110,114 190,164 10,10',
      '-font',
      FONT_BOLD,
      '-pointsize',
      '27',
      '-fill',
      '#FFFFFF',
      '-annotate',
      '+133+149',
      sec.num,
      tCat,
      '-geometry',
      '+208+126',
      '-composite',
      tTitle,
      '-geometry',
      '+110+205',
      '-composite',
      tSub,
      '-geometry',
      '+110+355',
      '-composite',
      '-fill',
      '#D8D4CA',
      '-draw',
      'rectangle 110,505 760,507',
      tBul,
      '-geometry',
      '+110+540',
      '-composite',
      '-font',
      FONT_BOLD,
      '-pointsize',
      '18',
      '-fill',
      '#64748B',
      '-annotate',
      '+705+148',
      `${sec.num} / 12`,
      framedShot,
      '-geometry',
      `+${sx}+${sy}`,
      '-composite',
      '-fill',
      '#E2DFD7',
      '-draw',
      'rectangle 0,1072 1920,1080',
      '-fill',
      '#EA580C',
      '-draw',
      `rectangle 0,1072 ${progressW},1080`,
      outSlide,
    ]);
  }
  slideFiles.push({ file: outSlide, duration: sec.duration });
}

// Slide 13: Outro (4.8s)
{
  const sEnd = path.join(SLIDES_DIR, 'slide_13_outro.png');
  const tTitle = path.join(TMP_DIR, 'end_title.png');
  const tList = path.join(TMP_DIR, 'end_list.png');
  makeTextBoxPng(tTitle, 'Un unico spazio di lavoro completo per tutto il team', {
    width: 1400,
    font: FONT_BOLD,
    pointSize: 44,
    color: '#182230',
    lineSpacing: 10,
  });
  makeTextBoxPng(
    tList,
    'Posta stile Outlook   ·   Calendar & La mia giornata   ·   Contatti & Presenza   ·   Google Drive, Fogli & Docs\nNote condivise   ·   Threads privati   ·   Google Chat & Meet   ·   Assistenza IT   ·   Gemini AI\nRegole automatiche   ·   Archivio locale .PST   ·   Ponte WhatsApp',
    {
      width: 1480,
      font: FONT_REG,
      pointSize: 26,
      color: '#475569',
      lineSpacing: 14,
    }
  );
  run('convert', [
    '-size',
    '1920x1080',
    'xc:#F4F3EF',
    '-fill',
    '#EA580C',
    '-draw',
    'rectangle 0,0 1920,8',
    '-fill',
    '#FCFBF9',
    '-stroke',
    '#D8D4CA',
    '-strokewidth',
    '2',
    '-draw',
    'roundrectangle 110,96 1810,984 22,22',
    logoZenoClean,
    '-geometry',
    '120x120+190+180',
    '-composite',
    logoKsClean,
    '-geometry',
    '120x120+334+180',
    '-composite',
    '-font',
    FONT_BOLD,
    '-pointsize',
    '24',
    '-fill',
    '#EA580C',
    '-annotate',
    '+190+360',
    'ZENO MAIL · GRUPPO KS',
    tTitle,
    '-geometry',
    '+190+400',
    '-composite',
    tList,
    '-geometry',
    '+190+560',
    '-composite',
    '-font',
    FONT_REG,
    '-pointsize',
    '22',
    '-fill',
    '#64748B',
    '-annotate',
    '+190+870',
    'Utilizzabile da browser e installabile come app desktop su Windows e macOS',
    sEnd,
  ]);
  slideFiles.push({ file: sEnd, duration: 4.8 });
}

console.log('4) Encoding MP4 with smooth crossfade transitions via ffmpeg...');
const mp4Out = path.join(OUT_DIR, 'Zeno_Mail_Presentazione.mp4');
const fadeDur = 0.55;
const ffArgs = ['-y'];
for (const s of slideFiles) {
  ffArgs.push('-loop', '1', '-t', String(s.duration), '-i', s.file);
}

const filters = [];
for (let i = 0; i < slideFiles.length; i++) {
  filters.push(`[${i}:v]fps=30,format=yuv420p,setsar=1[v${i}]`);
}

let offset = 0;
let prevLabel = 'v0';
for (let i = 1; i < slideFiles.length; i++) {
  offset += slideFiles[i - 1].duration - fadeDur;
  const outLabel = i === slideFiles.length - 1 ? 'vout' : `xf${i}`;
  filters.push(
    `[${prevLabel}][v${i}]xfade=transition=fade:duration=${fadeDur}:offset=${offset.toFixed(2)}[${outLabel}]`
  );
  prevLabel = outLabel;
}

ffArgs.push(
  '-filter_complex',
  filters.join(';'),
  '-map',
  '[vout]',
  '-c:v',
  'libx264',
  '-preset',
  'medium',
  '-crf',
  '22',
  '-pix_fmt',
  'yuv420p',
  '-movflags',
  '+faststart',
  mp4Out
);

run('ffmpeg', ffArgs);
console.log('MP4 written:', mp4Out, fs.statSync(mp4Out).size, 'bytes');
