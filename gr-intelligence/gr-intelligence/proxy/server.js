/**
 * 대관팀 정책동향 모니터링 - 네이버 뉴스 API 프록시 서버
 * 
 * 실행 방법:
 *   NAVER_CLIENT_ID=xxx NAVER_CLIENT_SECRET=yyy node server.js
 * 또는 .env 파일 설정 후:
 *   node server.js
 *
 * 기본 포트: 3001
 */

const express = require('express');
const cors    = require('cors');
const axios   = require('axios');
const path    = require('path');
const fs      = require('fs');

// ── .env 파일 로드 (dotenv 없이 직접 파싱) ──
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  fs.readFileSync(envPath, 'utf8').split('\n').forEach(line => {
    const [key, ...vals] = line.split('=');h
    if (key && vals.length) process.env[key.trim()] = vals.join('=').trim();
  });
}

const app  = express();
const PORT = process.env.PORT || 3001;

// ── CORS: HTML 파일이 file:// 또는 localhost에서 열릴 수 있도록 허용 ──
app.use(cors({
  origin: (origin, cb) => cb(null, true),   // 개발 단계: 모든 origin 허용
  methods: ['GET'],
}));
app.use(express.json());
app.use(express.static(path.join(__dirname, '../client')));

// ── 로깅 미들웨어 ──
app.use((req, _res, next) => {
  console.log(`[${new Date().toLocaleTimeString('ko-KR')}] ${req.method} ${req.path} ${JSON.stringify(req.query)}`);
  next();
});

// ── 헬스체크 ──
app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    naverKeySet: !!(process.env.NAVER_CLIENT_ID && process.env.NAVER_CLIENT_SECRET),
    time: new Date().toISOString(),
  });
});

// ─────────────────────────────────────────────
// GET /api/news?query=금융위원회&display=10&sort=date
//
// query   : 검색어 (필수)
// display : 반환 건수 1~100 (기본 10)
// sort    : sim(관련도순) | date(날짜순, 기본)
// start   : 시작 위치 1~1000 (기본 1)
// ─────────────────────────────────────────────
app.get('/api/news', async (req, res) => {
  const { query, display = 10, sort = 'date', start = 1 } = req.query;

  if (!query) {
    return res.status(400).json({ error: 'query 파라미터가 필요합니다.' });
  }

  const clientId     = (process.env.NAVER_CLIENT_ID || '').trim();
  const clientSecret = (process.env.NAVER_CLIENT_SECRET || '').trim();

  console.log('[DEBUG] clientId:', JSON.stringify(clientId), 'clientSecret:', JSON.stringify(clientSecret));

  if (!clientId || !clientSecret) {
    return res.status(500).json({
      error: 'API 키 미설정',
      message: '.env 파일에 NAVER_CLIENT_ID, NAVER_CLIENT_SECRET을 설정하거나 환경변수로 전달하세요.',
    });
  }

  try {
    const { data } = await axios.get('https://openapi.naver.com/v1/search/news.json', {
      params: {
        query,
        display: Math.min(Number(display), 100),
        sort,
        start: Number(start),
      },
      headers: {
        'X-Naver-Client-Id':     clientId,
        'X-Naver-Client-Secret': clientSecret,
      },
      timeout: 8000,
    });

    // HTML 태그 및 &amp; 등 엔티티 정리
    const clean = (str = '') =>
      str.replace(/<[^>]+>/g, '').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#0?39;/g,"'").trim();

    const items = (data.items || []).map(item => ({
      title:       clean(item.title),
      description: clean(item.description),
      link:        item.link,
      pubDate:     item.pubDate,
      // pubDate -> MM/DD 형식 변환
      date: (() => {
        try {
          const d = new Date(item.pubDate);
          return `${String(d.getMonth()+1).padStart(2,'0')}/${String(d.getDate()).padStart(2,'0')}`;
        } catch { return '??/??'; }
      })(),
    }));

    res.json({
      query,
      total:   data.total,
      display: data.display,
      items,
    });

  } catch (err) {
    const status = err.response?.status || 500;
    const msg    = err.response?.data?.errorMessage || err.message;
    console.error(`[Naver API Error] ${status}: ${msg}`);
    res.status(status).json({ error: msg });
  }
});

// ─────────────────────────────────────────────
// 키워드 자동 확장 맵
// ─────────────────────────────────────────────
// ── 키워드 확장 맵 ──
// 각 키워드별로 뉴스 노출이 잘 되는 복합 검색어로 확장
// 전략: 회사명 + 뉴스성 동사/명사 결합 → 관련 기사 적중률 향상
const KW_EXPAND = {

  // ── 정책기관 ──
  '금융위원회':    ['금융위원회 규제', '금융위원회 정책 발표', '금융위 입법예고', '금융위 제도개선'],
  '금감원':        ['금감원 제재', '금감원 현장검사', '금감원 소비자경보', '금감원 분쟁조정'],
  '금융감독원':    ['금융감독원 검사결과', '금융감독원 행정조치'],
  '여신금융협회':  ['여신금융협회 통계', '여신금융협회 자율규제', '여신금융협회 카드실적'],
  '국회 금융':     ['국회 정무위 여신', '여신금융업법 개정안', '금융소비자보호법 개정'],
  '기획재정부':    ['기재부 여신금융', '기재부 세제개편 금융'],

  // ── 카드사 (복합 키워드로 관련 기사 적중률 향상) ──
  '신한카드':      ['신한카드 출시', '신한카드 제휴', '신한카드 이벤트', '신한카드 혜택'],
  '삼성카드':      ['삼성카드 출시', '삼성카드 제휴', '삼성카드 이벤트', '삼성카드 혜택'],
  '현대카드':      ['현대카드 출시', '현대카드 제휴', '현대카드 이벤트', '현대카드 혜택'],
  'KB국민카드':    ['KB국민카드 출시', 'KB카드 제휴', 'KB국민카드 이벤트', 'KB카드 혜택'],
  '롯데카드':      ['롯데카드 출시', '롯데카드 제휴', '롯데카드 이벤트'],
  '하나카드':      ['하나카드 출시', '하나카드 제휴', '하나카드 이벤트'],
  '우리카드':      ['우리카드 출시', '우리카드 제휴', '우리카드 이벤트'],
  '비씨카드':      ['비씨카드 출시', '비씨카드 제휴'],

  // ── 캐피탈사 (금융 전문지 노출이 많은 복합 키워드) ──
  '현대캐피탈':    ['현대캐피탈 할부', '현대캐피탈 리스', '현대캐피탈 대출', '현대캐피탈 금리인하'],
  'KB캐피탈':      ['KB캐피탈 자동차금융', 'KB캐피탈 리스', 'KB캐피탈 할부'],
  '신한캐피탈':    ['신한캐피탈 투자', '신한캐피탈 리스', '신한캐피탈 대출'],
  '하나캐피탈':    ['하나캐피탈 자동차', '하나캐피탈 리스', '하나캐피탈 할부'],
  '우리금융캐피탈':['우리캐피탈 자동차금융', '우리금융캐피탈 리스'],
  '롯데캐피탈':    ['롯데캐피탈 자동차', '롯데캐피탈 리스', '롯데캐피탈 할부'],
  'BNK캐피탈':     ['BNK캐피탈 자동차', 'BNK캐피탈 리스'],
  'JB우리캐피탈':  ['JB우리캐피탈 자동차', 'JB캐피탈 할부'],
  '메리츠캐피탈':  ['메리츠캐피탈 자동차금융', '메리츠캐피탈 리스'],

  // ── 렌탈사 ──
  'SK렌터카':      ['SK렌터카 구독', 'SK렌터카 법인계약', 'SK렌터카 장기렌트 출시'],
  'KT렌탈':        ['KT렌탈 장기렌트', 'KT렌탈 구독서비스'],
  '롯데렌탈':      ['롯데렌탈 장기렌트', '롯데렌탈 구독', '롯데오토케어'],
  'AJ렌터카':      ['AJ렌터카 서비스', 'AJ네트웍스 렌탈'],

  // ── 산업·이슈 복합 키워드 ──
  '자동차금융':    ['자동차금융 시장', '자동차 할부금융 동향', '캐피탈 자동차대출'],
  '오토리스':      ['오토리스 시장 현황', '자동차리스 증가', '법인 오토리스'],
  '장기렌터카':    ['장기렌터카 시장', '장기렌트 성장', '구독형 렌터카'],
  '할부금융':      ['할부금융 규제', '자동차할부 동향', '할부수수료'],
  '카드수수료':    ['카드 가맹점수수료', '수수료 인하', '카드사 수익구조'],
  '카드론':        ['카드론 규제', '카드론 금리 상한', '카드론 한도 축소'],
  '리볼빙':        ['리볼빙 수수료 규제', '리볼빙 소비자보호'],
  'BNPL':          ['BNPL 규제', '선구매후결제 시장', '빅테크 BNPL'],
  'DSR':           ['DSR 규제 강화', '총부채원리금상환비율', 'DSR 카드론'],
  '가계부채':      ['가계부채 관리방안', '가계대출 규제', '여신 가계부채'],
};

// ─────────────────────────────────────────────
// 네이버 API 단건 호출 (페이지네이션 지원)
// ─────────────────────────────────────────────
async function naverSearch(query, display, start, sort, clientId, clientSecret) {
  const { data } = await axios.get('https://openapi.naver.com/v1/search/news.json', {
    params: { query, display: Math.min(display, 100), start, sort },
    headers: { 'X-Naver-Client-Id': clientId, 'X-Naver-Client-Secret': clientSecret },
    timeout: 10000,
  });
  return data;
}

// ─────────────────────────────────────────────
// GET /api/news/batch
//
// keywords   : 쉼표 구분
// period     : 1일|1주|1개월|1분기|반기|1년
// displayPer : 키워드당 최대 수집 건수 (기본 100)
// expand     : true/false — 키워드 자동 확장 여부 (기본 true)
// ─────────────────────────────────────────────
app.get('/api/news/batch', async (req, res) => {
  const {
    keywords   = '',
    displayPer = 100,
    expand     = 'true',
    sort       = 'date',
  } = req.query;

  const baseKws = keywords.split(',').map(k => k.trim()).filter(Boolean).slice(0, 15);
  if (!baseKws.length) return res.status(400).json({ error: 'keywords 파라미터 필요' });

  const clientId     = (process.env.NAVER_CLIENT_ID     || '').trim();
  const clientSecret = (process.env.NAVER_CLIENT_SECRET || '').trim();
  if (!clientId || !clientSecret) return res.status(500).json({ error: 'API 키 미설정' });

  console.log(`[Batch] baseKws=${baseKws.length}개`);

  // ── 키워드 확장 ──
  let allKws = [...baseKws];
  if (expand === 'true') {
    baseKws.forEach(kw => {
      if (KW_EXPAND[kw]) allKws.push(...KW_EXPAND[kw]);
    });
  }
  allKws = [...new Set(allKws)]; // 중복 제거
  console.log(`[Batch] 확장 후 키워드 ${allKws.length}개`);

  const clean = (str = '') =>
    str.replace(/<[^>]+>/g,'').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#0?39;/g,"'").trim();

  const toDate = (pubDate) => {
    try {
      const d = new Date(pubDate);
      return `${String(d.getMonth()+1).padStart(2,'0')}/${String(d.getDate()).padStart(2,'0')}`;
    } catch { return '??/??'; }
  };

  const results   = [];
  const seenTitles = new Set();
  const maxPer    = Math.min(Number(displayPer), 100);

  for (const kw of allKws) {
    let collected = 0;
    let start     = 1;

    // 페이지네이션: 100건씩 수집
    while (collected < maxPer && start <= 1000) {
      const batchSize = Math.min(100, maxPer - collected);
      try {
        const data = await naverSearch(kw, batchSize, start, sort, clientId, clientSecret);
        const items = data.items || [];
        if (!items.length) break;

        for (const item of items) {
          const title = clean(item.title);
          if (seenTitles.has(title)) continue;
          seenTitles.add(title);

          results.push({
            keyword:     kw,
            title,
            description: clean(item.description),
            link:        item.link,
            pubDate:     item.pubDate,
            date:        toDate(item.pubDate),
          });
          collected++;
        }

        start += items.length;
        await new Promise(r => setTimeout(r, 80)); // API throttle
      } catch (e) {
        console.error(`  [${kw}] p${start} 오류: ${e.message}`);
        break;
      }
    }
    console.log(`  [${kw}] ${collected}건 수집`);
  }

  // 날짜 내림차순 정렬
  results.sort((a, b) => new Date(b.pubDate) - new Date(a.pubDate));

  console.log(`[Batch] 완료: 총 ${results.length}건 (중복제거 후)`);
  res.json({
    total:    results.length,
    keywords: allKws,
    items:    results,
  });
});

// ── 서버 시작 ──
app.listen(PORT, () => {
  console.log('');
  console.log('┌─────────────────────────────────────────────┐');
  console.log('│   대관팀 정책동향 뉴스 API 프록시 서버 가동  │');
  console.log(`│   http://localhost:${PORT}                       │`);
  console.log('└─────────────────────────────────────────────┘');
  console.log('');
  console.log('  헬스체크  : GET /health');
  console.log('  단건 검색 : GET /api/news?query=금융위원회&display=10');
  console.log('  일괄 검색 : GET /api/news/batch?keywords=금융위원회,신한카드&display=8');
  console.log('');

  if (!process.env.NAVER_CLIENT_ID) {
    console.log('  ⚠  NAVER_CLIENT_ID 미설정 — .env 파일을 확인하세요.');
  } else {
    console.log('  ✓  네이버 API 키 설정 완료');
  }
  console.log('');
});
