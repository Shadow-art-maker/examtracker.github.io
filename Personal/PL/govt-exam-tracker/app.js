/* ==========================================================================
   FormTrack — Govt Exam Last Date Finder (Frontend Logic)
   Supports:
   1. Live website scanning via local Python backend (/api/scan)
   2. Direct paste parsing (copied text or HTML from Rojgar Result, etc.)
   3. Manual form entry + localStorage persistence + Bookmarks
   4. Target date filtering (Open Till Date, Closing On Date, After Date, etc.)
   5. CSV export & .ics Calendar Reminder downloads
   ========================================================================== */

(() => {
  'use strict';

  const STORAGE_KEY = 'formtrack_exams_v1';
  const BOOKMARK_KEY = 'formtrack_bookmarks_v1';
  const THEME_KEY = 'formtrack_theme_v1';
  const UNPARSED_KEY = 'formtrack_unparsed_v1';

  const CATEGORIES = [
    'All',
    'SSC',
    'UPSC',
    'Railway',
    'Banking',
    'Defence',
    'Police',
    'Teaching',
    'State Govt',
    'NTA / Entrance',
    'Other'
  ];

  // App State
  const state = {
    exams: [],
    unparsed: [],
    bookmarks: new Set(),
    targetDate: todayISO(),
    dateMode: 'open', // open | exact | after | before | all
    category: 'All',
    search: '',
    sort: 'soonest',
    bookmarksOnly: false,
    urgentOnly: false,
    view: 'cards', // cards | table
    serverOnline: false,
    isScanning: false,
    sampleDismissed: false
  };

  // DOM Cache
  const el = {
    serverStatusPill: document.getElementById('serverStatusPill'),
    serverStatusText: document.getElementById('serverStatusText'),
    themeToggle: document.getElementById('themeToggle'),
    sourceTabs: document.querySelectorAll('.source-tab'),
    panelUrl: document.getElementById('panel-url'),
    panelPaste: document.getElementById('panel-paste'),
    scanForm: document.getElementById('scanForm'),
    portalUrlInput: document.getElementById('portalUrlInput'),
    maxPagesSelect: document.getElementById('maxPagesSelect'),
    scanSubmitBtn: document.getElementById('scanSubmitBtn'),
    loadSampleBtn: document.getElementById('loadSampleBtn'),
    pasteInput: document.getElementById('pasteInput'),
    pasteSourceLabel: document.getElementById('pasteSourceLabel'),
    clearPasteBtn: document.getElementById('clearPasteBtn'),
    parsePasteBtn: document.getElementById('parsePasteBtn'),
    scanFeedback: document.getElementById('scanFeedback'),
    targetDateInput: document.getElementById('targetDateInput'),
    quickDateBtns: document.querySelectorAll('.quick-date-btn'),
    segBtns: document.querySelectorAll('.seg-btn'),
    searchInput: document.getElementById('searchInput'),
    sortSelect: document.getElementById('sortSelect'),
    bookmarkFilterBtn: document.getElementById('bookmarkFilterBtn'),
    viewBtns: document.querySelectorAll('.view-btn'),
    categoryBar: document.getElementById('categoryBar'),
    statOpenCount: document.getElementById('statOpenCount'),
    statUrgentCount: document.getElementById('statUrgentCount'),
    statWeekCount: document.getElementById('statWeekCount'),
    statSavedCount: document.getElementById('statSavedCount'),
    heroCard: document.querySelector('.hero-card'),
    heroCalMonth: document.getElementById('heroCalMonth'),
    heroCalDay: document.getElementById('heroCalDay'),
    heroCalWeekday: document.getElementById('heroCalWeekday'),
    heroCalOpenLabel: document.getElementById('heroCalOpenLabel'),
    heroChipOpen: document.getElementById('heroChipOpen'),
    heroChipUrgent: document.getElementById('heroChipUrgent'),
    heroChipWeek: document.getElementById('heroChipWeek'),
    urgentAlertBar: document.getElementById('urgentAlertBar'),
    urgentAlertMsg: document.getElementById('urgentAlertMsg'),
    showUrgentOnlyBtn: document.getElementById('showUrgentOnlyBtn'),
    resultsHeading: document.getElementById('resultsHeading'),
    resultsSub: document.getElementById('resultsSub'),
    resultsContainer: document.getElementById('resultsContainer'),
    sampleNotice: document.getElementById('sampleNotice'),
    dismissSampleNotice: document.getElementById('dismissSampleNotice'),
    exportCsvBtn: document.getElementById('exportCsvBtn'),
    clearAllBtn: document.getElementById('clearAllBtn'),
    unparsedSection: document.getElementById('unparsedSection'),
    unparsedCount: document.getElementById('unparsedCount'),
    unparsedList: document.getElementById('unparsedList'),
    openManualBtn: document.getElementById('openManualBtn'),
    manualModal: document.getElementById('manualModal'),
    closeManualModal: document.getElementById('closeManualModal'),
    cancelManualModal: document.getElementById('cancelManualModal'),
    manualForm: document.getElementById('manualForm'),
    mTitle: document.getElementById('mTitle'),
    mOrg: document.getElementById('mOrg'),
    mCategory: document.getElementById('mCategory'),
    mStartDate: document.getElementById('mStartDate'),
    mLastDate: document.getElementById('mLastDate'),
    mPosts: document.getElementById('mPosts'),
    mFeeDate: document.getElementById('mFeeDate'),
    mUrl: document.getElementById('mUrl'),
    toast: document.getElementById('toast')
  };

  /* ------------------------------------------------------------------------
     Date Utilities (strict local YYYY-MM-DD, timezone-safe)
     ------------------------------------------------------------------------ */
  function todayISO() {
    const d = new Date();
    return toISODate(d);
  }

  function toISODate(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function parseISODate(iso) {
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  function addDaysISO(baseISO, days) {
    const d = parseISODate(baseISO) || new Date();
    d.setDate(d.getDate() + days);
    return toISODate(d);
  }

  function endOfMonthISO(baseISO) {
    const d = parseISODate(baseISO) || new Date();
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    return toISODate(last);
  }

  function diffDays(fromISO, toISO) {
    const a = parseISODate(fromISO);
    const b = parseISODate(toISO);
    if (!a || !b) return null;
    const msPerDay = 86400000;
    return Math.round((b.getTime() - a.getTime()) / msPerDay);
  }

  function formatDisplayDate(iso) {
    const d = parseISODate(iso);
    if (!d) return '—';
    return d.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  }

  function formatShortDate(iso) {
    const d = parseISODate(iso);
    if (!d) return 'selected date';
    return d.toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short'
    });
  }

  /* ------------------------------------------------------------------------
     Category Inference & Text Helpers
     ------------------------------------------------------------------------ */
  function inferCategory(text) {
    const t = (text || '').toLowerCase();
    if (/\b(ssc|staff selection|cgl|chsl|mts|cpo|gd constable|steno|je\b)/.test(t)) return 'SSC';
    if (/\b(upsc|ias|ips|cds|nda|capf|epfo|ese|civil services|cms|geologist)/.test(t)) return 'UPSC';
    if (/\b(rrb|railway|ntpc|alp|group d|rpf|rrc|irctc|metro|dmrc|technician)/.test(t)) return 'Railway';
    if (/\b(ibps|sbi|rbi|nabard|bank|po\b|clerk|so\b|pnb|bob|idbi|lic|niacl|irda)/.test(t)) return 'Banking';
    if (/\b(army|navy|air ?force|afcat|agniveer|defence|defense|coast guard|drdo|isro|cisf|crpf|bsf|itbp|ssb|territorial)/.test(t)) return 'Defence';
    if (/\b(police|constable|sub ?inspector|\bsi\b|home guard|jail warder|excise|daroga)/.test(t)) return 'Police';
    if (/\b(ctet|tet|uptet|htet|reet|kvs|nvs|dsssb|tgt|pgt|prt|teacher|teaching|shikshak|emrs|professor|ugc net|csir net)/.test(t)) return 'Teaching';
    if (/\b(nta|jee|neet|cuet|gate|cat\b|clat|aiims|iit|nit|admission|counsel|scholarship|entrance)/.test(t)) return 'NTA / Entrance';
    if (/\b(upsssc|uppsc|bpsc|mppsc|rpsc|hpsc|wbpsc|tnpsc|kpsc|mpsc|gpsc|ppsc|jpsc|ukpsc|opsc|appsc|tspsc|hssc|rsmsb|state|patwari|lekhpal|gramin|panchayat|vidhan|high court|district court|psc)/.test(t)) return 'State Govt';
    return 'Other';
  }

  function inferOrg(title, fallback = 'Govt Recruitment') {
    const known = [
      ['SSC', /\bssc\b/i],
      ['UPSC', /\bupsc\b/i],
      ['Railway (RRB)', /\b(rrb|rrc|rpf|railway)\b/i],
      ['IBPS', /\bibps\b/i],
      ['SBI', /\bsbi\b/i],
      ['RBI', /\brbi\b/i],
      ['NTA', /\bnta\b/i],
      ['UPSSSC', /\bupsssc\b/i],
      ['UPPSC', /\buppsc\b/i],
      ['BPSC', /\bbpsc\b/i],
      ['MPPSC', /\bmppsc\b/i],
      ['RPSC', /\brpsc\b/i],
      ['HSSC', /\bhssc\b/i],
      ['DSSSB', /\bdsssb\b/i],
      ['Indian Army', /\b(indian army|join indian army)\b/i],
      ['Indian Navy', /\b(indian navy|navy)\b/i],
      ['Indian Air Force', /\b(air ?force|afcat)\b/i],
      ['DRDO', /\bdrdo\b/i],
      ['ISRO', /\bisro\b/i],
      ['UP Police', /\bup police\b/i],
      ['Delhi Police', /\bdelhi police\b/i],
      ['KVS / NVS', /\b(kvs|nvs)\b/i],
      ['LIC', /\blic\b/i]
    ];
    for (const [label, re] of known) {
      if (re.test(title)) return label;
    }
    return fallback;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function sanitizeUrl(url) {
    if (!url) return '';
    try {
      const u = new URL(url);
      if (u.protocol === 'http:' || u.protocol === 'https:') return u.href;
    } catch {
      return '';
    }
    return '';
  }

  function makeId(title, lastDate, source = '') {
    const raw = `${title}|${lastDate}|${source}`.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    return raw.slice(0, 64) + '-' + simpleHash(raw);
  }

  function simpleHash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36).slice(0, 6);
  }

  /* ------------------------------------------------------------------------
     Built-in Illustrative Sample Data (anchored relative to today's date)
     Clearly marked as Sample Demo so students can try the date finder immediately
     ------------------------------------------------------------------------ */
  function generateSampleExams() {
    const base = todayISO();
    const mk = (title, org, category, startOff, lastOff, posts, url, feeOff = null) => {
      const startDate = addDaysISO(base, startOff);
      const lastDate = addDaysISO(base, lastOff);
      const feeLastDate = feeOff !== null ? addDaysISO(base, feeOff) : null;
      return {
        id: makeId(title, lastDate, 'sample'),
        title,
        organization: org,
        category,
        startDate,
        lastDate,
        feeLastDate,
        totalPosts: posts,
        url,
        source: 'Sample Demo',
        rawLastDateText: `Last Date: ${formatDisplayDate(lastDate)}`,
        isSample: true,
        addedAt: Date.now()
      };
    };

    return [
      mk('SSC GD Constable Online Form (Sample)', 'SSC', 'SSC', -25, 1, '39,481 Posts', 'https://ssc.gov.in', 2),
      mk('UP Police Constable Direct Recruitment (Sample)', 'UPPBPB', 'Police', -18, 2, '60,244 Posts', 'https://uppbpb.gov.in', 3),
      mk('RRB NTPC Graduate Level Online Form (Sample)', 'Railway (RRB)', 'Railway', -20, 4, '8,113 Posts', 'https://www.rrbapply.gov.in', 5),
      mk('IBPS Clerk Recruitment Online Form (Sample)', 'IBPS', 'Banking', -15, 6, '6,128 Posts', 'https://www.ibps.in', 6),
      mk('UPSC CDS I Examination Form (Sample)', 'UPSC', 'UPSC', -12, 9, '457 Posts', 'https://upsc.gov.in', 9),
      mk('Indian Air Force AFCAT Entry Form (Sample)', 'Indian Air Force', 'Defence', -10, 11, '336 Posts', 'https://afcat.cdac.in', 11),
      mk('CTET January Session Online Form (Sample)', 'CBSE / CTET', 'Teaching', -14, 14, 'Eligibility Test', 'https://ctet.nic.in', 15),
      mk('BPSC Combined Competitive Exam (Sample)', 'BPSC', 'State Govt', -7, 18, '2,035 Posts', 'https://www.bpsc.bih.nic.in', 18),
      mk('SBI Probationary Officer (PO) Form (Sample)', 'SBI', 'Banking', -5, 21, '600 Posts', 'https://sbi.co.in/web/careers', 21),
      mk('NTA JEE Main Session 1 Registration (Sample)', 'NTA', 'NTA / Entrance', -9, 0, 'Entrance Exam', 'https://jeemain.nta.nic.in', 0),
      mk('DRDO Apprentice Trainee Recruitment (Sample)', 'DRDO', 'Defence', -3, 27, '195 Posts', 'https://www.drdo.gov.in', 27),
      mk('DSSSB TGT / PGT Teacher Recruitment (Sample)', 'DSSSB', 'Teaching', -32, -3, '1,420 Posts', 'https://dsssbonline.nic.in', -3),
      mk('UPSSSC Junior Assistant Recruitment (Sample)', 'UPSSSC', 'State Govt', -2, 34, '3,831 Posts', 'https://upsssc.gov.in', 35),
      mk('RRB Group D Level-1 Recruitment (Sample)', 'Railway (RRB)', 'Railway', -4, 42, '32,438 Posts', 'https://www.rrbapply.gov.in', 44)
    ];
  }

  /* ------------------------------------------------------------------------
     Browser-Side Date & Paste Parser (supports plain text + copied HTML)
     ------------------------------------------------------------------------ */
  const MONTHS = {
    jan: 1, january: 1,
    feb: 2, february: 2,
    mar: 3, march: 3,
    apr: 4, april: 4,
    may: 5,
    jun: 6, june: 6,
    jul: 7, july: 7,
    aug: 8, august: 8,
    sep: 9, sept: 9, september: 9,
    oct: 10, october: 10,
    nov: 11, november: 11,
    dec: 12, december: 12
  };

  function buildValidISO(year, month, day) {
    let y = Number(year);
    const m = Number(month);
    const d = Number(day);
    if (y < 100) y += 2000;
    if (y < 2020 || y > 2035 || m < 1 || m > 12 || d < 1 || d > 31) return null;
    const dt = new Date(y, m - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
    return toISODate(dt);
  }

  function extractDatesFromText(text) {
    const found = [];
    const seen = new Set();
    const push = (iso, idx, raw) => {
      if (!iso) return;
      const key = `${iso}|${idx}`;
      if (!seen.has(key)) {
        seen.add(key);
        found.push({ iso, idx, raw: raw.trim() });
      }
    };

    // DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY, DD/MM/YY
    const numRe = /\b(\d{1,2})\s*[\/\-.]\s*(\d{1,2})\s*[\/\-.]\s*(\d{2,4})\b/g;
    let m;
    while ((m = numRe.exec(text)) !== null) {
      const iso = buildValidISO(m[3], m[2], m[1]);
      push(iso, m.index, m[0]);
    }

    // YYYY-MM-DD
    const isoRe = /\b(20[23]\d)-(\d{1,2})-(\d{1,2})\b/g;
    while ((m = isoRe.exec(text)) !== null) {
      const iso = buildValidISO(m[1], m[2], m[3]);
      push(iso, m.index, m[0]);
    }

    // DD Month YYYY (e.g., 15 January 2027, 05th Dec 2026)
    const dmyRe = /\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})[.,]?\s+(20[23]\d)\b/g;
    while ((m = dmyRe.exec(text)) !== null) {
      const mo = MONTHS[m[2].toLowerCase()];
      if (mo) push(buildValidISO(m[3], mo, m[1]), m.index, m[0]);
    }

    // Month DD, YYYY
    const mdyRe = /\b([A-Za-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?[.,]?\s+(20[23]\d)\b/g;
    while ((m = mdyRe.exec(text)) !== null) {
      const mo = MONTHS[m[1].toLowerCase()];
      if (mo) push(buildValidISO(m[3], mo, m[2]), m.index, m[0]);
    }

    found.sort((a, b) => a.idx - b.idx);
    return found;
  }

  function parsePastedContent(rawInput, sourceLabel = 'Pasted Text') {
    const exams = [];
    const text = rawInput.trim();
    if (!text) return exams;

    const looksLikeHtml = /<(a|tr|td|li|div|p|table)\b/i.test(text);
    const lines = [];

    if (looksLikeHtml) {
      const doc = new DOMParser().parseFromString(text, 'text/html');
      // Try table rows first
      doc.querySelectorAll('tr, li, p').forEach(node => {
        const lineText = node.textContent.replace(/\s+/g, ' ').trim();
        const link = node.querySelector('a[href]');
        const href = link ? link.getAttribute('href') : '';
        if (lineText.length >= 10) lines.push({ text: lineText, href });
      });
      // Fallback: anchor elements directly
      if (lines.length === 0) {
        doc.querySelectorAll('a[href]').forEach(a => {
          const t = a.textContent.replace(/\s+/g, ' ').trim();
          if (t.length >= 8) lines.push({ text: t, href: a.getAttribute('href') });
        });
      }
    }

    if (lines.length === 0) {
      text.split(/\r?\n+/).forEach(l => {
        const clean = l.replace(/\s+/g, ' ').trim();
        if (clean.length >= 6) lines.push({ text: clean, href: '' });
      });
    }

    // Group or extract line-by-line (handles single-line "Title - Last Date: DD/MM/YYYY" AND paired lines)
    for (let i = 0; i < lines.length; i++) {
      const curr = lines[i];
      const dates = extractDatesFromText(curr.text);
      if (dates.length === 0) continue;

      // Determine best last date on this line
      let lastDateObj = dates[dates.length - 1];
      let startDateObj = dates.length >= 2 ? dates[0] : null;

      // If text explicitly marks Last Date
      const lastLabelMatch = curr.text.match(/(?:last\s*date|closing\s*date|apply\s*last|extended\s*(?:up\s*to|till)|deadline)[^0-9A-Za-z]{0,20}/i);
      if (lastLabelMatch) {
        const afterIdx = lastLabelMatch.index + lastLabelMatch[0].length;
        const candidate = dates.find(d => d.idx >= afterIdx - 2);
        if (candidate) lastDateObj = candidate;
      }

      // Extract title: text before date label, or previous line if current line is purely a date line
      let title = curr.text
        .replace(/(?:last\s*date|closing\s*date|apply\s*last\s*date|application\s*begin|start\s*date|extended\s*upto|pay\s*exam\s*fee|fee\s*last\s*date).*$/i, '')
        .replace(new RegExp(lastDateObj.raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), '')
        .replace(/[\-–—:|•,]+$/g, '')
        .trim();

      let href = curr.href;
      if (title.length < 6 && i > 0) {
        const prev = lines[i - 1];
        if (extractDatesFromText(prev.text).length === 0) {
          title = prev.text.replace(/[\-–—:|•]+$/g, '').trim();
          if (!href) href = prev.href;
        }
      }

      if (title.length < 4) continue;

      const postMatch = curr.text.match(/(\d[\d,]{1,6})\s*(?:posts?|vacanc(?:y|ies))/i);
      const totalPosts = postMatch ? `${postMatch[1]} Posts` : '';

      const cleanUrl = sanitizeUrl(href);
      exams.push({
        id: makeId(title, lastDateObj.iso, sourceLabel),
        title: title.slice(0, 140),
        organization: inferOrg(title, sourceLabel),
        category: inferCategory(title),
        startDate: startDateObj && startDateObj.iso !== lastDateObj.iso ? startDateObj.iso : '',
        lastDate: lastDateObj.iso,
        feeLastDate: '',
        totalPosts,
        url: cleanUrl,
        source: sourceLabel || 'Pasted Text',
        rawLastDateText: `Extracted: ${lastDateObj.raw}`,
        isSample: false,
        addedAt: Date.now()
      });
    }

    // Deduplicate by normalized title + lastDate
    const unique = [];
    const seen = new Set();
    for (const item of exams) {
      const key = `${item.title.toLowerCase()}|${item.lastDate}`;
      if (!seen.has(key)) {
        seen.add(key);
        unique.push(item);
      }
    }
    return unique;
  }

  /* ------------------------------------------------------------------------
     Storage Persistence
     ------------------------------------------------------------------------ */
  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.exams));
      localStorage.setItem(BOOKMARK_KEY, JSON.stringify([...state.bookmarks]));
      localStorage.setItem(UNPARSED_KEY, JSON.stringify(state.unparsed));
    } catch {
      // Ignore quota errors gracefully
    }
  }

  function loadState() {
    try {
      const savedBookmarks = JSON.parse(localStorage.getItem(BOOKMARK_KEY) || '[]');
      state.bookmarks = new Set(Array.isArray(savedBookmarks) ? savedBookmarks : []);

      const savedExams = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (Array.isArray(savedExams) && savedExams.length > 0) {
        state.exams = savedExams;
      } else {
        state.exams = generateSampleExams();
      }

      const savedUnparsed = JSON.parse(localStorage.getItem(UNPARSED_KEY) || '[]');
      state.unparsed = Array.isArray(savedUnparsed) ? savedUnparsed : [];
    } catch {
      state.exams = generateSampleExams();
    }
  }

  /* ------------------------------------------------------------------------
     Backend Health Check & Live Website Scan
     ------------------------------------------------------------------------ */
  async function checkServerHealth() {
    if (window.location.protocol === 'file:') {
      setServerStatus(false, 'Static Mode (run server.py for Live Scan)');
      return;
    }
    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      if (res.ok) {
        setServerStatus(true, 'Live Scanner Ready');
        return;
      }
    } catch {
      // offline
    }
    setServerStatus(false, 'Offline (Paste Mode Ready)');
  }

  function setServerStatus(online, label) {
    state.serverOnline = online;
    el.serverStatusPill.classList.toggle('online', online);
    el.serverStatusPill.classList.toggle('offline', !online);
    el.serverStatusText.textContent = label;
  }

  function showFeedback(type, htmlMessage) {
    el.scanFeedback.className = `feedback-banner ${type}`;
    el.scanFeedback.innerHTML = htmlMessage;
    el.scanFeedback.classList.remove('hidden');
  }

  function hideFeedback() {
    el.scanFeedback.classList.add('hidden');
  }

  function normalizeUrlInput(raw) {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return `https://${trimmed}`;
  }

  async function runLiveScan(url) {
    const normalized = normalizeUrlInput(url);
    if (!normalized) {
      showFeedback('warning', 'Please enter a valid website URL (for example, <strong>https://www.rojgarresult.com</strong>).');
      el.portalUrlInput.focus();
      return;
    }
    el.portalUrlInput.value = normalized;

    if (!state.serverOnline) {
      showFeedback(
        'warning',
        `<strong>Live scanning needs the local Python server</strong> because browsers block direct cross-origin requests (CORS). Run <code>python server.py</code> inside the <code>govt-exam-tracker</code> folder and open <code>http://localhost:8765</code> — or switch to the <strong>Paste Page Text / HTML</strong> tab right above to parse copied listings instantly.`
      );
      return;
    }

    const maxPages = Number(el.maxPagesSelect.value) || 18;
    state.isScanning = true;
    setScanLoading(true);
    showFeedback('info', `Scanning <strong>${escapeHtml(normalized)}</strong> and inspecting up to ${maxPages} job detail pages for official Last Dates… This usually takes 3–12 seconds.`);

    try {
      const res = await fetch('/api/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: normalized, maxPages })
      });
      const data = await res.json();

      if (!res.ok || data.error) {
        showFeedback(
          'error',
          `<strong>Could not scan site:</strong> ${escapeHtml(data.error || 'Unknown error')}. If the website blocks automated requests, copy the page listings and use the <strong>Paste Page Text / HTML</strong> tab.`
        );
        return;
      }

      const hostLabel = data.sourceHost || normalized;
      const incoming = (data.forms || []).map(f => ({
        id: makeId(f.title, f.lastDate, hostLabel),
        title: f.title,
        organization: f.organization || inferOrg(f.title, hostLabel),
        category: f.category || inferCategory(f.title),
        startDate: f.startDate || '',
        lastDate: f.lastDate || '',
        feeLastDate: f.feeLastDate || '',
        correctionDate: f.correctionDate || '',
        examDate: f.examDate || '',
        totalPosts: f.totalPosts || '',
        url: sanitizeUrl(f.url || normalized),
        source: hostLabel,
        rawLastDateText: f.rawLastDateText || '',
        isSample: false,
        addedAt: Date.now()
      }));

      state.unparsed = (data.unparsed || []).map(u => ({
        title: u.title,
        url: sanitizeUrl(u.url)
      }));

      if (incoming.length > 0) {
        // Replace demo samples on first real scan; keep manual/saved entries if user had them
        const keep = state.exams.filter(e => !e.isSample && (e.source === 'Manual' || state.bookmarks.has(e.id)));
        const mergedMap = new Map();
        [...incoming, ...keep].forEach(item => {
          const k = `${item.title.toLowerCase()}|${item.lastDate}`;
          if (!mergedMap.has(k)) mergedMap.set(k, item);
        });
        state.exams = [...mergedMap.values()];
        state.urgentOnly = false;
        state.category = 'All';
        saveState();

        const warnNote = data.warnings && data.warnings.length
          ? `<br><span style="opacity:.85">Note: ${escapeHtml(data.warnings.join(' · '))}</span>`
          : '';
        showFeedback(
          'success',
          `Found <strong>${incoming.length} exam form${incoming.length === 1 ? '' : 's'} with extracted Last Dates</strong> from <strong>${escapeHtml(hostLabel)}</strong> (${data.detailPagesScanned} detail page(s) checked, ${data.totalLinksFound} link(s) discovered).${warnNote}`
        );
        showToast(`Loaded ${incoming.length} live exam forms`);
      } else {
        showFeedback(
          'warning',
          `Connected to <strong>${escapeHtml(hostLabel)}</strong> (${data.totalLinksFound} links found, ${data.detailPagesScanned} detail pages checked), but no structured Last Dates could be extracted automatically. Check the links section below or paste the listing text manually.`
        );
        saveState();
      }
      render();
    } catch (err) {
      showFeedback('error', `Network error while scanning: ${escapeHtml(err.message)}. Make sure <code>python server.py</code> is still running.`);
    } finally {
      state.isScanning = false;
      setScanLoading(false);
    }
  }

  function setScanLoading(loading) {
    el.scanSubmitBtn.disabled = loading;
    if (el.heroCard) el.heroCard.classList.toggle('is-scanning-3d', loading);
    const label = el.scanSubmitBtn.querySelector('.btn-label');
    const spinner = el.scanSubmitBtn.querySelector('.spinner');
    if (label) label.textContent = loading ? 'Scanning…' : 'Scan & Find Dates';
    if (spinner) spinner.classList.toggle('hidden', !loading);
  }

  /* ------------------------------------------------------------------------
     Filtering, Urgency Classification & Sorting
     ------------------------------------------------------------------------ */
  function getDeadlineMeta(exam, targetISO) {
    const days = diffDays(targetISO, exam.lastDate);
    if (days === null) {
      return { days: null, status: 'unknown', label: 'Date unknown', cardClass: '' };
    }
    if (days < 0) {
      const ago = Math.abs(days);
      return {
        days,
        status: 'expired',
        label: ago === 1 ? 'Closed 1 day ago' : `Closed ${ago} days ago`,
        cardClass: 'is-expired',
        badgeClass: 'badge-status-expired'
      };
    }
    if (days === 0) {
      return {
        days,
        status: 'urgent',
        label: 'Last Day!',
        cardClass: 'is-urgent',
        badgeClass: 'badge-status-urgent'
      };
    }
    if (days <= 3) {
      return {
        days,
        status: 'urgent',
        label: days === 1 ? '1 day left' : `${days} days left`,
        cardClass: 'is-urgent',
        badgeClass: 'badge-status-urgent'
      };
    }
    if (days <= 7) {
      return {
        days,
        status: 'soon',
        label: `${days} days left`,
        cardClass: 'is-soon',
        badgeClass: 'badge-status-soon'
      };
    }
    return {
      days,
      status: 'open',
      label: `${days} days left`,
      cardClass: 'is-open',
      badgeClass: 'badge-status-open'
    };
  }

  function matchesDateMode(exam, targetISO, mode) {
    if (!exam.lastDate) return mode === 'all';
    const d = diffDays(targetISO, exam.lastDate);
    if (d === null) return mode === 'all';
    switch (mode) {
      case 'open': return d >= 0;       // Open on / till selected date
      case 'exact': return d === 0;     // Closing exactly on selected date
      case 'after': return d > 0;       // Still open strictly after selected date
      case 'before': return d <= 0;     // Closing on or before selected date
      case 'all':
      default: return true;
    }
  }

  function getFilteredExams() {
    const q = state.search.trim().toLowerCase();
    const list = state.exams.filter(exam => {
      if (!matchesDateMode(exam, state.targetDate, state.dateMode)) return false;
      if (state.urgentOnly) {
        const d = diffDays(state.targetDate, exam.lastDate);
        if (d === null || d < 0 || d > 3) return false;
      }
      if (state.bookmarksOnly && !state.bookmarks.has(exam.id)) return false;
      if (state.category !== 'All' && exam.category !== state.category) return false;
      if (q) {
        const hay = `${exam.title} ${exam.organization} ${exam.category} ${exam.source} ${exam.totalPosts || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (state.sort === 'soonest') {
        const da = a.lastDate || '9999-12-31';
        const db = b.lastDate || '9999-12-31';
        return da.localeCompare(db);
      }
      if (state.sort === 'latest') {
        const da = a.lastDate || '0000-01-01';
        const db = b.lastDate || '0000-01-01';
        return db.localeCompare(da);
      }
      if (state.sort === 'title') {
        return a.title.localeCompare(b.title);
      }
      return (b.addedAt || 0) - (a.addedAt || 0);
    });

    return list;
  }

  /* ------------------------------------------------------------------------
     Rendering
     ------------------------------------------------------------------------ */
  function render() {
    const target = state.targetDate;
    document.querySelectorAll('.js-target-date-short').forEach(node => {
      node.textContent = formatShortDate(target);
    });

    // Summary KPIs across ALL exams relative to selected target date
    let openCount = 0;
    let urgentCount = 0;
    let weekCount = 0;
    state.exams.forEach(ex => {
      const d = diffDays(target, ex.lastDate);
      if (d !== null && d >= 0) {
        openCount++;
        if (d <= 3) urgentCount++;
        if (d <= 7) weekCount++;
      }
    });

    const savedTotal = [...state.bookmarks].filter(id => state.exams.some(e => e.id === id)).length;
    const anim = window.FormTrack3D && window.FormTrack3D.animateValue;
    if (anim) {
      anim(el.statOpenCount, openCount);
      anim(el.statUrgentCount, urgentCount);
      anim(el.statWeekCount, weekCount);
      anim(el.statSavedCount, savedTotal);
      anim(el.heroChipOpen, openCount);
      anim(el.heroChipUrgent, urgentCount);
      anim(el.heroChipWeek, weekCount);
    } else {
      el.statOpenCount.textContent = openCount;
      el.statUrgentCount.textContent = urgentCount;
      el.statWeekCount.textContent = weekCount;
      el.statSavedCount.textContent = savedTotal;
    }

    // Update live 3D Hero Calendar Monolith face
    const dt = parseISODate(target);
    if (dt && el.heroCalDay) {
      el.heroCalMonth.textContent = dt.toLocaleDateString('en-US', { month: 'short', year: 'numeric' }).toUpperCase();
      el.heroCalDay.textContent = String(dt.getDate()).padStart(2, '0');
      el.heroCalWeekday.textContent = dt.toLocaleDateString('en-US', { weekday: 'long' }).toUpperCase();
      el.heroCalOpenLabel.textContent = `${openCount} Open Form${openCount === 1 ? '' : 's'}`;
    }

    // Urgent alert bar
    if (urgentCount > 0 && !state.urgentOnly) {
      el.urgentAlertMsg.textContent = `${urgentCount} exam form${urgentCount === 1 ? ' is' : 's are'} closing within 3 days of ${formatDisplayDate(target)}. Don't miss the deadline!`;
      el.urgentAlertBar.classList.remove('hidden');
      el.showUrgentOnlyBtn.textContent = 'Show Urgent';
    } else if (state.urgentOnly) {
      el.urgentAlertMsg.textContent = `Showing only urgent forms closing within 3 days of ${formatDisplayDate(target)}.`;
      el.urgentAlertBar.classList.remove('hidden');
      el.showUrgentOnlyBtn.textContent = 'Show All Open';
    } else {
      el.urgentAlertBar.classList.add('hidden');
    }

    // Demo notice
    const hasSample = state.exams.some(e => e.isSample);
    el.sampleNotice.classList.toggle('hidden', !(hasSample && !state.sampleDismissed));

    // Category pills with live counts matching current date mode
    const dateScoped = state.exams.filter(ex => matchesDateMode(ex, target, state.dateMode));
    const catCounts = { All: dateScoped.length };
    dateScoped.forEach(ex => {
      catCounts[ex.category] = (catCounts[ex.category] || 0) + 1;
    });

    el.categoryBar.innerHTML = CATEGORIES
      .filter(c => c === 'All' || (catCounts[c] || 0) > 0 || state.category === c)
      .map(cat => {
        const active = state.category === cat ? 'active' : '';
        return `<button type="button" class="cat-pill ${active}" data-cat="${escapeHtml(cat)}">${escapeHtml(cat)}<span class="cat-count">${catCounts[cat] || 0}</span></button>`;
      })
      .join('');

    // Filtered items
    const filtered = getFilteredExams();

    const modeTitles = {
      open: `Forms Open On / After ${formatDisplayDate(target)}`,
      exact: `Forms Closing Exactly On ${formatDisplayDate(target)}`,
      after: `Upcoming Forms Closing After ${formatDisplayDate(target)}`,
      before: `Forms Closing On or Before ${formatDisplayDate(target)}`,
      all: 'All Tracked Exam Forms'
    };
    el.resultsHeading.textContent = modeTitles[state.dateMode] || 'Exam Forms';
    el.resultsSub.textContent = `Showing ${filtered.length} of ${state.exams.length} total form${state.exams.length === 1 ? '' : 's'}${state.search ? ` matching "${state.search}"` : ''}.`;

    if (filtered.length === 0) {
      el.resultsContainer.className = 'results-cards';
      el.resultsContainer.innerHTML = `
        <div class="empty-state">
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" style="opacity:.45">
            <rect x="3" y="4" width="18" height="18" rx="2"></rect>
            <line x1="16" y1="2" x2="16" y2="6"></line>
            <line x1="8" y1="2" x2="8" y2="6"></line>
            <line x1="3" y1="10" x2="21" y2="10"></line>
          </svg>
          <h3>No exam forms match this date &amp; filter</h3>
          <p>Try switching to <strong>Open Till Date</strong> or <strong>All</strong>, picking an earlier date, or scanning another portal like Rojgar Result.</p>
          <button type="button" class="btn btn-outline btn-sm" id="resetFiltersBtn">Reset Filters</button>
        </div>
      `;
      const rb = document.getElementById('resetFiltersBtn');
      if (rb) rb.addEventListener('click', resetFilters);
    } else if (state.view === 'table') {
      renderTable(filtered, target);
    } else {
      renderCards(filtered, target);
    }

    renderUnparsed();
  }

  function renderCards(items, target) {
    el.resultsContainer.className = 'results-cards';
    el.resultsContainer.innerHTML = items.map((ex, idx) => {
      const meta = getDeadlineMeta(ex, target);
      const saved = state.bookmarks.has(ex.id);
      const safeUrl = sanitizeUrl(ex.url);
      const enterDelay = Math.min(idx * 45, 360);
      const titleHtml = safeUrl
        ? `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(ex.title)}</a>`
        : escapeHtml(ex.title);

      const metaBits = [];
      if (ex.totalPosts) metaBits.push(`<span><strong>${escapeHtml(ex.totalPosts)}</strong></span>`);
      if (ex.feeLastDate) metaBits.push(`<span>Fee last: ${formatDisplayDate(ex.feeLastDate)}</span>`);
      if (ex.examDate) metaBits.push(`<span>Exam: ${formatDisplayDate(ex.examDate)}</span>`);

      return `
        <article class="exam-card tilt-card card-enter-3d ${meta.cardClass}" style="--enter-delay: ${enterDelay}ms" data-id="${escapeHtml(ex.id)}">
          <div class="card-top">
            <div class="card-badges">
              <span class="badge ${meta.badgeClass}">${escapeHtml(meta.label)}</span>
              <span class="badge badge-cat">${escapeHtml(ex.category)}</span>
              <span class="badge badge-source">${escapeHtml(ex.source)}</span>
            </div>
            <button type="button" class="bookmark-btn ${saved ? 'saved' : ''}" data-action="bookmark" data-id="${escapeHtml(ex.id)}" title="${saved ? 'Remove bookmark' : 'Save / track form'}" aria-label="Bookmark exam form">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path></svg>
            </button>
          </div>

          <div>
            <h3 class="card-title">${titleHtml}</h3>
            <p class="card-org">${escapeHtml(ex.organization || 'Government Organization')}</p>
          </div>

          <div class="card-dates-box">
            <div>
              <div class="date-cell-label">Apply Start</div>
              <div class="date-cell-val">${ex.startDate ? formatDisplayDate(ex.startDate) : 'Check notice'}</div>
            </div>
            <div>
              <div class="date-cell-label">Last Date</div>
              <div class="date-cell-val deadline">${formatDisplayDate(ex.lastDate)}</div>
            </div>
          </div>

          ${metaBits.length ? `<div class="card-meta-line">${metaBits.join('<span style="opacity:.4">•</span>')}</div>` : ''}
          ${ex.rawLastDateText && !ex.isSample ? `<div class="card-raw-note">${escapeHtml(ex.rawLastDateText)}</div>` : ''}

          <div class="card-footer">
            <div class="card-footer-left">
              <button type="button" class="mini-action" data-action="ics" data-id="${escapeHtml(ex.id)}" title="Download calendar reminder (.ics)">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line></svg>
                Remind
              </button>
              <button type="button" class="mini-action danger" data-action="delete" data-id="${escapeHtml(ex.id)}" title="Remove form from list">
                Remove
              </button>
            </div>
            ${safeUrl ? `<a class="btn btn-primary btn-sm" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">Open Form ↗</a>` : ''}
          </div>
        </article>
      `;
    }).join('');
  }

  function renderTable(items, target) {
    el.resultsContainer.className = 'results-table-wrap';
    const rows = items.map(ex => {
      const meta = getDeadlineMeta(ex, target);
      const saved = state.bookmarks.has(ex.id);
      const safeUrl = sanitizeUrl(ex.url);
      return `
        <tr>
          <td>
            ${safeUrl
              ? `<a class="table-title-link" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(ex.title)}</a>`
              : `<span class="table-title-link">${escapeHtml(ex.title)}</span>`}
            <div class="table-org">${escapeHtml(ex.organization || '')}${ex.totalPosts ? ` · ${escapeHtml(ex.totalPosts)}` : ''}</div>
          </td>
          <td><span class="badge badge-cat">${escapeHtml(ex.category)}</span></td>
          <td class="tabular">${ex.startDate ? formatDisplayDate(ex.startDate) : '—'}</td>
          <td class="tabular" style="font-weight:700">${formatDisplayDate(ex.lastDate)}</td>
          <td><span class="badge ${meta.badgeClass}">${escapeHtml(meta.label)}</span></td>
          <td><span class="badge badge-source">${escapeHtml(ex.source)}</span></td>
          <td>
            <div class="table-actions">
              <button type="button" class="bookmark-btn ${saved ? 'saved' : ''}" data-action="bookmark" data-id="${escapeHtml(ex.id)}" title="Bookmark">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path></svg>
              </button>
              <button type="button" class="mini-action" data-action="ics" data-id="${escapeHtml(ex.id)}" title="Download .ics reminder">.ics</button>
              ${safeUrl ? `<a class="mini-action" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">Open ↗</a>` : ''}
            </div>
          </td>
        </tr>
      `;
    }).join('');

    el.resultsContainer.innerHTML = `
      <table class="exam-table">
        <thead>
          <tr>
            <th>Exam / Post</th>
            <th>Category</th>
            <th>Start Date</th>
            <th>Last Date</th>
            <th>Status</th>
            <th>Source</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    `;
  }

  function renderUnparsed() {
    if (!state.unparsed.length) {
      el.unparsedSection.classList.add('hidden');
      return;
    }
    el.unparsedSection.classList.remove('hidden');
    el.unparsedCount.textContent = state.unparsed.length;
    el.unparsedList.innerHTML = state.unparsed.map(u => {
      const safe = sanitizeUrl(u.url);
      return `
        <div class="unparsed-item">
          ${safe ? `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer">${escapeHtml(u.title)}</a>` : `<span>${escapeHtml(u.title)}</span>`}
          ${safe ? `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer" style="flex-shrink:0;color:var(--primary)">↗</a>` : ''}
        </div>
      `;
    }).join('');
  }

  function resetFilters() {
    state.search = '';
    state.category = 'All';
    state.bookmarksOnly = false;
    state.urgentOnly = false;
    state.dateMode = 'open';
    el.searchInput.value = '';
    el.bookmarkFilterBtn.classList.remove('active');
    el.bookmarkFilterBtn.setAttribute('aria-pressed', 'false');
    el.segBtns.forEach(b => b.classList.toggle('active', b.dataset.mode === 'open'));
    render();
  }

  /* ------------------------------------------------------------------------
     Exports: CSV & .ics Calendar Reminder
     ------------------------------------------------------------------------ */
  function exportCsv() {
    const items = getFilteredExams();
    if (!items.length) {
      showToast('No forms in current view to export');
      return;
    }
    const headers = ['Title', 'Organization', 'Category', 'Start Date', 'Last Date', 'Fee Last Date', 'Total Posts', 'Status vs ' + state.targetDate, 'Source', 'URL'];
    const csvCell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [headers.map(csvCell).join(',')];
    items.forEach(ex => {
      const meta = getDeadlineMeta(ex, state.targetDate);
      rows.push([
        ex.title,
        ex.organization,
        ex.category,
        ex.startDate,
        ex.lastDate,
        ex.feeLastDate || '',
        ex.totalPosts || '',
        meta.label,
        ex.source,
        ex.url
      ].map(csvCell).join(','));
    });

    const blob = new Blob([rows.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    triggerDownload(blob, `govt-exam-deadlines-${state.targetDate}.csv`);
    showToast(`Exported ${items.length} forms to CSV`);
  }

  function downloadIcs(exam) {
    if (!exam || !exam.lastDate) {
      showToast('No valid last date to create a reminder');
      return;
    }
    const compact = exam.lastDate.replace(/-/g, '');
    const nextDay = addDaysISO(exam.lastDate, 1).replace(/-/g, '');
    const desc = `Last date to apply for ${exam.title} (${exam.organization || ''}).${exam.url ? ' Link: ' + exam.url : ''}`.replace(/\n/g, ' ');
    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//FormTrack//Govt Exam Deadline Finder//EN',
      'BEGIN:VEVENT',
      `UID:${exam.id}@formtrack.local`,
      `DTSTART;VALUE=DATE:${compact}`,
      `DTEND;VALUE=DATE:${nextDay}`,
      `SUMMARY:LAST DATE: ${exam.title.replace(/[,;]/g, ' ')}`,
      `DESCRIPTION:${desc.replace(/[,;]/g, ' ')}`,
      'BEGIN:VALARM',
      'TRIGGER:-P2D',
      'ACTION:DISPLAY',
      `DESCRIPTION:2 days left to apply for ${exam.title}`,
      'END:VALARM',
      'END:VEVENT',
      'END:VCALENDAR'
    ].join('\r\n');

    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8;' });
    const slug = exam.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40);
    triggerDownload(blob, `deadline-${slug}.ics`);
    showToast('Calendar reminder (.ics) downloaded');
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  let toastTimer;
  function showToast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.add('hidden'), 2600);
  }

  /* ------------------------------------------------------------------------
     Theme
     ------------------------------------------------------------------------ */
  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'dark') {
      document.documentElement.setAttribute('data-theme', 'dark');
    }
  }

  function toggleTheme() {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    const next = isDark ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem(THEME_KEY, next);
    if (window.FormTrack3D && window.FormTrack3D.refreshTheme) {
      window.FormTrack3D.refreshTheme();
    }
  }

  /* ------------------------------------------------------------------------
     Event Listeners
     ------------------------------------------------------------------------ */
  function bindEvents() {
    el.themeToggle.addEventListener('click', toggleTheme);

    // Tabs
    el.sourceTabs.forEach(tab => {
      tab.addEventListener('click', () => {
        const target = tab.dataset.tab;
        el.sourceTabs.forEach(t => {
          const active = t === tab;
          t.classList.toggle('active', active);
          t.setAttribute('aria-selected', String(active));
        });
        el.panelUrl.classList.toggle('active', target === 'url');
        el.panelPaste.classList.toggle('active', target === 'paste');
      });
    });

    // URL Scan Form
    el.scanForm.addEventListener('submit', e => {
      e.preventDefault();
      if (!state.isScanning) runLiveScan(el.portalUrlInput.value);
    });

    // Quick Portal Chips
    document.querySelectorAll('.chip[data-url]').forEach(chip => {
      chip.addEventListener('click', () => {
        el.portalUrlInput.value = chip.dataset.url;
        el.portalUrlInput.focus();
        if (state.serverOnline && !state.isScanning) {
          runLiveScan(chip.dataset.url);
        }
      });
    });

    // Reset Sample Data
    el.loadSampleBtn.addEventListener('click', () => {
      state.exams = generateSampleExams();
      state.unparsed = [];
      state.sampleDismissed = false;
      state.category = 'All';
      state.urgentOnly = false;
      hideFeedback();
      saveState();
      render();
      showToast('Loaded sample exam data');
    });

    // Paste Parser
    el.parsePasteBtn.addEventListener('click', () => {
      const label = el.pasteSourceLabel.value.trim() || 'Pasted Listings';
      const parsed = parsePastedContent(el.pasteInput.value, label);
      if (!parsed.length) {
        showFeedback('warning', 'No dates were detected in the pasted text. Make sure each entry includes a Last Date like <code>15/01/2027</code> or <code>15 Jan 2027</code>.');
        return;
      }
      const keep = state.exams.filter(e => !e.isSample);
      const map = new Map();
      [...parsed, ...keep].forEach(ex => {
        const k = `${ex.title.toLowerCase()}|${ex.lastDate}`;
        if (!map.has(k)) map.set(k, ex);
      });
      state.exams = [...map.values()];
      state.urgentOnly = false;
      saveState();
      render();
      showFeedback('success', `Extracted <strong>${parsed.length} exam form${parsed.length === 1 ? '' : 's'}</strong> with dates from <strong>${escapeHtml(label)}</strong>.`);
      showToast(`Added ${parsed.length} parsed exam forms`);
    });

    el.clearPasteBtn.addEventListener('click', () => {
      el.pasteInput.value = '';
      el.pasteInput.focus();
    });

    // Target Date Picker
    el.targetDateInput.addEventListener('change', () => {
      if (el.targetDateInput.value) {
        state.targetDate = el.targetDateInput.value;
        el.quickDateBtns.forEach(b => b.classList.remove('active'));
        render();
      }
    });

    // Quick Date Jump Buttons
    el.quickDateBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        const offset = btn.dataset.offset;
        const base = todayISO();
        state.targetDate = offset === 'eom' ? endOfMonthISO(base) : addDaysISO(base, Number(offset));
        el.targetDateInput.value = state.targetDate;
        el.quickDateBtns.forEach(b => b.classList.toggle('active', b === btn));
        render();
      });
    });

    // Date Mode Segmented Buttons
    el.segBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        state.dateMode = btn.dataset.mode;
        state.urgentOnly = false;
        el.segBtns.forEach(b => b.classList.toggle('active', b === btn));
        render();
      });
    });

    // Search
    el.searchInput.addEventListener('input', () => {
      state.search = el.searchInput.value;
      render();
    });

    // Sort
    el.sortSelect.addEventListener('change', () => {
      state.sort = el.sortSelect.value;
      render();
    });

    // Bookmarks Only Toggle
    el.bookmarkFilterBtn.addEventListener('click', () => {
      state.bookmarksOnly = !state.bookmarksOnly;
      el.bookmarkFilterBtn.classList.toggle('active', state.bookmarksOnly);
      el.bookmarkFilterBtn.setAttribute('aria-pressed', String(state.bookmarksOnly));
      render();
    });

    // Urgent Alert Button
    el.showUrgentOnlyBtn.addEventListener('click', () => {
      state.urgentOnly = !state.urgentOnly;
      render();
    });

    // View Toggle
    el.viewBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        state.view = btn.dataset.view;
        el.viewBtns.forEach(b => b.classList.toggle('active', b === btn));
        render();
      });
    });

    // Category Pills (delegated)
    el.categoryBar.addEventListener('click', e => {
      const pill = e.target.closest('.cat-pill');
      if (!pill) return;
      state.category = pill.dataset.cat;
      render();
    });

    // Card/Table Actions (delegated)
    el.resultsContainer.addEventListener('click', e => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;
      const id = btn.dataset.id;
      const exam = state.exams.find(x => x.id === id);

      if (action === 'bookmark') {
        if (state.bookmarks.has(id)) {
          state.bookmarks.delete(id);
          showToast('Removed from saved forms');
        } else {
          state.bookmarks.add(id);
          showToast('Saved! Tracked in your bookmarks');
        }
        saveState();
        render();
      } else if (action === 'ics' && exam) {
        downloadIcs(exam);
      } else if (action === 'delete' && exam) {
        state.exams = state.exams.filter(x => x.id !== id);
        state.bookmarks.delete(id);
        saveState();
        render();
        showToast('Form removed from list');
      }
    });

    // Dismiss Sample Notice
    el.dismissSampleNotice.addEventListener('click', () => {
      state.sampleDismissed = true;
      el.sampleNotice.classList.add('hidden');
    });

    // Export CSV & Clear
    el.exportCsvBtn.addEventListener('click', exportCsv);
    el.clearAllBtn.addEventListener('click', () => {
      if (!state.exams.length) return;
      if (confirm('Clear all exam forms currently listed?')) {
        state.exams = [];
        state.unparsed = [];
        saveState();
        render();
        showToast('List cleared');
      }
    });

    // Manual Add Modal
    const openModal = () => {
      el.manualModal.classList.remove('hidden');
      el.mTitle.focus();
    };
    const closeModal = () => {
      el.manualModal.classList.add('hidden');
      el.manualForm.reset();
    };
    el.openManualBtn.addEventListener('click', openModal);
    el.closeManualModal.addEventListener('click', closeModal);
    el.cancelManualModal.addEventListener('click', closeModal);
    el.manualModal.addEventListener('click', e => {
      if (e.target === el.manualModal) closeModal();
    });

    el.manualForm.addEventListener('submit', e => {
      e.preventDefault();
      const title = el.mTitle.value.trim();
      const lastDate = el.mLastDate.value;
      if (!title || !lastDate) return;
      const entry = {
        id: makeId(title, lastDate, 'manual'),
        title,
        organization: el.mOrg.value.trim() || inferOrg(title, 'Manual Entry'),
        category: el.mCategory.value,
        startDate: el.mStartDate.value || '',
        lastDate,
        feeLastDate: el.mFeeDate.value || '',
        totalPosts: el.mPosts.value.trim(),
        url: sanitizeUrl(el.mUrl.value.trim()),
        source: 'Manual',
        rawLastDateText: `Added manually (${formatDisplayDate(lastDate)})`,
        isSample: false,
        addedAt: Date.now()
      };
      state.exams.unshift(entry);
      saveState();
      closeModal();
      render();
      showToast('Exam form saved');
    });

    // Keyboard shortcut: "/" focuses search, Esc closes modal
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !el.manualModal.classList.contains('hidden')) {
        closeModal();
      } else if (e.key === '/' && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'TEXTAREA') {
        e.preventDefault();
        el.searchInput.focus();
      }
    });
  }

  /* ------------------------------------------------------------------------
     Boot
     ------------------------------------------------------------------------ */
  function init() {
    initTheme();
    loadState();
    el.targetDateInput.value = state.targetDate;
    bindEvents();
    render();
    checkServerHealth();
  }

  init();
})();
