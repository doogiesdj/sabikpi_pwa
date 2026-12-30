// 앱 셸: 사이드바 메뉴, 해시 라우팅, 차트 생명주기(생성·크기조정·해제).
(function () {
  const V = window.BK_VIEWS;
  const { fmt } = window.BK_CHARTS;
  const main = document.getElementById('view');
  const nav = document.getElementById('nav');
  const titleEl = document.getElementById('page-title');
  const shell = document.querySelector('.shell');
  const status = (avg) => window.BK_METRICS.statusOf(avg);

  let charts = [];

  function fail(message) {
    main.innerHTML = `<section class="error-box"><h1>대시보드를 열 수 없습니다</h1><p>${V.esc(message)}</p>
      <p>js/data.js 파일이 있는지 확인하고, 없으면 <code>python scripts/build_data.py</code>를 실행한 뒤 새로고침하세요.</p></section>`;
  }

  if (!window.BK_DATA || !window.echarts) {
    fail(!window.echarts ? '차트 라이브러리(vendor/echarts.min.js)를 불러오지 못했습니다.' : '데이터 파일(js/data.js)을 불러오지 못했습니다.');
    return;
  }

  const model = window.BK_METRICS.build(window.BK_DATA);

  // 실제 통계가 일부 들어오면 상단·사이드바 안내 문구를 바꾼다.
  if (model.overall.real > 0) {
    const set = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };
    const { real, total, simulated } = model.overall;
    const mock = total - real;
    set('data-chip', `실적 ${real}개 실제 값${mock ? ` · ${mock}개 예시${simulated ? `(모의 회신 ${simulated})` : ''}` : ''} · 목표치 예시`);
    set('side-badge', mock ? '실제·예시 혼합' : '목표치는 예시');
    set('side-note', `${total}개 지표 중 ${real}개의 실적은 공개 통계로 확인한 실제 값이고, ${mock ? '나머지 실적과 ' : ''}모든 목표치는 예시 값입니다. 지표 카드의 '실제 연도' 표시와 지표 정의서에서 출처를 확인하세요.`);
  }

  const routes = [
    { hash: '#overview', label: '종합 현황', icon: 'overview', render: () => V.overview(model) },
    { hash: '#ask', label: '군정 질의응답', icon: 'chat', render: () => V.askPage(), after: bindAsk },
    ...model.domains.map((d) => ({ hash: `#${d.id}`, label: d.name, icon: d.icon, avg: d.avg, render: () => V.domain(d, model) })),
    { hash: '#catalog', label: '지표 정의서', icon: 'book', render: () => V.catalog(model), after: bindCatalog },
    { hash: '#ontology', label: '온톨로지 그래프', icon: 'graph', render: () => V.ontology() },
  ];

  nav.innerHTML = routes.map((r, i) => `${r.hash === `#${model.domains[0].id}` ? '<p class="nav-group">분야</p>' : ''}${r.hash === '#catalog' ? '<p class="nav-group">자료</p>' : ''}
    <a class="nav-item" href="${r.hash}" data-hash="${r.hash}" title="${V.esc(r.label)}" aria-label="${V.esc(r.label)}">${V.icon(r.icon)}<span>${V.esc(r.label)}</span>
    ${r.avg != null ? `<em class="nav-rate ${status(r.avg)}">${fmt(r.avg)}%</em>` : ''}</a>`).join('');

  // 그래프 등장 애니메이션: 분야 → 지표 → AX 사업 → 개념 순으로 노드를 더해 간다.
  const STAGES = Object.freeze([[0], [0, 1], [0, 1, 2], [0, 1, 2, 3, 4]]);
  const STAGE_MS = 900;
  let stageTimers = [];

  function stopStages() {
    stageTimers.forEach(clearTimeout);
    stageTimers = [];
  }

  function playStages(chart, option) {
    stopStages();
    const [{ data, links }] = option.series;
    const show = (kinds) => {
      const nodes = data.filter((n) => kinds.includes(n.category));
      const ids = new Set(nodes.map((n) => n.id));
      chart.setOption({ series: [{ data: nodes, links: links.filter((l) => ids.has(l.source) && ids.has(l.target)) }] });
    };
    chart.clear();
    chart.setOption({ ...option, series: [{ ...option.series[0], data: [], links: [] }] });
    stageTimers = STAGES.map((kinds, i) => setTimeout(() => show(kinds), i * STAGE_MS));
  }

  function disposeCharts() {
    stopStages();
    stopVoice();
    charts.forEach((c) => c.dispose());
    charts = [];
  }

  // ---------- 관광지 KPI 팝업 ----------
  const dialog = document.getElementById('poi-dialog');
  const dialogBody = document.getElementById('poi-dialog-body');

  function openPoi(name) {
    const site = model.poiSites[name];
    if (!site || !dialog) return;
    const geoPoi = window.BK_GEO ? window.BK_GEO.poi.find((p) => p.name === name) : null;
    dialogBody.innerHTML = V.poiDetail(site, geoPoi);
    if (!dialog.open) dialog.showModal();
    dialogBody.querySelector('[data-close]').focus();
  }

  if (dialog) {
    dialog.addEventListener('click', (e) => {
      // 바깥(배경)을 누르거나 닫기 버튼을 누르면 닫는다.
      if (e.target === dialog || e.target.closest('[data-close]')) dialog.close();
    });
  }
  main.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-poi]');
    if (btn) openPoi(btn.dataset.poi);
  });

  const CLICK_HANDLERS = Object.freeze({
    poi: (params) => {
      if (params.componentType === 'series' && /scatter/i.test(params.seriesType)) openPoi(params.name);
    },
  });

  // 지도: 끌어서 이동·두 손가락으로 확대(roam)에 더해, 휴대폰에서 쓰기 쉬운 확대·축소·원래대로 버튼을 단다.
  const ZOOM_STEP = 1.6;
  function addMapControls(el, chart, option) {
    const bar = document.createElement('div');
    bar.className = 'map-ctrl';
    bar.innerHTML = '<button type="button" data-z="in" aria-label="지도 확대">+</button>'
      + '<button type="button" data-z="out" aria-label="지도 축소">−</button>'
      + '<button type="button" data-z="reset" aria-label="지도 원래대로">↺</button>';
    bar.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      if (btn.dataset.z === 'reset') { chart.setOption(option, true); return; }
      const geo = chart.getOption().geo[0];
      const { min, max } = geo.scaleLimit || { min: 1, max: 8 };
      const zoom = (geo.zoom || 1) * (btn.dataset.z === 'in' ? ZOOM_STEP : 1 / ZOOM_STEP);
      chart.setOption({ geo: [{ zoom: Math.min(max, Math.max(min, zoom)) }] });
    });
    el.appendChild(bar);
  }

  function mountCharts(options, clicks = {}) {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    main.querySelectorAll('[data-chart]').forEach((el) => {
      const option = options[el.dataset.chart];
      if (!option) return;
      const chart = window.echarts.init(el, null, { renderer: 'canvas' });
      const replay = main.querySelector(`[data-replay="${el.dataset.chart}"]`);
      if (reduce) chart.setOption({ ...option, animation: false });
      else if (replay) {
        playStages(chart, option);
        replay.addEventListener('click', () => playStages(chart, option));
      } else chart.setOption(option);
      if (reduce && replay) replay.hidden = true;
      const handler = CLICK_HANDLERS[clicks[el.dataset.chart]];
      if (handler) chart.on('click', handler);
      if (option.geo) addMapControls(el, chart, option);
      charts = [...charts, chart];
    });
  }

  // ---------- 군정 질의응답 ----------
  let history = []; // 다른 메뉴에 다녀와도 대화가 남는다(새로고침하면 지워진다)

  // 음성 입력: 브라우저의 음성 인식을 쓴다. 지원하지 않으면 버튼을 숨긴 채 안내만 남긴다.
  const MIC_HINT = '말하기를 누르고 질문하세요. 음성은 브라우저 회사의 인식 서버로 전송될 수 있습니다.';
  const MIC_ERRORS = Object.freeze({
    'not-allowed': '마이크 사용이 차단되어 있습니다. 주소창의 마이크 설정에서 허용해 주세요.',
    'service-not-allowed': '이 브라우저에서는 음성 인식 서비스를 쓸 수 없습니다.',
    'audio-capture': '마이크를 찾지 못했습니다. 연결 상태를 확인해 주세요.',
    'no-speech': '말소리가 들리지 않았습니다. 다시 눌러 말씀해 주세요.',
    network: '음성 인식 서버에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.',
  });
  let listening = null;

  function stopVoice() {
    if (!listening) return;
    const rec = listening;
    listening = null;
    rec.abort();
  }

  function bindVoice(input, submit) {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) return;
    const btn = document.getElementById('qa-mic');
    const note = document.getElementById('qa-mic-note');
    btn.hidden = false;
    note.textContent = MIC_HINT;
    const idle = (message) => {
      listening = null;
      btn.textContent = '말하기';
      btn.setAttribute('aria-pressed', 'false');
      note.textContent = message;
    };

    btn.addEventListener('click', () => {
      if (listening) { listening.stop(); return; } // 다시 누르면 지금까지 들은 말로 끝낸다
      const rec = new Recognition();
      let heard = '';
      let problem = '';
      rec.lang = 'ko-KR';
      rec.interimResults = true;
      rec.onresult = (e) => {
        heard = Array.from(e.results).map((r) => r[0].transcript).join('');
        input.value = heard;
      };
      rec.onerror = (e) => { problem = MIC_ERRORS[e.error] || '음성을 인식하지 못했습니다. 다시 시도해 주세요.'; };
      rec.onend = () => {
        if (listening !== rec) return; // 다른 화면으로 옮겨 중단한 경우
        idle(problem || MIC_HINT);
        if (!problem && heard.trim()) { submit(heard); input.value = ''; }
      };
      try {
        rec.start();
      } catch (err) {
        idle('음성 입력을 시작하지 못했습니다. 다시 시도해 주세요.');
        return;
      }
      listening = rec;
      btn.textContent = '듣는 중';
      btn.setAttribute('aria-pressed', 'true');
      note.textContent = '듣고 있습니다. 말을 마치면 자동으로 질문합니다.';
    });
  }

  function bindAsk() {
    const log = document.getElementById('qa-log');
    const form = document.getElementById('qa-form');
    const input = document.getElementById('qa-input');
    const chart = window.echarts.init(document.getElementById('qa-graph'), null, { renderer: 'canvas' });
    charts = [...charts, chart];

    const showEvidence = (ids) => {
      const onto = window.BK_ONTO;
      const keep = new Set(ids);
      const graph = onto ? { nodes: onto.nodes.filter((n) => keep.has(n.id)), links: onto.links.filter((l) => keep.has(l.source) && keep.has(l.target)) } : null;
      chart.clear();
      document.getElementById('qa-evidence-note').textContent = graph && graph.nodes.length
        ? `답에 쓴 노드 ${graph.nodes.length}개, 관계 ${graph.links.length}개` : '보여줄 그래프 근거가 없습니다';
      if (!graph || !graph.nodes.length) return;
      const option = window.BK_CHARTS.ontologyGraph(graph);
      chart.setOption({ ...option, legend: { show: false }, series: [{ ...option.series[0], zoom: 0.8, label: { ...option.series[0].label, formatter: (p) => p.data.code || p.name } }] });
    };
    const draw = () => {
      log.innerHTML = V.ask(history);
      // 긴 답은 첫 줄부터 읽히도록 마지막 질문을 맨 위에 둔다.
      if (log.lastElementChild) log.scrollTop += log.lastElementChild.getBoundingClientRect().top - log.getBoundingClientRect().top;
      if (history.length) showEvidence(history[history.length - 1].reply.evidence);
    };
    const submit = (question) => {
      const text = question.trim();
      if (!text) return;
      history = [...history, { question: text, reply: window.BK_ASK.answer(text, model, window.BK_ONTO) }];
      draw();
    };
    form.addEventListener('submit', (e) => { e.preventDefault(); submit(input.value); input.value = ''; });
    main.querySelectorAll('[data-example]').forEach((b) => b.addEventListener('click', () => submit(b.textContent)));
    bindVoice(input, submit);
    draw();
  }

  function bindCatalog() {
    const body = document.getElementById('cat-body');
    const count = document.getElementById('cat-count');
    const dom = document.getElementById('cat-domain');
    const st = document.getElementById('cat-status');
    const q = document.getElementById('cat-q');
    const apply = () => {
      const needle = q.value.trim().toLowerCase();
      const rows = model.kpis.filter((k) => (!dom.value || k.domain === dom.value) && (!st.value || k.status === st.value)
        && (!needle || [k.name, k.definition, k.rationale, k.source, k.kpi_id].join(' ').toLowerCase().includes(needle)));
      body.innerHTML = rows.length ? V.catalogRows(rows) : '<tr><td colspan="10" class="empty">조건에 맞는 지표가 없습니다. 검색어나 필터를 바꿔 보세요.</td></tr>';
      count.textContent = `${rows.length}개 지표`;
    };
    [dom, st].forEach((el) => el.addEventListener('change', apply));
    q.addEventListener('input', apply);
    apply();
  }

  // 전체 화면 보기: 카드를 브라우저 창 전체로 키운다. 버튼을 다시 누르거나 Esc 로 돌아온다.
  function setFull(id, on) {
    const card = document.getElementById(`card-${id}`);
    const btn = main.querySelector(`[data-full="${id}"]`);
    if (!card || !btn) return;
    card.classList.toggle('is-full', on);
    document.body.classList.toggle('has-full', on);
    btn.textContent = on ? '전체 화면 닫기' : '전체 화면';
    btn.setAttribute('aria-pressed', String(on));
    charts.forEach((c) => c.resize());
  }
  main.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-full]');
    if (btn) setFull(btn.dataset.full, btn.getAttribute('aria-pressed') !== 'true');
  });
  window.addEventListener('keydown', (e) => {
    const btn = main.querySelector('[data-full][aria-pressed="true"]');
    if (e.key === 'Escape' && btn) setFull(btn.dataset.full, false);
  });
  window.addEventListener('resize', () => {
    if (document.body.classList.contains('has-full')) charts.forEach((c) => c.resize());
  });

  function render() {
    document.body.classList.remove('has-full');
    const route = routes.find((r) => r.hash === location.hash) || routes[0];
    disposeCharts();
    let view;
    try {
      view = route.render();
    } catch (err) {
      fail(err instanceof Error ? err.message : '화면을 그리는 중 알 수 없는 오류가 났습니다.');
      return;
    }
    main.innerHTML = view.html;
    titleEl.textContent = view.title;
    document.title = `${view.title} | 부여군 KPI 대시보드`;
    nav.querySelectorAll('.nav-item').forEach((a) => {
      const isActive = a.dataset.hash === route.hash;
      a.classList.toggle('active', isActive);
      if (isActive) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    mountCharts(view.charts, view.clicks);
    if (route.after) route.after();
    shell.classList.remove('nav-open');
    main.scrollTop = 0;
    window.scrollTo(0, 0);
  }

  document.getElementById('nav-toggle').addEventListener('click', () => shell.classList.toggle('nav-open'));
  document.getElementById('nav-scrim').addEventListener('click', () => shell.classList.remove('nav-open'));
  window.addEventListener('hashchange', () => {
    if (dialog && dialog.open) dialog.close(); // 다른 메뉴로 가면 팝업을 닫는다(글꼴 재렌더 때는 유지)
    render();
  });

  let resizeTimer = null;
  new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => charts.forEach((c) => c.resize()), 120);
  }).observe(main);

  // 먼저 바로 그리고, 웹폰트가 늦게 도착하면 한 번 더 그려 캔버스 글자를 새 글꼴로 맞춘다.
  render();
  if (document.fonts && document.fonts.status !== 'loaded') {
    document.fonts.ready.then(() => render()).catch(() => { /* 대체 글꼴로 이미 그려져 있으므로 무시해도 화면은 유지된다 */ });
  }
})();
