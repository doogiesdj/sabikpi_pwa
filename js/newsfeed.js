// 오른쪽 '오늘의 부여 소식' 사이드바. 자료는 js/news.js(window.BK_NEWS, scripts/fetch_news.py 가 매일 생성).
// 넓은 화면에서는 늘 보이는 세 번째 열, 좁은 화면에서는 상단 '부여 소식' 버튼으로 여는 서랍이다.
(function () {
  const panel = document.getElementById('news');
  const toggle = document.getElementById('news-toggle');
  const scrim = document.getElementById('news-scrim');
  const shell = document.querySelector('.shell');
  if (!panel) return;

  const STALE_HOURS = 36; // 매일 갱신하므로 하루 반이 지나면 늦어진 것으로 본다
  const DOMAIN_ROUTES = new Set(['pop', 'tour', 'agri', 'econ', 'care', 'env']);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : '#');
  const DOW = ['일', '월', '화', '수', '목', '금', '토'];

  function fmtStamp(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getMonth() + 1}월 ${d.getDate()}일(${DOW[d.getDay()]}) ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function ago(iso, now) {
    const mins = Math.round((now - new Date(iso)) / 60000);
    if (!Number.isFinite(mins)) return '';
    if (mins < 60) return `${Math.max(mins, 1)}분 전`;
    if (mins < 60 * 24) return `${Math.round(mins / 60)}시간 전`;
    return `${Math.round(mins / 1440)}일 전`;
  }

  function item(n, i, now) {
    const tag = DOMAIN_ROUTES.has(n.domain)
      ? `<a class="nf-tag d-${esc(n.domain)}" href="#${esc(n.domain)}" title="${esc(n.domainName)} 지표 보기">${esc(n.domainName)}</a>`
      : `<span class="nf-tag d-gov">${esc(n.domainName)}</span>`;
    const related = (n.related || []).length
      ? `<details class="nf-rel"><summary>같은 소식 ${n.count}곳 보도</summary><ul>${n.related
          .map((r) => `<li><a href="${esc(safeUrl(r.url))}" target="_blank" rel="noopener noreferrer">${esc(r.press)}</a></li>`).join('')}</ul></details>`
      : '';
    return `<li class="nf-item" data-domain="${esc(n.domain)}">
      <span class="nf-no">${String(i + 1).padStart(2, '0')}</span>
      <div class="nf-body">
        <div class="nf-top">${tag}<time datetime="${esc(n.date)}">${esc(ago(n.date, now))}</time></div>
        <h3><a href="${esc(safeUrl(n.url))}" target="_blank" rel="noopener noreferrer">${esc(n.title)}</a></h3>
        ${n.summary ? `<p class="nf-sum">${esc(n.summary)}</p>` : ''}
        <p class="nf-meta">${esc(n.press)}</p>
        ${related}
      </div>
    </li>`;
  }

  function filters(items) {
    const counts = new Map();
    items.forEach((n) => counts.set(n.domain, { name: n.domainName, c: (counts.get(n.domain)?.c || 0) + 1 }));
    return `<div class="nf-filter" role="group" aria-label="분야로 거르기">
      <button type="button" class="on" data-f="all" aria-pressed="true">전체 <b>${items.length}</b></button>
      ${[...counts].map(([id, v]) => `<button type="button" data-f="${esc(id)}" aria-pressed="false">${esc(v.name.split('·')[0])} <b>${v.c}</b></button>`).join('')}
    </div>`;
  }

  function render() {
    const data = window.BK_NEWS;
    const now = new Date();
    if (!data || !Array.isArray(data.items) || !data.items.length) {
      panel.innerHTML = `<header class="nf-head"><p class="nf-kicker">매일 정리</p><h2 id="news-title">오늘의 부여 소식</h2></header>
        <p class="nf-empty">소식 자료(js/news.js)가 없습니다. <code>python scripts/fetch_news.py</code>를 실행하세요.</p>`;
      return;
    }
    const total = data.items.reduce((s, n) => s + (n.count || 1), 0);
    const stale = (now - new Date(data.updated)) / 3600000 > STALE_HOURS;
    panel.innerHTML = `
      <header class="nf-head">
        <p class="nf-kicker">매일 정리 · 부여군 언론 보도</p>
        <h2 id="news-title">오늘의 부여 소식</h2>
        <p class="nf-stamp${stale ? ' stale' : ''}">${esc(fmtStamp(data.updated))} 갱신${stale ? ' · 갱신이 늦어지고 있습니다' : ''}</p>
        <p class="nf-lede">언론사 ${total}곳의 보도를 소식 ${data.items.length}개로 묶었습니다. 여러 곳에서 다룰수록, 최근일수록 위에 놓입니다.</p>
        <button type="button" class="nf-close" aria-label="소식 닫기"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
      </header>
      ${filters(data.items)}
      <ol class="nf-list">${data.items.map((n, i) => item(n, i, now)).join('')}</ol>
      <footer class="nf-foot">출처: ${esc((data.sources || []).join(', '))} 검색 결과를 모아 자동 정리. 분야 표시는 낱말로 추정한 것이며, 기사 내용은 각 언론사에 있습니다.</footer>`;
    if (toggle) toggle.querySelector('b').textContent = data.items.length;
  }

  function setOpen(open) {
    shell.classList.toggle('news-open', open);
    if (toggle) toggle.setAttribute('aria-expanded', String(open));
    if (open) panel.querySelector('.nf-close')?.focus();
  }

  panel.addEventListener('click', (e) => {
    const btn = e.target.closest('.nf-filter button');
    if (btn) {
      const f = btn.dataset.f;
      panel.querySelectorAll('.nf-filter button').forEach((b) => { b.classList.toggle('on', b === btn); b.setAttribute('aria-pressed', String(b === btn)); });
      panel.querySelectorAll('.nf-item').forEach((li) => { li.hidden = f !== 'all' && li.dataset.domain !== f; });
      return;
    }
    if (e.target.closest('.nf-close') || e.target.closest('.nf-tag[href]')) setOpen(false);
  });
  toggle?.addEventListener('click', () => setOpen(!shell.classList.contains('news-open')));
  scrim?.addEventListener('click', () => setOpen(false));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && shell.classList.contains('news-open')) { setOpen(false); toggle?.focus(); } });

  render();
})();
