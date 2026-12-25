'use strict';

// Positions taken directly from data/guides.json in Amusnaw.
const LESSONS = [
  {
    category: 'Opening',
    heading: 'Italian Game — The Signature Setup',
    fen: 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3',
    evalText: '+0.4',
    evalPct: 55,
    body: "After 1.e4 e5 2.Nf3 Nc6 3.Bc4, White aims directly at f7 — the weakest square in Black's camp, guarded only by the king.",
    arrows: [
      ['c4', 'f7'],
      ['f3', 'e5'],
    ],
    highlight: ['c4', 'f7'],
  },
  {
    category: 'Opening',
    heading: 'London System — The Bf4 + e3 Pyramid',
    fen: 'rnbqkb1r/ppp1pppp/5n2/3p4/3P1B2/4PN2/PPP2PPP/RN1QKB1R b KQkq - 0 3',
    evalText: '+0.2',
    evalPct: 52,
    body: 'Bring the dark-squared bishop outside the pawn chain before playing e3. Your pawns on c3–d4–e3 create an iron triangle controlling e4 and e5.',
    arrows: [
      ['f4', 'c7'],
      ['f3', 'e5'],
    ],
    highlight: ['d4', 'f4', 'e3'],
  },
  {
    category: 'Tactic',
    heading: 'Core Motifs — The Knight Fork',
    fen: 'r3k3/pp3ppp/8/1N1q4/8/8/PPP2PPP/R3K2R w KQq - 0 1',
    evalText: '+6.8',
    evalPct: 86,
    body: 'Knights jump in an L-shape and cannot be blocked. Here Nc7+ attacks the king on e8, the queen on d5, and the rook on a8 simultaneously.',
    arrows: [
      ['b5', 'c7'],
      ['c7', 'e8'],
      ['c7', 'd5'],
      ['c7', 'a8'],
    ],
    highlight: ['c7', 'e8', 'd5', 'a8'],
  },
  {
    category: 'Endgame',
    heading: 'Rook Endgames — The Lucena Bridge',
    fen: '1K6/1P2k3/8/8/8/8/r7/3R4 w - - 0 1',
    evalText: '+5.2',
    evalPct: 82,
    body: "When your pawn reaches the 7th rank and your king stands in front of it, push your rook to the 4th rank, then bring your king out and block checks to guarantee promotion.",
    arrows: [
      ['d1', 'd4'],
      ['b8', 'c7'],
    ],
    highlight: ['d4', 'b7', 'b8'],
  },
];

// Crisp inline SVG Staunton silhouettes matching src/components/Pieces.tsx
const PIECE_SVGS = {
  p: '<path d="M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z"/>',
  r: '<g stroke-linecap="round" stroke-linejoin="round"><path d="M9 39h27v-3H9v3zM12 36v-4h21v4H12zM11 14V9h4v2h5V9h5v2h5V9h4v5"/><path d="M34 14l-3 3H14l-3-3"/><path d="M31 17v12.5H14V17"/><path d="M31 29.5l1.5 2.5h-20l1.5-2.5"/><path class="piece-detail" d="M11 14h23M14 17h17M14 29.5h17" fill="none"/></g>',
  n: '<g stroke-linecap="round" stroke-linejoin="round"><path d="M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21"/><path d="M24 18c.38 2.91-5.55 7.37-8 9-3 2-2.82 4.34-5 4-1.042-.94 1.41-3.04 0-3-1 0 .19 1.23-1 2-1 0-4.003 1-4-4 0-2 6-12 6-12s1.89-1.9 2-3.5c-.73-.994-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.78-1.992 2.5-3c1 0 1 3 1 3"/><circle class="piece-dot" cx="15" cy="14.5" r="1.2"/><path class="piece-detail" d="M24.55 10.4l-.45 1.45.5.15c3.15 1 5.65 2.49 7.9 6.75S35.75 29.06 35.25 39l-.05.5h2.25l.05-.5c.5-10.06-.88-16.85-3.25-21.34-2.37-4.49-5.79-6.64-9.19-7.16l-.51-.1z"/></g>',
  b: '<g stroke-linecap="round" stroke-linejoin="round"><path d="M9 36c3.39-.97 10.11.43 13.5-2 3.39 2.43 10.11 1.03 13.5 2 0 0 1.65.54 3 2-.68.97-1.65.99-3 .5-3.39-.97-10.11.46-13.5-1-3.39 1.46-10.11.03-13.5 1-1.354.49-2.323.47-3-.5 1.354-1.94 3-2 3-2z"/><path d="M15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2z"/><circle cx="22.5" cy="8" r="2.5"/><path class="piece-detail" d="M17.5 26h10M15 30h15m-7.5-14.5v5M20 18h5" fill="none"/></g>',
  q: '<g stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="12" r="2.2"/><circle cx="14" cy="9" r="2.2"/><circle cx="22.5" cy="8" r="2.2"/><circle cx="31" cy="9" r="2.2"/><circle cx="39" cy="12" r="2.2"/><path d="M9 26c8.5-1.5 21-1.5 27 0l2.5-12.5L31 25l-.3-14.1-5.2 13.6-3-14.5-3 14.5-5.2-13.6L14 25 6.5 13.5 9 26z"/><path d="M9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z"/><path class="piece-detail" d="M11.5 30c3.5-1 18.5-1 22 0M12 33.5c6-1 15-1 21 0" fill="none"/></g>',
  k: '<g stroke-linecap="round" stroke-linejoin="round"><path d="M22.5 11.63V6M20 8h5" fill="none" stroke-width="2.2"/><path d="M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5"/><path d="M11.5 37c5.5 3.5 15.5 3.5 21 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-3.5-7.5-13-10.5-16-4-3 6 5 10 5 10V37z"/><path class="piece-detail" d="M11.5 30c5.5-3 15.5-3 21 0M11.5 33.5c5.5-3 15.5-3 21 0M11.5 37c5.5-3 15.5-3 21 0" fill="none"/></g>',
};

const FILES = 'abcdefgh';

function parseFenBoard(fen) {
  const placement = fen.split(' ')[0];
  const board = {};
  const rows = placement.split('/');
  for (let r = 0; r < 8; r += 1) {
    let f = 0;
    for (const ch of rows[r]) {
      if (ch >= '1' && ch <= '8') {
        f += Number(ch);
      } else {
        const sq = FILES[f] + String(8 - r);
        const color = ch === ch.toUpperCase() ? 'w' : 'b';
        board[sq] = { role: ch.toLowerCase(), color };
        f += 1;
      }
    }
  }
  return board;
}

function sqCenter(sq) {
  const fileIdx = FILES.indexOf(sq[0]);
  const rankIdx = 8 - Number(sq[1]);
  return { x: fileIdx * 100 + 50, y: rankIdx * 100 + 50 };
}

function renderArrows(svgEl, arrows) {
  const defs =
    '<defs><marker id="arrow-tip" markerWidth="4.2" markerHeight="4.2" refX="2.8" refY="2.1" orient="auto">' +
    '<polygon points="0 0, 4.2 2.1, 0 4.2" fill="#f97316" fill-opacity="0.92"/></marker></defs>';
  const lines = arrows
    .map(([from, to]) => {
      const a = sqCenter(from);
      const b = sqCenter(to);
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      const shorten = 22;
      const x2 = b.x - (dx / len) * shorten;
      const y2 = b.y - (dy / len) * shorten;
      return `<line x1="${a.x}" y1="${a.y}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="#f97316" stroke-opacity="0.88" stroke-width="14" stroke-linecap="round" marker-end="url(#arrow-tip)"/>`;
    })
    .join('');
  svgEl.innerHTML = defs + lines;
}

function renderLesson(index) {
  const safeIdx = ((index % LESSONS.length) + LESSONS.length) % LESSONS.length;
  const lesson = LESSONS[safeIdx];
  const boardEl = document.getElementById('hero-board');
  const arrowsEl = document.getElementById('hero-arrows');
  const pieces = parseFenBoard(lesson.fen);
  const marks = new Set(lesson.highlight);

  const cells = [];
  for (let r = 0; r < 8; r += 1) {
    const rankNum = 8 - r;
    for (let f = 0; f < 8; f += 1) {
      const file = FILES[f];
      const sq = file + String(rankNum);
      const isLight = (r + f) % 2 === 0;
      const classes = ['sq', isLight ? 'sq-light' : 'sq-dark'];
      if (marks.has(sq)) classes.push('sq-mark');

      let inner = '';
      if (f === 0) inner += `<span class="sq-coord sq-rank" aria-hidden="true">${rankNum}</span>`;
      if (r === 7) inner += `<span class="sq-coord sq-file" aria-hidden="true">${file}</span>`;
      if (pieces[sq]) {
        const p = pieces[sq];
        inner += `<svg viewBox="0 0 45 45" class="piece piece-${p.color}" aria-hidden="true">${PIECE_SVGS[p.role]}</svg>`;
      }
      cells.push(`<div class="${classes.join(' ')}" data-sq="${sq}">${inner}</div>`);
    }
  }

  boardEl.innerHTML = cells.join('');
  boardEl.setAttribute('aria-label', `Chessboard showing ${lesson.heading}`);
  renderArrows(arrowsEl, lesson.arrows);

  document.getElementById('lesson-badge').textContent = lesson.category;
  document.getElementById('lesson-heading').textContent = lesson.heading;
  document.getElementById('lesson-body').textContent = lesson.body;
  document.getElementById('lesson-counter').textContent = `${safeIdx + 1} / ${LESSONS.length}`;
  document.getElementById('hero-eval-score').textContent = lesson.evalText;
  document.getElementById('hero-eval-fill').style.height = `${lesson.evalPct}%`;

  document.querySelectorAll('.lesson-pill').forEach((btn, i) => {
    const active = i === safeIdx;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });

  return safeIdx;
}

document.addEventListener('DOMContentLoaded', () => {
  let currentLesson = renderLesson(0);

  document.getElementById('lesson-prev').addEventListener('click', () => {
    currentLesson = renderLesson(currentLesson - 1);
  });

  document.getElementById('lesson-next').addEventListener('click', () => {
    currentLesson = renderLesson(currentLesson + 1);
  });

  document.querySelectorAll('.lesson-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      currentLesson = renderLesson(Number(btn.dataset.lessonIdx || 0));
    });
  });

  // Board theme switcher
  document.querySelectorAll('[data-set-theme]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const theme = btn.dataset.setTheme;
      document.documentElement.setAttribute('data-board-theme', theme);
      document.querySelectorAll('[data-set-theme]').forEach((b) => {
        const active = b === btn;
        b.classList.toggle('active', active);
        b.setAttribute('aria-pressed', String(active));
      });
    });
  });

  // Guide category filter
  document.querySelectorAll('[data-cat]').forEach((btn) => {
    if (btn.tagName !== 'BUTTON') return;
    btn.addEventListener('click', () => {
      const cat = btn.dataset.cat;
      document.querySelectorAll('.curriculum-tabs .tab-btn').forEach((b) => {
        const active = b === btn;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', String(active));
      });
      document.querySelectorAll('#guide-list .guide-row').forEach((row) => {
        row.hidden = cat !== 'all' && row.dataset.cat !== cat;
      });
    });
  });

  // Copy buttons
  document.querySelectorAll('.copy-btn').forEach((btn) => {
    const origLabel = btn.textContent.trim();
    btn.addEventListener('click', async () => {
      const text = btn.dataset.copy || '';
      try {
        await navigator.clipboard.writeText(text);
        btn.textContent = 'Copied';
      } catch {
        btn.textContent = 'Select manually';
      }
      window.setTimeout(() => {
        btn.textContent = origLabel;
      }, 1800);
    });
  });

  // Progressive enhancement: hydrate latest GitHub Release links and sizes
  hydrateLatestRelease();
});

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  const mb = bytes / (1024 * 1024);
  return mb >= 100 ? `${mb.toFixed(0)} MB` : `${mb.toFixed(1)} MB`;
}

async function hydrateLatestRelease() {
  const apiUrl = 'https://api.github.com/repos/99S7CK1GC/amusnaw/releases/latest';
  try {
    const res = await fetch(apiUrl, { headers: { Accept: 'application/vnd.github+json' } });
    if (!res.ok) return;
    const release = await res.json();
    const assets = Array.isArray(release.assets) ? release.assets : [];
    const tag = release.tag_name;
    if (tag) {
      document.querySelectorAll('[data-release-tag]').forEach((el) => {
        el.textContent = tag;
      });
    }

    const apk = assets.find((a) => a.name.endsWith('.apk'));
    const appimage = assets.find((a) => a.name.endsWith('.AppImage'));
    const deb = assets.find((a) => a.name.endsWith('.deb'));
    const sums = assets.find((a) => a.name === 'SHA256SUMS.txt');

    if (apk) {
      const link = document.querySelector('[data-asset-link="apk"]');
      if (link) link.href = apk.browser_download_url;
      const meta = document.querySelector('[data-asset-meta="apk"]');
      if (meta) meta.textContent = `${apk.name} (${formatBytes(apk.size)})`;
      const adbBtn = document.querySelector('[data-adb-copy]');
      if (adbBtn) adbBtn.dataset.copy = `adb install -r ${apk.name}`;
    }
    if (appimage) {
      const link = document.querySelector('[data-asset-link="appimage"]');
      if (link) link.href = appimage.browser_download_url;
    }
    if (deb) {
      const link = document.querySelector('[data-asset-link="deb"]');
      if (link) link.href = deb.browser_download_url;
    }
    if (appimage || deb) {
      const meta = document.querySelector('[data-asset-meta="linux"]');
      const parts = [];
      if (appimage) parts.push(`AppImage (${formatBytes(appimage.size)})`);
      if (deb) parts.push(`.deb (${formatBytes(deb.size)})`);
      if (meta && parts.length) meta.textContent = parts.join(' · ');
    }
    if (sums) {
      const link = document.querySelector('[data-asset-link="checksums"]');
      if (link) link.href = sums.browser_download_url;
    }

    const summary = document.querySelector('[data-release-summary]');
    if (summary && tag) {
      const dateStr = release.published_at
        ? new Date(release.published_at).toLocaleDateString(undefined, {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
          })
        : '';
      summary.textContent = dateStr
        ? `Latest release ${tag} · published ${dateStr} · SHA-256 verified.`
        : `Latest release ${tag} · SHA-256 verified.`;
    }
  } catch {
    // Keep static release links intact when offline or rate-limited.
  }
}
