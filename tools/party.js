// HoYoLAB 육성 가이드 추천 파티 → extension/data/party.js
// 로그인이 필요해서 node가 아니라 브라우저에서 실행한다:
// HoYoLAB 전적 페이지(act.hoyolab.com)에서 개발자 도구 콘솔에 이 파일 내용을 붙여 넣으면 파일 내용이 클립보드에 복사된다.
// 최신 플랜 60개(order=2, 20개씩 3쪽)의 메인·대체 파티를 모아 같은 조합끼리 묶고, 좋아요(+1) 합계가 큰 5개를 고른다.
// 좋아요순(order=1)으로 받으면 오래된 플랜이 위에 몰려서 옛 조합만 나온다.
(async () => {
  const API = "https://sg-act-public-api.hoyolab.com/event/nap_cultivate_tool/user/";
  const get = async (path) => {
    const body = await (await fetch(API + path, { credentials: "include", headers: { "x-rpc-lang": "ko-kr" } })).json();
    if (body.retcode !== 0) throw new Error(`${path}: ${body.message}`);
    return body.data;
  };
  const agents = (await get("avatar_basic_list")).list.map((x) => x.avatar);
  const names = {}, teams = {};
  for (const a of agents) names[a.id] = a.name_mi18n;
  for (const a of agents) {
    const m = new Map(), plans = [];
    for (let page = 0, next = 0; page < 3; page++) {
      const d = await get(`feed?avatar_id=${a.id}&order=2&page_size=20&next_id=${next}`);
      plans.push(...d.list);
      if (d.end) break;
      next = d.next_id;
    }
    for (const e of plans) {
      const t = e.plan.item.team;
      for (const team of [t.main, t.backup]) {
        const ids = ((team && team.avatar_list) || []).map((x) => x.id);
        if (ids.length < 3) continue;
        const k = [...ids].sort().join();
        const v = m.get(k) || { ids, score: 0 };
        v.score += e.like_count + 1;
        m.set(k, v);
      }
    }
    teams[a.id] = [...m.values()].sort((x, y) => y.score - x.score).slice(0, 5).map((v) => v.ids);
  }
  const text = `// HoYoLAB 육성 가이드 추천 파티 (최신 플랜 60개 중 좋아요 기준 5개, 에이전트 순서는 플랜 그대로)\n// 갱신: tools/party.js를 HoYoLAB 페이지 콘솔에서 실행\n` +
    `window.ZZZ_PARTY = ${JSON.stringify({ names, teams })};\n`;
  copy(text);
  console.log(`${agents.length}명 복사됨`);
})();
