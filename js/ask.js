// 군정 질의응답: 자연어 질문을 해석해 지식그래프(BK_ONTO)와 지표 데이터(model)에서 답을 만든다.
// 외부 서비스를 쓰지 않는다. 데이터에 없는 내용은 만들지 않고 "답할 수 없다"고 알린다.
(function () {
  const METRIC_URI = (kind, key) => `https://doogiesdj.github.io/sabikpi_static_roo/id/${kind}/${key}`;
  const DOMAIN_URI = { pop: 'population', tour: 'tourism', agri: 'agriculture', econ: 'economy', care: 'welfare', env: 'environment' };

  const DOMAIN_WORDS = {
    pop: ['인구', '정주', '지방소멸'],
    tour: ['관광', '역사문화', '문화유산'],
    agri: ['농업', '농촌', '농가', '농민', '농사'],
    econ: ['경제', '일자리', '재정', '소상공인', '상권'],
    care: ['복지', '보건', '의료', '건강', '돌봄', '어르신', '노인'],
    env: ['환경', '안전', '탄소', '에너지'],
  };

  // 지표를 부르는 말. 긴 말이 먼저 맞으면 그 지표로 본다.
  const KPI_WORDS = {
    P1: ['주민등록인구', '등록인구'], P2: ['귀농', '귀촌'], P3: ['출산율', '출생'], P4: ['청년인구', '청년비중', '청년비율'],
    P5: ['생활인구', '체류인구'], T1: ['관광객수', '연간관광객', '관광객몇', '관광객은몇', '관광객은얼마', '관광객이몇', '방문객수'],
    T2: ['숙박', '체류형'], T3: ['지출액', '1인당지출', '관광소비', '객단가'], T4: ['백제문화제'], T5: ['만족도'],
    A1: ['농가소득', '농가평균소득', '농민소득'], A2: ['굿뜨래브랜드', '굿뜨래매출', '브랜드매출'], A3: ['스마트팜'],
    A4: ['청년농', '영농정착'], A5: ['학교급식'],
    E1: ['고용률', '취업률'], E2: ['굿뜨래페이', '지역화폐'], E3: ['종사자', '사업체'], E4: ['산업단지', '산단', '분양률'],
    E5: ['재정자립'],
    W1: ['노인일자리'], W2: ['미충족의료', '병원못'], W3: ['검진', '수검률'], W4: ['응급실'], W5: ['응급안전', '독거'],
    V1: ['온실가스', '탄소배출'], V2: ['재생에너지', '태양광'], V3: ['재활용', '폐기물', '쓰레기'], V4: ['교통사고'], V5: ['안전지수', '안전등급'],
  };

  const EXAMPLES = Object.freeze([
    '지금 가장 부진한 지표는 뭐야?',
    '인구 분야 현황 알려줘',
    '재정자립도는 어때?',
    '바로 시작할 수 있는 AI 사업은?',
    'AI 사업에 부족한 데이터는 뭐야?',
    '고령화가 심한 읍면은 어디야?',
  ]);

  const norm = (s) => String(s || '').toLowerCase().replace(/[\s·.,?!~'"()\-]/g, '');
  const has = (q, words) => words.some((w) => q.includes(w));

  // 받침이 있으면 '은', 없으면 '는'. 괄호 설명은 빼고 마지막 한글을 본다.
  const topic = (word) => {
    const code = word.replace(/\([^)]*\)/g, '').trim().slice(-1).charCodeAt(0);
    return `${word}${code >= 0xac00 && code <= 0xd7a3 && (code - 0xac00) % 28 ? '은' : '는'}`;
  };

  function answer(question, model, onto) {
    const { fmt, STATUS_LABEL } = window.BK_CHARTS;
    const q = norm(question);
    const nodes = onto ? onto.nodes : [];
    const links = onto ? onto.links : [];
    const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
    const out = (id) => links.filter((l) => l.source === id);
    const into = (id) => links.filter((l) => l.target === id);
    const projects = nodes.filter((n) => n.kind === 'project');

    const kpiUri = (k) => METRIC_URI('indicator', k.kpi_id);
    const domainUri = (d) => METRIC_URI('domain', DOMAIN_URI[d.id]);
    const domainOf = (k) => model.domains.find((d) => d.name === k.domain);
    const year = (k) => (k.isReal ? `${k.dataYear}년 실제 값` : '예시 값');
    const val = (k) => `${fmt(k.actual_2025, 2)}${k.unit}`;
    const line = (k) => `${k.name} ${val(k)} (목표 대비 ${fmt(k.rate)}%, ${STATUS_LABEL[k.status]}, ${year(k)})`;
    const projectsFor = (domain) => projects.filter((p) => out(p.id).some((l) => l.target === domainUri(domain)));
    const TARGET_NOTE = '목표치는 예시 값이라 달성률과 상태는 참고용입니다.';
    const reply = (title, lines, evidence = [], notes = [], sources = []) => ({ title, lines, evidence: [...new Set(evidence)], notes, sources });

    const domain = model.domains.find((d) => has(q, DOMAIN_WORDS[d.id]));
    const kpi = model.kpis
      .flatMap((k) => [...(KPI_WORDS[k.kpi_id] || []), norm(k.name), norm(k.kpi_id)].map((w) => ({ k, w })))
      .filter(({ w }) => w && q.includes(w))
      .sort((a, b) => b.w.length - a.w.length)[0]?.k;

    const project = projects.find((p, i) => q.includes(norm(p.name)) || q.includes(`${i + 1}번사업`))
      || projects.find((p) => has(q, [['행정업무비서', '업무비서'], ['행정지식'], ['에이전트', '자동화'], ['조례분석', '법령', '조례', '규제'],
        ['민원'], ['통합돌봄', '맞춤형복지'], ['주민참여', '주민주권'], ['소상공인'], ['도시관리', '생활안전플랫폼'], ['의사결정']][projects.indexOf(p)] || []));
    const asksProject = has(q, ['ai', 'ax', '인공지능', '사업계획', '추진사업', '플랫폼', '서비스']) && !has(q, ['사업체']);
    const asksData = has(q, ['데이터', '자료', '개념']) && has(q, ['부족', '없', '필요', '확보', '모아']);

    // 1) 사업에 필요한데 아직 없는 데이터
    if (asksData && !project) {
      const planned = nodes.filter((n) => n.kind === 'planned')
        .map((n) => ({ n, users: into(n.id).filter((l) => l.label === '필요 개념').map((l) => byId[l.source]) }))
        .filter((x) => x.users.length).sort((a, b) => b.users.length - a.users.length);
      return reply(`AX 사업에 필요하지만 아직 없는 데이터가 ${planned.length}가지입니다`,
        planned.map(({ n, users }) => `${n.name}: ${users.map((u) => u.name).join(', ')}`),
        planned.flatMap(({ n, users }) => [n.id, ...users.map((u) => u.id)]), ['여러 사업이 함께 쓰는 데이터부터 적었습니다.']);
    }

    // 2) 특정 AX 사업 (지표를 묻는 말이 분명하면 지표를 우선한다)
    if (project && (!kpi || asksProject)) {
      const rel = out(project.id);
      const need = rel.filter((l) => l.label === '필요 개념').map((l) => byId[l.target]);
      const before = rel.filter((l) => l.label === '선행 사업').map((l) => byId[l.target]);
      const uses = rel.filter((l) => l.label === '활용 분야').map((l) => byId[l.target]);
      const missing = need.filter((n) => n.kind === 'planned');
      return reply(project.name, [
        project.desc,
        `데이터 준비도: ${project.note}`,
        `공무원 승인: ${project.approval ? '필요' : '필수 아님'}`,
        before.length ? `먼저 해야 하는 사업: ${before.map((n) => n.name).join(', ')}` : '',
        uses.length ? `활용 분야: ${uses.map((n) => n.name).join(', ')}` : '',
        `필요한 데이터: ${need.map((n) => n.name).join(', ')}`,
        missing.length ? `이 가운데 아직 없는 것: ${missing.map((n) => n.name).join(', ')}` : '필요한 개념의 데이터는 지식그래프에 있습니다.',
      ].filter(Boolean), [project.id, ...rel.map((l) => l.target)]);
    }

    // 3) 지표 하나
    if (kpi) {
      const d = domainOf(kpi);
      const related = projectsFor(d);
      const trend = kpi.trend.filter((t) => t.value != null).map((t) => `${t.year}년 ${fmt(t.value, 2)}`).join(' → ');
      return reply(`${topic(kpi.name)} ${val(kpi)}입니다`, [
        `${year(kpi)}이며, 2025년 목표 ${fmt(kpi.target_2025, 2)}${kpi.unit} 대비 ${fmt(kpi.rate)}% (${STATUS_LABEL[kpi.status]})입니다.`,
        kpi.improved == null ? '' : `직전 값보다 ${kpi.improved ? '좋아졌습니다' : '좋아지지 않았습니다'}.`,
        trend ? `추이: ${trend}` : '',
        `2030년 목표: ${fmt(kpi.target_2030, 2)}${kpi.unit}${kpi.direction === 'down' ? ' (낮을수록 좋음)' : ''}`,
        `정의: ${kpi.definition}`,
        `부여군에 중요한 이유: ${kpi.rationale}`,
        related.length ? `관련 AX 사업(${d.name}): ${related.map((p) => p.name).join(', ')}` : '',
      ].filter(Boolean), [kpiUri(kpi), domainUri(d), ...related.map((p) => p.id)], [TARGET_NOTE, kpi.real_note || ''].filter(Boolean),
      [{ name: kpi.source, url: kpi.source_url }]);
    }

    // 4) AX 사업 목록
    if (asksProject || has(q, ['바로시작', '승인'])) {
      let list = projects; let title = `AX 사업은 ${projects.length}개입니다`;
      if (has(q, ['바로', '당장', '우선', '먼저'])) {
        list = projects.filter((p) => p.note !== '새 데이터 확보 필요');
        title = `지금 데이터로 시작하거나 일부 시작할 수 있는 사업은 ${list.length}개입니다`;
      } else if (has(q, ['승인', '결재'])) {
        list = projects.filter((p) => p.approval);
        title = `공무원 승인이 필요한 사업은 ${list.length}개입니다`;
      } else if (domain) {
        list = projectsFor(domain);
        title = list.length ? `${domain.name} 분야 데이터를 쓰는 사업은 ${list.length}개입니다` : `${domain.name} 분야를 직접 쓰는 사업은 등록되어 있지 않습니다`;
      }
      const sorted = [...list].sort((a, b) => ['현재 데이터로 시작 가능', '일부 데이터 있음', '새 데이터 확보 필요'].indexOf(a.note)
        - ['현재 데이터로 시작 가능', '일부 데이터 있음', '새 데이터 확보 필요'].indexOf(b.note));
      return reply(title, sorted.map((p) => `${p.name}: ${p.note}`), sorted.flatMap((p) => [p.id, ...out(p.id).filter((l) => l.label !== '필요 개념').map((l) => l.target)]));
    }

    // 5) 읍·면
    if (has(q, ['읍면', '읍·면', '마을', '어느면', '고령화', '고령인구']) || model.eupmyeon.some((e) => q.includes(norm(e.name)))) {
      const one = model.eupmyeon.find((e) => q.includes(norm(e.name)));
      const row = (e) => `${e.name}: 인구 ${fmt(e.population)}명, 65세 이상 ${fmt(e.aged_pct)}%, 인구 증감 ${fmt(e.pop_change_pct)}%`;
      const list = one ? [one] : [...model.eupmyeon].sort((a, b) => (has(q, ['감소', '줄']) ? a.pop_change_pct - b.pop_change_pct : b.aged_pct - a.aged_pct)).slice(0, 5);
      const title = one ? `${one.name} 현황` : has(q, ['감소', '줄']) ? '인구가 많이 줄어든 읍·면 5곳' : '고령 인구 비율이 높은 읍·면 5곳';
      return reply(title, list.map(row), [METRIC_URI('domain', 'population')], ['읍·면 수치는 예시 값입니다. 정책 판단에 쓰면 안 됩니다.']);
    }

    // 6) 순위·상태
    const pool = domain ? domain.kpis : model.kpis;
    const scope = domain ? `${domain.name} 분야` : '전체';
    const pick = (title, list, notes) => reply(list.length ? title(list.length) : `${scope}에는 해당하는 지표가 없습니다`,
      list.map(line), list.flatMap((k) => [kpiUri(k), domainUri(domainOf(k))]), notes);
    if (has(q, ['부진', '미흡', '문제', '위험', '시급', '낮은', '뒤처', '못한', '취약', '미달'])) {
      const list = pool.filter((k) => k.status !== 'met').sort((a, b) => a.rate - b.rate).slice(0, 7);
      return pick((n) => `${scope}에서 목표에 못 미친 지표 ${n}개를 낮은 순으로 보여드립니다`, list, [TARGET_NOTE]);
    }
    if (has(q, ['잘하', '잘한', '우수', '달성', '성과좋', '높은'])) {
      const list = pool.filter((k) => k.status === 'met').sort((a, b) => b.rate - a.rate).slice(0, 7);
      return pick((n) => `${scope}에서 목표를 달성한 지표 ${n}개입니다`, list, [TARGET_NOTE]);
    }
    if (has(q, ['악화', '후퇴', '나빠', '떨어', '감소', '줄'])) {
      return pick((n) => `${scope}에서 직전 값보다 나빠지거나 제자리인 지표 ${n}개입니다`, pool.filter((k) => k.improved === false), ['직전 실제 값과 비교했습니다.']);
    }
    if (has(q, ['개선', '좋아', '늘었', '증가', '올랐'])) {
      return pick((n) => `${scope}에서 직전 값보다 좋아진 지표 ${n}개입니다`, pool.filter((k) => k.improved), ['직전 실제 값과 비교했습니다.']);
    }

    // 7) 분야·전체 현황
    if (domain) {
      const related = projectsFor(domain);
      return reply(`${domain.name} 분야의 평균 달성률은 ${fmt(domain.avg)}%입니다`, [
        `달성 ${domain.met}개, 근접 ${domain.near}개, 미흡 ${domain.poor}개`,
        ...domain.kpis.map(line),
        related.length ? `관련 AX 사업: ${related.map((p) => p.name).join(', ')}` : '',
      ].filter(Boolean), [domainUri(domain), ...domain.kpis.map(kpiUri), ...related.map((p) => p.id)], [TARGET_NOTE]);
    }
    if (has(q, ['전체', '현황', '요약', '성과', '군정', '행정', '보고', '어때'])) {
      const o = model.overall;
      return reply(`30개 핵심지표의 평균 달성률은 ${fmt(o.avg)}%입니다`, [
        `달성 ${o.met}개, 근접 ${o.near}개, 미흡 ${o.poor}개, 직전보다 개선 ${o.improved}개`,
        ...[...model.domains].sort((a, b) => a.avg - b.avg).map((d) => `${d.name}: ${fmt(d.avg)}% (미흡 ${d.poor}개)`),
      ], model.domains.map(domainUri), [TARGET_NOTE]);
    }

    return reply('지식그래프에서 답을 찾지 못했습니다', [
      '지표, 정책 분야, AX 사업, 필요한 데이터, 읍·면에 관한 질문에 답할 수 있습니다.',
      '예산, 조례 내용, 민원, 인사처럼 아직 데이터가 없는 내용은 답할 수 없습니다.',
    ]);
  }

  window.BK_ASK = Object.freeze({ answer, EXAMPLES });
})();
