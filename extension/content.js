// 격리된 content script: inject.js가 넘긴 응답을 평가해서 패널로 그린다.
// 디자인: docs/design/DESIGN.md (Apple 계열 — Parchment 서피스, 단일 Action Blue, pill 칩, 그림자 없음)
(() => {
  // 리포트 탭(report.html)에서 불러오면 패널 대신 전체 에이전트 리포트로 동작한다
  const REPORT = location.protocol === "chrome-extension:";
  let roster = []; // 리포트 모드: 전적 탭에서 받아 온 전체 에이전트
  let host, shadow, lastAvatar, pick = null; // pick: 조건이 맞지 않을 때 사용자가 고른 목표 조건 (에이전트가 바뀌면 초기화)
  const KEY = "zzzDiscAdvisor.tier";
  let tier = "good";
  try { tier = localStorage.getItem(KEY) || "good"; } catch (e) {}
  const THEME_KEY = "zzzDiscAdvisor.theme";
  let theme = null; // null = 시스템 따라감, "light" | "dark" = 사용자가 고른 값
  try { theme = localStorage.getItem(THEME_KEY); } catch (e) {}
  const WIDTH_KEY = "zzzDiscAdvisor.width";
  let width = 400;
  try { width = +localStorage.getItem(WIDTH_KEY) || 400; } catch (e) {}
  const clampWidth = (w) => Math.round(Math.max(360, Math.min(w, window.innerWidth - 48)));
  // 리포트 모드 양옆 폭: 가운데가 480px 아래로 줄지 않게 한다
  const SIDE_KEY = "zzzDiscAdvisor.sides", SIDES = ["nav", "prof"];
  let sides = { nav: 400, prof: 400 };
  try { Object.assign(sides, JSON.parse(localStorage.getItem(SIDE_KEY) || "{}")); } catch (e) {}
  const clampSide = (k, w) => Math.round(Math.max(280, Math.min(w, 640, window.innerWidth - sides[k === "nav" ? "prof" : "nav"] - 480)));
  const sysDark = () => window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  const isDark = () => (theme ? theme === "dark" : sysDark());

  // 세트 아이콘 캐시: 사용자가 열어본 에이전트의 장착 디스크에서 세트명 → 아이콘을 모아 둔다.
  const ICON_KEY = "zzzDiscAdvisor.suitIcons";
  let suitIcons = {};
  try { suitIcons = JSON.parse(localStorage.getItem(ICON_KEY) || "{}"); } catch (e) {}
  function rememberIcons(avatar) {
    let changed = false;
    for (const e of avatar.equip || []) {
      const n = e.equip_suit && e.equip_suit.name;
      if (n && e.icon && suitIcons[n] !== e.icon) { suitIcons[n] = e.icon; changed = true; }
    }
    const w = avatar.weapon;
    if (w && w.name && w.icon && suitIcons["W:" + w.name] !== w.icon) { suitIcons["W:" + w.name] = w.icon; changed = true; }
    if (changed) try { localStorage.setItem(ICON_KEY, JSON.stringify(suitIcons)); } catch (e) {}
  }
  // W-엔진 이름 → 이미지: 1순위 위키(engine-icons.js), 2순위 열어본 에이전트에서 모은 아이콘
  const sq = (s) => String(s).replace(/\s/g, "");
  function engineIcon(name) {
    const ICONS = window.ZZZ_ENGINE_ICONS || {};
    const k = Object.keys(ICONS).find((n) => sq(n) === sq(name));
    return (k && ICONS[k]) || suitIcons["W:" + name] || null;
  }
  // 시트 약칭(카재 등) → 캐시에 있는 정식 세트명
  // 1순위: 확장에 내장된 위키 원형 디스크 이미지(suit-icons.js), 2순위: 열어본 에이전트에서 모은 아이콘
  function resolveSuit(token) {
    const ICONS = window.ZZZ_SUIT_ICONS || {};
    const names = [...new Set([...Object.keys(ICONS), ...Object.keys(suitIcons)])];
    const exact = names.find((n) => n.replace(/\s/g, "") === String(token).replace(/\s/g, ""));
    const full = exact || names.find((n) => window.ZZZEval.setMatches(token, n));
    return { name: full || token, icon: full ? ICONS[full] || suitIcons[full] : null };
  }

  const SHEET_URL = "https://docs.google.com/spreadsheets/d/1C3ZpKCTQJXFwUBgZKZRdLOvGqDGlVijb/edit?gid=2007866856#gid=2007866856";
  const ISSUE_URL = "https://github.com/ManaP0tion/ZZZ_Disk_Fairy/issues/new";
  const STORE_URL = "https://chromewebstore.google.com/detail/jjmgmcmclnplkihipekfgngnjfckklca";
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  const CSS = `
  :host { all: initial; }
  .panel {
    /* 라이트 (docs/design/DESIGN.md 기본 팔레트) */
    --primary: #0066cc; --primary-focus: #0071e3;
    --ink: #1d1d1f; --ink-80: #333333; --ink-60: #6e6e73; --ink-48: #7a7a7a; --on-ink: #ffffff;
    --surface: #f5f5f7; --header: rgba(245, 245, 247, 0.8); --card: #ffffff;
    --hairline: #e0e0e0; --divider: #f0f0f0; --chip: rgba(210, 210, 215, 0.64);
    --valid-bg: #f5f5f7; --meter-off: #e0e0e0;
    --pass: #0a84c8; --pass-bg: #e6f4fc; --good: #248a3d; --zzz: #e8740c; --fail: #d70015; --fail-bg: #fdecee;
    --display: "Pretendard Variable", Pretendard, "SF Pro Display", system-ui, -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", sans-serif;
    --text: "Pretendard Variable", Pretendard, "SF Pro Text", system-ui, -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", sans-serif;
    position: fixed; top: 72px; right: 24px; z-index: 2147483647;
    width: var(--w, 400px); max-height: calc(100vh - 96px); display: flex; flex-direction: column; overflow: hidden;
    background: var(--surface); border: 1px solid var(--hairline); border-radius: 18px;
    color: var(--ink); font: 400 14px/1.43 var(--text); letter-spacing: -0.224px;
    -webkit-font-smoothing: antialiased; word-break: keep-all; overflow-wrap: anywhere;
    color-scheme: light;
  }
  @media (prefers-color-scheme: dark) {
    .panel:not([data-theme="light"]) {
      /* 다크 타일 계열: surface-tile-1/2/3, primary-on-dark */
      --primary: #2997ff; --primary-focus: #2997ff;
      --ink: #f5f5f7; --ink-80: #e0e0e0; --ink-60: #a1a1a6; --ink-48: #8e8e93; --on-ink: #1d1d1f;
      --surface: #1d1d1f; --header: rgba(29, 29, 31, 0.8); --card: #272729;
      --hairline: #3a3a3c; --divider: #323234; --chip: rgba(118, 118, 128, 0.36);
      --valid-bg: #353537; --meter-off: #3a3a3c;
      --pass: #64d2ff; --pass-bg: rgba(100, 210, 255, 0.14); --good: #30d158; --zzz: #f68b2e; --fail: #ff6961; --fail-bg: rgba(255, 105, 97, 0.14);
      color-scheme: dark;
    }
  }
  .panel[data-theme="dark"] {
      /* 다크 타일 계열: surface-tile-1/2/3, primary-on-dark */
      --primary: #2997ff; --primary-focus: #2997ff;
      --ink: #f5f5f7; --ink-80: #e0e0e0; --ink-60: #a1a1a6; --ink-48: #8e8e93; --on-ink: #1d1d1f;
      --surface: #1d1d1f; --header: rgba(29, 29, 31, 0.8); --card: #272729;
      --hairline: #3a3a3c; --divider: #323234; --chip: rgba(118, 118, 128, 0.36);
      --valid-bg: #353537; --meter-off: #3a3a3c;
      --pass: #64d2ff; --pass-bg: rgba(100, 210, 255, 0.14); --good: #30d158; --zzz: #f68b2e; --fail: #ff6961; --fail-bg: rgba(255, 105, 97, 0.14);
      color-scheme: dark;
    }
  /* 리포트 모드: 왼쪽 에이전트 목록 + 가운데 디스크 평가 + 오른쪽 에이전트 프로필. 양옆 폭은 경계의 손잡이(.sgrip)로 조절한다 */
  .panel.page { position: relative; top: 0; right: 0; width: auto; height: 100vh; max-height: none; border: 0; border-radius: 0;
    display: grid; grid-template-columns: var(--nw, 400px) minmax(0, 1fr) var(--pw, 400px); }
  .page .scroll { height: 100vh; }
  .page header, .page .body { max-width: 800px; margin: 0 auto; box-sizing: border-box; }
  .sgrip { position: absolute; top: 0; bottom: 0; z-index: 3; width: 9px; cursor: col-resize; touch-action: none; }
  .sgrip.l { left: calc(var(--nw, 400px) - 4px); }
  .sgrip.r { right: calc(var(--pw, 400px) - 5px); }
  .sgrip:hover, .sgrip.on, .sgrip:focus-visible { outline: 0; background: linear-gradient(to right, transparent 4px, var(--primary-focus) 4px, var(--primary-focus) 6px, transparent 6px); }
  /* 프로필: 흰 타일 위 일러스트(투명 PNG라 제품 그림자를 쓴다) → Parchment 위 섹션별 store-utility-card */
  .prof { height: 100vh; overflow: auto; border-left: 1px solid var(--hairline); background: var(--surface); box-sizing: border-box; }
  .prof .hero { display: grid; justify-items: center; gap: 4px; padding: 24px 24px 24px; background: var(--card); text-align: center; }
  .prof .art { width: 100%; max-width: 360px; aspect-ratio: 1; object-fit: contain; margin-bottom: 12px; filter: drop-shadow(3px 5px 30px rgba(0, 0, 0, 0.22)); }
  .prof .hero h2 { overflow-wrap: anywhere; }
  .prof .nm { display: flex; align-items: center; justify-content: center; gap: 8px; }
  .prof .nm .rk { width: 32px; height: auto; flex: none; }
  /* 기본 정보: 이름 아래 pill 칩 한두 줄 */
  .prof .info { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; margin-top: 10px; }
  .prof .info span { display: inline-flex; align-items: center; gap: 5px; padding: 4px 10px; border-radius: 9999px; background: var(--surface);
    font: 400 12px/1.4 var(--text); letter-spacing: -0.12px; color: var(--ink-80); white-space: nowrap; }
  .prof .info img { width: 18px; height: 18px; margin-left: -5px; padding: 1px; box-sizing: border-box; border-radius: 9999px; object-fit: contain; background: #1d1d1f; }
  .prof .in { display: grid; gap: 24px; padding: 24px 20px; }
  /* 캐릭터 스탯: 게임처럼 아이콘 + 이름 | 기본값 위, +추가값(초록) 아래 | 최종값 */
  .row.kv { display: flex; align-items: center; gap: 10px; min-height: 30px; padding-top: 6px; padding-bottom: 6px; font: 400 14px/1.43 var(--text); letter-spacing: -0.224px; }
  .kv .k { flex: 1; display: inline-flex; align-items: center; gap: 8px; color: var(--ink-80); }
  /* 전적 페이지 SVG는 흰색이라 mask로 글자색을 입힌다 (라이트·다크 공통) */
  .kv .pi { width: 18px; height: 18px; flex: none; background: currentColor; -webkit-mask: var(--i) center / contain no-repeat; mask: var(--i) center / contain no-repeat; }
  .kv .ba { display: grid; justify-items: end; font: 600 11px/1.25 var(--text); color: var(--ink-60); font-variant-numeric: tabular-nums; }
  .kv .ba .plus { color: var(--good); }
  .kv .v { min-width: 56px; text-align: right; font: 600 17px/1.24 var(--text); letter-spacing: -0.374px; color: var(--ink); font-variant-numeric: tabular-nums; }
  /* 추천 파티: 한 줄에 3명, 작은 초상화 아래에 이름 */
  .row.party { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; padding-top: 8px; padding-bottom: 8px; }
  .pm { display: grid; justify-items: center; gap: 2px; min-width: 0; font: 400 12px/1.33 var(--text); letter-spacing: -0.12px; color: var(--ink-80); }
  .pm img { width: 40px; height: 40px; border-radius: 8px; object-fit: cover; background: var(--valid-bg); }
  .pm span { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .quote { margin: 0; font: 400 14px/1.6 var(--text); letter-spacing: -0.224px; color: var(--ink-80); }
  .quote + .quote { margin-top: 6px; }
  .quote.by { text-align: right; font-size: 12px; letter-spacing: -0.12px; color: var(--ink-48); margin-top: 2px; }
  /* 화면이 좁으면 프로필을 디스크 평가 아래로 내리고 페이지 전체를 스크롤한다 */
  @media (max-width: 1279px) {
    .panel.page { grid-template-columns: var(--nw, 400px) minmax(0, 1fr); height: auto; overflow: visible; }
    .page nav { grid-row: 1 / span 2; position: sticky; top: 0; align-self: start; }
    .page .scroll { height: auto; overflow: visible; }
    .prof { grid-column: 2; height: auto; overflow: visible; border-left: 0; }
    .sgrip.r { display: none; }
  }
  nav { height: 100vh; overflow: auto; border-right: 1px solid var(--hairline); background: var(--card); padding: 16px 10px; box-sizing: border-box; }
  /* 게임 에이전트 목록처럼 (기본 폭에서 한 줄에 4명): 초상화 + 레벨, 아래에 이름과 목표 달성 */
  .ags { display: grid; grid-template-columns: repeat(auto-fill, minmax(84px, 1fr)); gap: 12px 8px; }
  .ag { display: grid; gap: 2px; justify-items: center; text-align: center; color: var(--ink); text-decoration: none; border-radius: 12px; padding: 4px; }
  .ag:focus-visible { outline: 2px solid var(--primary-focus); outline-offset: 0; }
  .ag .pic { position: relative; width: 100%; aspect-ratio: 1; border-radius: 10px; overflow: hidden; background: var(--valid-bg);
    border: 2px solid var(--hairline); box-sizing: border-box; }
  .ag:hover .pic { border-color: var(--ink-48); }
  .ag.on .pic { border-color: var(--primary-focus); }
  .ag img, .ag .ph { width: 100%; height: 100%; object-fit: cover; display: grid; place-items: center; font: 600 18px/1 var(--text); color: var(--ink-60); }
  .ag .lv { position: absolute; left: 0; right: 0; bottom: 0; padding: 2px 0; background: rgba(0, 0, 0, 0.6); color: #fff; font: 400 11px/1.3 var(--text); }
  /* 등급: 위키의 S/A RANK 배지(icons/agent_*.png, wiki.hoyolab.com/_nuxt/img/agent_s·a). 위키 카드처럼 여백 없이 왼쪽 위 모서리에 붙인다 */
  .ag .rk { position: absolute; top: 0; left: 0; width: 28%; height: auto; object-fit: contain; }
  .ag b { width: 100%; font: 600 12px/1.3 var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ag .gl { font: 400 11px/1.2 var(--text); color: var(--ink-60); white-space: nowrap; }
  .ag .gl.no { color: var(--fail); }
  .ag.un .pic { opacity: 0.55; }
  .ag .gl.ok { color: var(--pass); }
  /* 필터: 평소엔 pill 버튼만, 펼치면 Parchment 판 위에 configurator-option-chip (선택 시 2px Action Blue 테두리) */
  /* 목록 맨 위 확장 이름: 팝업과 같은 아이콘 + 이름 */
  .brand { display: flex; align-items: center; gap: 10px; margin: 4px 4px 16px; }
  .brand img { width: 32px; height: 32px; flex: none; border-radius: 8px; }
  .brand b { font: 600 21px/1.19 var(--display); letter-spacing: 0.231px; color: var(--ink); }
  /* 갱신 상태: Parchment 판 위에 갱신 시각 → 새로고침 버튼 두 개 → UID와 삭제 */
  .sync { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 10px 8px; margin: 0 4px 16px; padding: 14px; border-radius: 18px; background: var(--surface); }
  .sync > p, .sync .sfoot { grid-column: 1 / -1; }
  .sync .when { margin: 0; font: 400 14px/1.43 var(--text); letter-spacing: -0.224px; color: var(--ink-80); }
  .sync .when b { font-weight: 600; color: var(--ink); }
  .sync .hbtn { border: 0; cursor: pointer; padding: 10px 12px; font-size: 14px; }
  .sync .hbtn.main { background: var(--ink); color: var(--on-ink); }
  .sync .hbtn:disabled { opacity: 0.45; cursor: default; transform: none; }
  .sync .sfoot { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 10px; }
  .sync .sfoot .flink { color: var(--ink-60); text-decoration: underline; text-underline-offset: 2px; }
  .sync .smsg { font-size: 13px; color: var(--ink); }
  .smsg:empty { display: none; }
  .smsg a { color: var(--primary); }
  .flink:disabled { opacity: 0.45; cursor: default; }
  .fbar { display: flex; align-items: center; gap: 10px; margin: 0 4px 12px; }
  .fbar .fine { flex: 1; }
  .fbtn { border: 0; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; }
  .fbtn[aria-expanded="true"] { background: var(--ink); color: var(--on-ink); }
  .fbtn .badge { min-width: 16px; padding: 0 5px; box-sizing: border-box; border-radius: 9999px; background: var(--primary); color: #fff; font: 600 11px/16px var(--text); text-align: center; }
  .flink { all: unset; cursor: pointer; color: var(--primary); font: 400 12px/1.2 var(--text); border-radius: 5px; }
  .fpanel { display: grid; gap: 16px; margin: 0 0 16px; padding: 16px; border-radius: 18px; background: var(--surface); }
  .flabel { display: block; margin-bottom: 8px; font: 600 12px/1.3 var(--text); letter-spacing: -0.12px; color: var(--ink-60); }
  .fchips { display: flex; flex-wrap: wrap; gap: 8px; }
  .fchip { all: unset; box-sizing: border-box; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; padding: 5px 12px 5px 5px;
    border-radius: 9999px; background: var(--card); border: 1px solid var(--hairline); color: var(--ink); font: 400 13px/1.2 var(--text); letter-spacing: -0.2px; }
  .fchip.t { padding: 9px 14px; }
  .fchip[aria-pressed="true"] { border: 2px solid var(--primary-focus); padding: 4px 11px 4px 4px; font-weight: 600; }
  .fchip.t[aria-pressed="true"] { padding: 8px 13px; }
  /* 직업 아이콘이 은색이라 게임처럼 어두운 원 위에 둔다 */
  .fchip img { width: 26px; height: 26px; padding: 2px; box-sizing: border-box; border-radius: 9999px; object-fit: contain; background: #1d1d1f; }
  .fbtn:active, .fchip:active { transform: scale(0.95); }
  .fchip:focus-visible, .flink:focus-visible { outline: 2px solid var(--primary-focus); outline-offset: 2px; }
  @media (max-width: 640px) {
    .panel.page { display: block; height: auto; }
    .sgrip { display: none; }
    .page nav { position: static; height: auto; max-height: 40vh; border-right: 0; border-bottom: 1px solid var(--hairline); }
    .page .scroll { height: auto; }
  }
  .scroll { overflow: auto; overscroll-behavior: contain; min-height: 0; }
  .grip { position: absolute; left: 0; top: 0; bottom: 0; width: 8px; cursor: ew-resize; z-index: 2; touch-action: none; }
  .grip:hover, .grip.on { background: linear-gradient(to right, var(--primary) 2px, transparent 2px); }
  .panel.min { max-height: none; }
  .panel.min .body { display: none; }
  header { position: sticky; top: 0; z-index: 1; display: flex; align-items: center; gap: 8px;
    padding: 20px 20px 16px; background: var(--header);
    -webkit-backdrop-filter: saturate(180%) blur(20px); backdrop-filter: saturate(180%) blur(20px); }
  .title { flex: 1; min-width: 0; display: grid; gap: 2px; }
  .eyebrow { font: 400 12px/1 var(--text); letter-spacing: -0.12px; color: var(--ink-60); }
  h2 { margin: 0; font: 600 28px/1.1 var(--display); letter-spacing: -0.28px; }
  .icon { all: unset; box-sizing: border-box; width: 32px; height: 32px; border-radius: 9999px; background: var(--chip);
    display: grid; place-items: center; cursor: pointer; color: var(--ink); font: 400 14px/1 var(--text); }
  .hbtn { flex: none; padding: 7px 12px; border-radius: 9999px; background: var(--chip); color: var(--ink); text-decoration: none;
    font: 600 12px/1.2 var(--text); white-space: nowrap; }
  .hbtn:focus-visible { outline: 2px solid var(--primary-focus); outline-offset: 2px; }
  .icon:active, .seg:active, .hbtn:active, summary:active { transform: scale(0.95); }
  .icon:focus-visible, .seg:focus-visible, summary:focus-visible { outline: 2px solid var(--primary-focus); outline-offset: 2px; }
  .body { padding: 0 20px 20px; display: grid; gap: 24px; }
  h3 { margin: 0 0 8px; font: 600 14px/1.29 var(--text); letter-spacing: -0.224px; color: var(--ink); }
  .muted { color: var(--ink-60); }
  .fine { font: 400 12px/1.4 var(--text); letter-spacing: -0.12px; color: var(--ink-60); margin: 0; }

  /* 기준 선택: configurator-option-chip */
  .segs { margin-top: 4px; display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
  .seg { all: unset; box-sizing: border-box; cursor: pointer; background: var(--card); border: 1px solid var(--hairline);
    border-radius: 9999px; padding: 10px 12px; text-align: center; display: grid; gap: 1px; color: var(--ink); }
  .seg[aria-pressed="true"] { border: 2px solid var(--primary-focus); padding: 9px 11px; }
  .seg b { font: 600 14px/1.29 var(--text); letter-spacing: -0.224px; }
  .seg span { font: 400 12px/1.2 var(--text); letter-spacing: -0.12px; color: var(--ink-60); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

  /* 요약 */
  .summary { display: grid; gap: 6px; }
  .cnote { justify-self: start; display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 6px 10px; border-radius: 8px; background: var(--chip);
    font: 400 12px/1.4 var(--text); letter-spacing: -0.12px; color: var(--ink-80); }
  .pick { all: unset; cursor: pointer; padding: 2px 8px; border-radius: 9999px; border: 1px solid var(--hairline); background: var(--card); color: var(--ink); }
  .pick[aria-pressed="true"] { border-color: var(--primary-focus); color: var(--primary); font-weight: 600; }
  .pick:focus-visible { outline: 2px solid var(--primary-focus); outline-offset: 2px; }
  .summary .big { font: 600 21px/1.19 var(--display); letter-spacing: 0.231px; }

  /* store-utility-card */
  .card { background: var(--card); border: 1px solid var(--hairline); border-radius: 18px; overflow: hidden; }
  .row { padding: 14px 16px; border-top: 1px solid var(--divider); }
  .row:first-child { border-top: 0; }
  .adv { display: grid; grid-template-columns: auto 1fr; gap: 10px; align-items: baseline; }
  .tag { font: 600 10px/1.3 var(--text); letter-spacing: -0.08px; padding: 2px 7px; border-radius: 9999px;
    background: var(--valid-bg); color: var(--ink-80); white-space: nowrap; }
  .adv.high .tag { background: var(--ink); color: var(--on-ink); }
  .adv.high p { font-weight: 600; }
  .adv p { margin: 0; }

  /* 디스크 행 */
  .discs { display: grid; gap: 10px; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); }
  .disc { display: grid; grid-template-columns: 40px 1fr auto; gap: 2px 12px; align-items: start;
    background: var(--card); border: 1px solid var(--hairline); border-radius: 18px; padding: 16px; }
  .disc.bad { border: 2px solid var(--zzz); padding: 15px; }
  .disc.none { border-style: dashed; }
  .slot { grid-row: span 3; display: grid; justify-items: center; gap: 6px; font: 600 21px/1.19 var(--display); color: var(--ink-60); font-variant-numeric: tabular-nums; }
  .slot img { width: 40px; height: 40px; object-fit: contain; border-radius: 8px; background: var(--valid-bg); }
  .set { font: 600 15px/1.29 var(--text); letter-spacing: -0.24px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .score { grid-row: span 2; text-align: right; display: grid; justify-items: end; }
  .score b { font: 600 21px/1.19 var(--display); font-variant-numeric: tabular-nums; }
  .score span { font: 400 12px/1.3 var(--text); color: var(--ink-60); white-space: nowrap; }
  /* 등급 색: 우수 파랑, 양호 초록, 교체 후보 젠존제 주황 (보통은 기본색) */
  .score.great { --g: var(--pass); } .score.ok { --g: var(--good); } .score.bad { --g: var(--zzz); }
  .score.great span, .score.ok span, .score.bad span { color: var(--g); font-weight: 600; }
  .score.great .meter i.on, .score.ok .meter i.on, .score.bad .meter i.on { background: var(--g); }
  .meter { display: flex; gap: 2px; margin-top: 4px; }
  .meter i { width: 8px; height: 3px; border-radius: 2px; background: var(--meter-off); }
  .meter i.on { background: var(--ink); }
  .main { grid-column: 2; font: 400 13px/1.4 var(--text); color: var(--ink-80); }
  .main .lbl { color: var(--ink-60); margin-right: 4px; }
  .main.bad { color: var(--ink); font-weight: 600; }
  .main .rec { display: block; color: var(--ink-60); font-weight: 400; }
  .subs { grid-column: 2 / 4; display: grid; grid-template-columns: 1fr 1fr; gap: 4px; margin-top: 8px; }
  .sub { display: flex; align-items: baseline; justify-content: space-between; gap: 6px; padding: 6px 9px;
    border-radius: 8px; border: 1px solid var(--divider); font: 400 13px/1.3 var(--text); letter-spacing: -0.2px; color: var(--ink-60); min-width: 0; }
  .sub .n { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sub .val { white-space: nowrap; font-variant-numeric: tabular-nums; }
  .sub .r { font-size: 11px; margin-left: 3px; color: var(--ink-60); font-weight: 400; }
  .sub.v { background: var(--valid-bg); border-color: transparent; color: var(--ink); font-weight: 600; }

  .tip { grid-column: 1 / 4; margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--divider); display: grid; gap: 4px; }
  .tip p { margin: 0; font: 400 13px/1.45 var(--text); letter-spacing: -0.2px; color: var(--ink-80); white-space: pre-line; }
  .tip.high p:first-child { color: var(--fail); font-weight: 600; }
  .tip.mid p:first-child { color: var(--ink); font-weight: 600; }
  .opts { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; }
  .opts b { font: 600 12px/1.3 var(--text); color: var(--ink-60); min-width: 56px; }
  .opt { padding: 3px 9px; border-radius: 9999px; font: 600 12px/1.3 var(--text); letter-spacing: -0.12px; white-space: nowrap; }
  .opt.has { background: var(--pass-bg); color: var(--pass); }
  .opt.lack { border: 1px dashed var(--ink-48); color: var(--ink-80); }
  .opt.extra { background: var(--chip); color: var(--ink-60); font-weight: 400; }

  .setrow { display: grid; grid-template-columns: 40px 1fr; gap: 12px; align-items: start; }
  .pc { font: 600 13px/32px var(--text); color: var(--ink-60); }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; min-width: 0; }
  .setchip { display: inline-flex; align-items: center; gap: 6px; max-width: 100%; padding: 3px 10px 3px 3px;
    border-radius: 9999px; border: 1px solid var(--hairline); font: 400 13px/1.2 var(--text); color: var(--ink-80); }
  .setchip img, .setchip .ph { width: 26px; height: 26px; border-radius: 9999px; flex: none; object-fit: contain; background: var(--valid-bg); }
  .setchip .ph { display: grid; place-items: center; font: 600 12px/1 var(--text); color: var(--ink-60); }
  .setchip .sn { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .setchip.on { background: var(--valid-bg); border-color: transparent; color: var(--ink); font-weight: 600; }
  /* 세트 툴팁: 브라우저 title은 지연이 있어 CSS로 바로 띄운다. 행 폭에 맞춰 패널 밖으로 나가지 않게 한다 */
  .setcard { overflow: visible; }
  .setcard .setrow { position: relative; }
  .setchip[data-tip]:hover::after { content: attr(data-tip); position: absolute; left: 16px; right: 16px; top: calc(100% - 8px); z-index: 2;
    padding: 8px 10px; border-radius: 8px; background: var(--ink); color: var(--on-ink); font: 400 12px/1.45 var(--text); white-space: pre-line; pointer-events: none; }
  .setchip .ck { font: 600 10px/1.3 var(--text); padding: 1px 6px; border-radius: 9999px; background: var(--ink); color: var(--on-ink); }
  details { display: grid; }
  summary { cursor: pointer; color: var(--primary); list-style: none; width: max-content; border-radius: 5px; }
  summary::-webkit-details-marker { display: none; }
  summary::after { content: " ›"; }
  details[open] summary::after { content: " ‹"; }
  .foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .foot a { color: var(--primary); text-decoration: none; }
  .foot a:hover { text-decoration: underline; }
  .foot .btn { flex: none; padding: 6px 12px; border-radius: 9999px; background: var(--chip); color: var(--ink); font: 600 12px/1.2 var(--text); }
  .foot .btn:hover { text-decoration: none; }
  .foot .btns { flex: none; display: flex; gap: 6px; }
  .foot a:focus-visible { outline: 2px solid var(--primary-focus); outline-offset: 2px; }
  /* 목표 스탯 박스: 달성 하늘색, 부족 빨간색 */
  .goals { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px; }
  .goalbox { border-radius: 14px; padding: 12px 14px; display: grid; gap: 2px; font-variant-numeric: tabular-nums; }
  .goalbox.ok { background: var(--pass-bg); }
  .goalbox.no { background: var(--fail-bg); }
  .goalbox.skip { background: var(--chip); color: var(--ink-48); }
  .goalbox .sk { display: flex; align-items: center; gap: 6px; }
  .goalbox .sk img { width: 24px; height: 24px; border-radius: 50%; }
  .goalbox.skip .sk img { opacity: .5; }
  .goalbox .k { display: flex; justify-content: space-between; gap: 6px; font: 600 12px/1.3 var(--text); color: var(--ink-80); }
  .goalbox .st { white-space: nowrap; }
  .goalbox.ok .st { color: var(--pass); }
  .goalbox.no .st { color: var(--fail); }
  .goalbox .v { font: 600 21px/1.2 var(--display); }
  .goalbox .alt { font: 400 11px/1.3 var(--text); color: var(--ink-60); }
  .goalbox.ok .v { color: var(--pass); }
  .goalbox.no .v { color: var(--fail); }
  .goalbox .v small { font: 400 13px/1 var(--text); color: var(--ink-60); margin-left: 4px; }
  pre { white-space: pre-wrap; margin: 8px 0 0; font: 400 13px/1.5 var(--text); color: var(--ink-80);
    background: var(--card); border: 1px solid var(--hairline); border-radius: 11px; padding: 12px 14px; }
  `;

  function ensureHost() {
    if (host && document.contains(host)) return;
    host = document.createElement("div");
    host.id = "zzz-disc-advisor";
    // @font-face는 shadow DOM 안에서 안 먹으니 문서에 붙인다
    if (!document.getElementById("zzz-pretendard")) {
      const link = document.createElement("link");
      link.id = "zzz-pretendard"; link.rel = "stylesheet";
      link.href = "https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css";
      (document.head || document.documentElement).appendChild(link);
    }
    shadow = host.attachShadow({ mode: "open" });
    (document.body || document.documentElement).appendChild(host);
  }

  const fmtGap = (c) => (c.pct ? `${c.gap}%` : `${Math.ceil(c.gap).toLocaleString()}`);

  function seg(k, t, selected) {
    const r = t.result;
    const sub = !r || r.pass === null ? (r && r.short) || "기준 없음" : r.pass ? "달성" : `${r.checks.filter((c) => c.gap > 0).length}개 부족`;
    return `<button class="seg" data-tier="${k}" aria-pressed="${k === selected}"><b>${esc(t.label)}</b><span>${esc(sub)}</span></button>`;
  }
  function summary(res) {
    const t = res.tiers[res.selected];
    const r = t.result;
    if (!r || r.pass === null)
      return `<div class="summary"><div class="big">${esc(t.label)} 기준 없음</div><p class="fine">${esc((r && r.reason) || "평가할 기준이 없습니다.")}</p></div>`;
    const note = (r.conds || []).map((c) => `<div class="cnote"><span>${esc(c.kind)} / 기준 선택</span>` +
      c.options.map((o) => `<button class="pick" data-pick="${esc(o)}" aria-pressed="${o === c.picked}">${esc(o)}</button>`).join("") + `</div>`).join("");
    if (r.pass) return `<div class="summary"><div class="big">${esc(t.label)} 기준 달성</div>${note}</div>`;
    const n = r.checks.filter((c) => c.gap > 0).length;
    return `<div class="summary"><div class="big">${esc(t.label)} 기준까지 ${n}개 부족</div>${note}</div>`;
  }


  // 선택한 등급의 목표 스탯을 스탯별 박스로
  function goalBoxes(res) {
    const r = res.tiers[res.selected].result;
    if (!r || !r.checks.length) return "";
    const n = (v, pct) => (pct ? `${v}%` : Math.round(v).toLocaleString());
    const boxes = r.checks.map((c) => {
      const ok = c.gap <= 0;
      return `<div class="goalbox ${ok ? "ok" : "no"}"><span class="k">${esc(c.label)}<span class="st">${ok ? "달성 ✓" : `−${esc(fmtGap(c))}`}</span></span>` +
        `<span class="v">${esc(n(c.cur, c.pct))}<small>/ ${esc(n(c.need, c.pct))}</small></span>` +
        (c.alts && c.alts.length ? `<span class="alt">${c.alts.map((a) => `${esc(a.cond)}: ${esc(n(a.need, c.pct))}`).join("<br>")}</span>` : "") + `</div>`;
    });
    return `<section><h3>목표 스탯</h3><div class="goals">${boxes.join("")}</div></section>`;
  }

  const SHORT = { "치명타 확률": "치확", "치명타 피해": "치피", "이상 마스터리": "이상마", "이상 장악력": "이상장악", "관통 수치": "관통" };
  const short = (l) => { const n = l.replace(/%$/, ""); return SHORT[n] || n; };

  function setChips(tokens, equippedNames, res) {
    return tokens
      .map((t) => {
        const r = resolveSuit(t);
        const on = equippedNames.some((n) => window.ZZZEval.setMatches(t, n));
        const img = r.icon
          ? `<img src="${esc(r.icon)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
          : `<span class="ph" aria-hidden="true">${esc(r.name.slice(0, 1))}</span>`;
        const u = window.ZZZEval.setUsers(window.ZZZ_BENCHMARK, res.selected, r.name, res.setRef.name);
        const title = [r.name, u.four.length && `4세트: ${u.four.join(", ")}`, u.two.length && `2세트: ${u.two.join(", ")}`].filter(Boolean).join("\n");
        return `<span class="setchip${on ? " on" : ""}" data-tip="${esc(title)}">${img}<span class="sn">${esc(r.name)}</span>${on ? `<span class="ck">장착</span>` : ""}</span>`;
      })
      .join("");
  }

  function setSection(res) {
    const ref = res.setRef;
    if (!ref) return "";
    const si = res.setInfo;
    const rows = [];
    if (ref.set4 && ref.set4.length) rows.push(`<div class="row setrow"><span class="pc">4세트</span><div class="chips">${setChips(ref.set4, si.four ? [si.four] : [], res)}</div></div>`);
    if (ref.set2 && ref.set2.length) rows.push(`<div class="row setrow"><span class="pc">2세트</span><div class="chips">${setChips(ref.set2, si.twos, res)}</div></div>`);
    return rows.length ? `<section><h3>권장 세트</h3><div class="card setcard">${rows.join("")}</div><p class="fine" style="margin-top:8px">세트에 커서를 올리면 그 세트를 권장하는 다른 에이전트가 표시됩니다.</p></section>` : "";
  }

  function engineSection(res) {
    const e = res.engine;
    if (!e) return "";
    const status = !e.name ? "장착 안 함" : e.rank === 0 ? "최우선 권장" : e.rank > 0 ? `권장 ${e.rank + 1}순위` : "교체 고려";
    const pic = (src, name) => src ? `<img src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="ph" aria-hidden="true">${esc(String(name || "W").slice(0, 1))}</span>`;
    const img = pic(e.icon || (e.name && engineIcon(e.name)), e.name);
    const cur = `<div class="row setrow"><span class="pc">장착</span><div class="chips"><span class="setchip${e.rank >= 0 ? " on" : ""}">${img}` +
      `<span class="sn">${esc(e.name || "없음")}${e.star ? ` · 연마 ${esc(e.star)}` : ""}</span><span class="ck">${esc(status)}</span></span></div></div>`;
    const recs = e.recs.map((r) => `<span class="setchip${r.on ? " on" : ""}" title="${esc(r.name)}">${pic(engineIcon(r.name), r.name)}<span class="sn">${esc(r.name)}${r.tag ? ` <span class="muted">${esc(r.tag === "전엔" ? "전용" : r.tag + " 전용")}</span>` : ""}</span></span>`).join("");
    const sel = res.tiers[res.selected];
    const from = e.from && e.from !== sel.label ? `<p class="fine" style="margin-top:8px">${esc(sel.label)} 탭에는 W-엔진 기준이 없어서, ${esc(e.from)} 기준으로 표시합니다.</p>` : "";
    return `<section><h3>W-엔진</h3><div class="card">${cur}<div class="row setrow"><span class="pc">권장</span><div class="chips">${recs}</div></div></div>${e.note ? `<p class="fine" style="margin-top:8px">${esc(e.note)}</p>` : ""}${from}</section>`;
  }

  // 스킬 종류별 아이콘: 전적 페이지가 쓰는 컬러 아이콘 (번들의 ZzzGameSkill*3). 궁극기 칸은 콤보 스킬 아이콘
  const SKILL_ICON = {
    "일반 공격": "https://act.hoyoverse.com/gt-ui/assets/icons/1f66bafcc1f069c2.png",
    "회피": "https://act.hoyoverse.com/gt-ui/assets/icons/b15382e2428392f2.png",
    "지원": "https://act.hoyoverse.com/gt-ui/assets/icons/38b9cdcdee285da4.png",
    "특수 스킬": "https://act.hoyoverse.com/gt-ui/assets/icons/11ee8bd83f94a1eb.png",
    "궁극기": "https://act.hoyoverse.com/gt-ui/assets/icons/25a4b80fcfd80526.png",
  };

  function skillSection(res) {
    const s = res.skills;
    if (!s) return "";
    const boxes = s.rows.map((r) => {
      const st = r.skip ? "투자 불필요" : r.cur == null ? "정보 없음" : r.ok ? "달성 ✓" : `−${r.want - r.cur}`;
      return `<div class="goalbox ${r.skip ? "skip" : r.ok ? "ok" : "no"}"><span class="k"><span class="sk"><img src="${esc(SKILL_ICON[r.label])}" alt="" loading="lazy" referrerpolicy="no-referrer">${esc(r.label)}</span><span class="st">${esc(st)}</span></span>` +
        `<span class="v">${esc(r.cur ?? "-")}<small>/ ${esc(r.wantText)}</small></span></div>`;
    }).join("");
    const next = s.next ? `다음 단계: ${s.next.map((x) => `${x.label} ${x.from}→${x.to}`).join(", ")}` : "권장 스킬 레벨을 모두 달성했습니다.";
    const sel = res.tiers[res.selected];
    const from = s.from && s.from !== sel.label ? ` ${sel.label} 탭에는 스킬 기준이 없어서, ${s.from} 기준으로 표시합니다.` : "";
    const bonus = s.bonus ? ` 레벨은 게임과 같이 형상 시네마 보너스 +${s.bonus}를 포함한 값입니다.` : "";
    return `<section><h3>스킬 레벨</h3><div class="goals">${boxes}</div>` +
      `<p class="fine" style="margin-top:8px">${esc(next)}<br>육성 순서: 올스킬 ${7 + s.bonus} → 중요한 스킬 ${9 + s.bonus} → 권장 레벨.${esc(bonus + from)}</p></section>`;
  }

  const TAG = { high: "필수", mid: "권장", low: "참고", info: "정보" };

  // 디스크 카드 아래 안내: 판정 문구 + 추천 주옵·부옵 (지금 붙어 있으면 ✓ 칩, 노려야 하면 점선 칩, 대안·보조는 회색)
  function tipHtml(t) {
    if (!t) return "";
    const short = (l) => SHORT[l] || l; // 공격력%와 깡 공격력을 구분해야 하므로 %는 남긴다
    const chip = (l, cls) => `<span class="opt ${cls}">${esc(short(l))}${cls === "has" ? " ✓" : ""}</span>`;
    const line = (name, items) => items.length ? `<div class="opts"><b>${name}</b>${items.join("")}</div>` : "";
    const mainOk = t.mains.some((m) => m.on);
    return `<div class="tip ${t.level}"><p>${esc(t.text)}</p>` +
      line("추천 주옵", t.mains.map((m) => chip(m.label, m.on ? "has" : mainOk ? "extra" : "lack"))) +
      line("추천 부옵", t.want.map((l) => chip(l, t.lack.includes(l) ? "lack" : "has"))) +
      line("보조", t.extra.map((l) => chip(l, "extra"))) + `</div>`;
  }

  function discRow(d) {
    if (d.empty) return `<div class="disc none"><div class="slot"><span>${d.slot}</span></div><div class="set">비어 있음</div>${tipHtml(d.tip)}</div>`;
    const main = d.main ? `<span class="lbl">주옵</span>${esc(d.main.label)} ${esc(d.main.value)}` : "주옵 없음";
    let mainHtml = `<div class="main">${main}</div>`;
    if (d.mainOk === false) mainHtml = `<div class="main bad">${main}</div>`; // 권장 주옵은 아래 추천 주옵 칩에 있다
    const subs = d.subs
      .map((s) => `<div class="sub ${s.weight > 0 ? "v" : ""}"><span class="n">${esc(short(s.label))}</span>` +
        `<span class="val">${esc(s.value)}${s.rolls > 1 ? `<span class="r">+${s.rolls - 1}</span>` : ""}</span></div>`)
      .join("");
    const lit = Math.max(0, Math.min(8, Math.round(d.eff)));
    const meter = Array.from({ length: 8 }, (_, i) => `<i class="${i < lit ? "on" : ""}"></i>`).join("");
    return `<div class="disc${d.grade.key === "bad" ? " bad" : ""}"><div class="slot"><span>${d.slot}</span>${d.icon ? `<img src="${esc(d.icon)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ""}</div><div class="set" title="${esc(d.name)}">${esc(d.set || d.name)}</div>
      <div class="score ${d.grade.key}"><b>${d.eff}</b><span>${esc(d.grade.text)}</span><div class="meter" aria-hidden="true">${meter}</div></div>
      ${mainHtml}<div class="subs">${subs}</div>${tipHtml(d.tip)}</div>`;
  }

  // 리포트 모드 필터: 속성(속성 피해 보너스 스탯 이름, 없으면 element_type), 직업군, 진영. 묶음마다 하나씩 고른다
  // 아이콘: 전적 페이지 번들의 ZzzGameElemental*1 / ZzzGameSpecialties*1 (번호표도 번들과 같다)
  // ponytail: 번호표는 번들에서 본 값만 넣음, 새 속성·직업이 나오면 번들에서 다시 뽑을 것
  const GT = (h) => `https://act.hoyoverse.com/gt-ui/assets/icons/${h}.png`;
  const ELEM = { 200: ["물리", "2bc246d1451fa4ce"], 201: ["불", "a4040e05ea38849b"], 202: ["얼음", "d2c575830f549349"], 203: ["전기", "2baf620986a19284"],
    204: ["바람", "3374a45bdeba61e6"], 205: ["에테르", "544076112a8f3460"], 300: ["빛", "2b64904fe49e62a0"] };
  const PROF = { 1: ["강공", "7e83c99ab809e0bd"], 2: ["격파", "b645b939ff4d5251"], 3: ["이상", "41752af83e36fef2"], 4: ["지원", "107144654780ff57"],
    5: ["방어", "be8338715489395f"], 6: ["명파", "4c82c22f80a2a131"], 7: [null, "032ace9cdedababe"] };
  // 묶음마다 [이름, 아이콘]. 속성 이름은 스탯의 "○○ 속성 피해 보너스"를 먼저 쓴다 (번호표의 이름보다 게임 표기에 가깝다)
  const FACETS = {
    속성: (a) => {
      const p = (a.properties || []).find((p) => /^\S+ (속성 )?피해 보너스$/.test(p.property_name));
      const [name, icon] = ELEM[a.element_type] || [];
      return [p ? p.property_name.split(" ")[0] : name, icon && GT(icon)];
    },
    직업군: (a) => { const [name, icon] = PROF[a.avatar_profession] || []; return [name, icon && GT(icon)]; },
    진영: (a) => [a.camp_name_mi18n, a.group_icon_path],
  };
  const filt = {};
  let filtOpen = false;
  // 미보유 에이전트도 목록에 넣는다: 시트 항목으로 디스크 없는 가상 에이전트를 만들어서, 빈 슬롯 추천(주옵·부옵)과 권장 세트·엔진을 보여 준다
  // 기본은 표시, 필터에서 숨길 수 있다
  const HIDE_KEY = "zzzDiscAdvisor.hideUnowned";
  let showAll = true;
  try { showAll = localStorage.getItem(HIDE_KEY) !== "1"; } catch (e) {}
  const PROF_ID = Object.fromEntries(Object.entries(PROF).map(([id, [n]]) => [n, +id]));
  let ghosts = null;
  const list = () => {
    if (!showAll) return roster;
    ghosts = ghosts || window.ZZZEval.unowned(window.ZZZ_BENCHMARK, roster).map((e) => {
      const a = { id: "x-" + e.name, name_mi18n: e.name, full_name_mi18n: e.name, unowned: true, equip: [], avatar_profession: PROF_ID[e.spec] };
      // 위키 일러스트 원본은 장당 1MB 가까이 돼서, 목록 썸네일은 CDN(OSS) 리사이즈로 받는다 (약 10KB)
      const img = wikiOf(a).img;
      a.role_square_url = img && img + "?x-oss-process=image/resize,w_200/format,webp";
      return a;
    });
    return roster.concat(ghosts);
  };
  function facetHtml() {
    return `<div role="group" aria-label="보기"><span class="flabel">보기</span><div class="fchips"><button class="fchip t" id="fall" aria-pressed="${!showAll}">미보유 에이전트 숨기기</button></div></div>` + Object.entries(FACETS).map(([k, f]) => {
      const icons = new Map();
      for (const a of list()) { const [v, i] = f(a); if (v && !icons.get(v)) icons.set(v, i); }
      if (icons.size < 2) return "";
      const vals = [...icons.keys()].sort((x, y) => x.localeCompare(y, "ko"));
      return `<div role="group" aria-label="${k}"><span class="flabel">${k}</span><div class="fchips">${vals.map((v) => {
        const i = icons.get(v);
        return `<button class="fchip${i ? "" : " t"}" data-f="${esc(k)}" data-v="${esc(v)}" aria-pressed="${filt[k] === v}">` +
          `${i ? `<img src="${esc(i)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ""}${esc(v)}</button>`;
      }).join("")}</div></div>`;
    }).join("");
  }

  // 리포트 모드 오른쪽 열: 위키 일러스트·소개 대사(data/agent-wiki.js) + 전적 페이지의 캐릭터 스탯 전체 (최종값, 아래에 기본 + 추가)
  // 위키 키는 풀네임이다. 미보유 에이전트는 시트 이름(짧은 이름)뿐이라, 풀네임의 한 단어("제인 도"의 "제인")나 별칭으로 찾는다
  const nk = (s) => String(s || "").replace(/[\s·.「」]/g, "");
  const WIKI_ALIAS = { S빌리: "스타라이트빌리", 루시: "루시아나드몬테피오", 네코마타: "네코미야마나", 리나: "알렉산드리나세바스티안", 선브링어: "태양을가져온자" };
  function wikiOf(a) {
    const W = window.ZZZ_AGENT_WIKI || {}, keys = Object.keys(W), short = nk(a.name_mi18n);
    const k = keys.find((n) => nk(n) === nk(a.full_name_mi18n)) || keys.find((n) => nk(n) === (WIKI_ALIAS[short] || short)) ||
      keys.find((n) => n.split(" ").some((w) => nk(w) === short));
    return k ? W[k] : {};
  }
  // 추천 파티(data/party.js): id로 찾고, 미보유 에이전트(시트 이름뿐)는 이름이나 별칭으로 찾는다
  function partyHtml(a) {
    const { names = {}, teams = {} } = window.ZZZ_PARTY || {}, short = nk(a.name_mi18n);
    const id = teams[a.id] ? a.id : Object.keys(names).find((k) => [short, WIKI_ALIAS[short]].some((n) => n === nk(names[k]) || n === nk(names[k]).split("&")[0])); // 오피 → 오피&「도깨비불」
    if (!id || !teams[id]) return "";
    const rows = teams[id].map((t) => `<div class="row party">${t.map((m) =>
      `<span class="pm" title="${esc(names[m] || m)}"><img src="https://act-webstatic.hoyoverse.com/game_record/zzzv2/role_square_avatar/role_square_avatar_${esc(m)}.png" alt="" loading="lazy" referrerpolicy="no-referrer"><span>${esc(names[m] || m)}</span></span>`).join("")}</div>`).join("");
    return `<section><h3>추천 파티</h3><div class="card">${rows}</div><p class="fine" style="margin-top:8px">출처 · HoYoLAB</p></section>`;
  }
  // 스탯 아이콘: 전적 페이지 번들의 ZzzGamePanel* (property_id 기준, 속성 피해 보너스는 이름으로)
  // ponytail: 번들에서 본 id만 넣음, 새 스탯이 나오면 아이콘 없이 이름만 나온다
  const PANEL = { 1: "317ce2a47d66fd3e", 2: "4883b409fd524b6d", 3: "f2a930b4deba8528", 4: "ae8b5440f710fad8", 5: "09bfc76f660dd0d1", 6: "80d52f918714bed4",
    7: "2d4c15cee5a66ebe", 8: "c44eb009da6c398b", 9: "1b15470e75018348", 11: "f26955cea8f29f4f", 232: "b5cae085c3f59de9" };
  const statIcon = (p) => {
    const h = PANEL[p.property_id] || (/피해 보너스$/.test(p.property_name) ? "626f2ba663825112" : null);
    return h && `https://act.hoyoverse.com/gt-ui/assets/icons/${h}.svg`;
  };
  const rankBadge = (a) => /^[SA]$/.test(a.rarity) ? `<img class="rk" src="${chrome.runtime.getURL(`icons/agent_${a.rarity.toLowerCase()}.png`)}" alt="${esc(a.rarity)}급">` : "";
  function profileHtml(a) {
    const w = wikiOf(a);
    const img = w.img || a.role_square_url;
    const info = [a.level && `Lv. ${esc(a.level)}`, a.rank != null && `형상 시네마 ${esc(a.rank)}`,
      ...Object.values(FACETS).map((f) => { const [v, i] = f(a); return v && `${i ? `<img src="${esc(i)}" alt="" referrerpolicy="no-referrer">` : ""}${esc(v)}`; })]
      .filter(Boolean).map((t) => `<span>${t}</span>`).join("");
    // 위키 소개: 대사 줄과 "——누구" 출처 줄
    const quote = (w.desc || "").split("\n").filter(Boolean).map((l) => /^—/.test(l) ? `<p class="quote by">${esc(l)}</p>` : `<p class="quote">${esc(l)}</p>`).join("");
    const stats = (a.properties || []).map((p) => {
      const i = statIcon(p);
      return `<div class="row kv"><span class="k">${i ? `<span class="pi" style="--i:url('${esc(i)}')" aria-hidden="true"></span>` : ""}${esc(p.property_name)}</span>` +
        (p.add && p.base ? `<span class="ba" aria-label="기본 ${esc(p.base)}, 추가 ${esc(p.add)}"><span>${esc(p.base)}</span><span class="plus">+${esc(p.add)}</span></span>` : "") +
        `<span class="v">${esc(p.final || p.base)}</span></div>`;
    }).join("");
    return `<aside class="prof" data-id="${esc(a.id)}" aria-label="에이전트 프로필">
      <div class="hero">
        ${img ? `<img class="art" src="${esc(img)}" alt="${esc(a.name_mi18n)}" referrerpolicy="no-referrer">` : ""}
        <div class="nm">${rankBadge(a)}<h2>${esc(a.name_mi18n)}</h2></div>${a.full_name_mi18n && a.full_name_mi18n !== a.name_mi18n ? `<p class="fine">${esc(a.full_name_mi18n)}</p>` : ""}
        ${info ? `<div class="info" aria-label="기본 정보">${info}</div>` : ""}
      </div>
      <div class="in">
        ${/* 소개 섹션: 나중에 쓸 수도 있어서 숨겨 둠
        quote ? `<section><h3>소개</h3><div class="card"><div class="row">${quote}</div></div><p class="fine" style="margin-top:8px">출처 · HoYoWiki</p></section>` : */ ""}
        ${partyHtml(a)}
        ${stats ? `<section><h3>캐릭터 스탯</h3><div class="card">${stats}</div></section>` : ""}
      </div>
    </aside>`;
  }

  // 경계 손잡이: 끌기, 방향키(16px씩), 더블클릭(400px로 복귀)
  function sideGrip(g) {
    const k = g.dataset.side, dir = k === "nav" ? 1 : -1, panel = shadow.querySelector(".panel");
    const set = (w) => { sides[k] = clampSide(k, w); panel.style.setProperty(k === "nav" ? "--nw" : "--pw", sides[k] + "px"); g.setAttribute("aria-valuenow", sides[k]); };
    const save = () => { try { localStorage.setItem(SIDE_KEY, JSON.stringify(sides)); } catch (e) {} };
    g.onpointerdown = (e) => {
      e.preventDefault();
      const x0 = e.clientX, w0 = sides[k];
      g.setPointerCapture(e.pointerId);
      g.classList.add("on");
      g.onpointermove = (ev) => set(w0 + dir * (ev.clientX - x0));
      g.onpointerup = () => { g.onpointermove = g.onpointerup = null; g.classList.remove("on"); save(); };
    };
    g.onkeydown = (e) => {
      const d = { ArrowLeft: -16, ArrowRight: 16 }[e.key];
      if (!d) return;
      e.preventDefault();
      set(sides[k] + dir * d);
      save();
    };
    g.ondblclick = () => { set(400); save(); };
  }

  // 리포트 모드 갱신 상태: 보고 있는 에이전트의 갱신 시각·UID, 진행 상황이나 오류, 새로고침·삭제 버튼 (동작은 아래 REPORT에서 넣는다)
  const sync = { uid: "", msg: "", busy: false, start: null, clear: null };
  function syncHtml() {
    const a = lastAvatar, off = sync.busy ? " disabled" : "";
    const at = a.fetchedAt && new Date(a.fetchedAt).toLocaleString("ko-KR", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    return (at ? `<p class="when"><b>${esc(a.name_mi18n)}</b> 갱신: ${esc(at)}</p>` : "") +
      `<p class="fine smsg" role="status">${sync.msg}</p>` +
      (a.unowned ? "" : `<button class="hbtn" id="sone"${off}>이 에이전트 새로고침</button>`) +
      `<button class="hbtn main" id="sall"${off}>전체 새로고침</button>` +
      `<div class="sfoot"><span class="fine">UID ${esc(sync.uid.split(":").pop())}</span><button class="flink" id="sclear"${off} title="이 브라우저에 저장한 모든 계정의 분석 데이터를 삭제합니다">저장 데이터 삭제</button></div>`;
  }
  function bindSync() {
    const one = shadow.getElementById("sone");
    if (one) one.onclick = () => sync.start(lastAvatar.id);
    shadow.getElementById("sall").onclick = () => sync.start(null);
    shadow.getElementById("sclear").onclick = () => sync.clear();
  }

  // 리포트 모드 왼쪽 목록: 선택한 등급 기준 달성 여부와 교체할 디스크 수
  function navHtml() {
    const all = list();
    const shown = all.filter((a) => Object.entries(filt).every(([k, v]) => FACETS[k](a)[0] === v));
    const on = Object.keys(filt).length;
    const items = shown.map((a) => {
      const r = window.ZZZEval.evaluate(a, window.ZZZ_BENCHMARK, tier);
      const t = r.tiers[r.selected].result;
      const goal = a.unowned ? "미보유" : !t || t.pass === null ? "기준 없음" : t.pass ? "목표 달성" : `${t.checks.filter((c) => c.gap > 0).length}개 부족`;
      const swap = r.discs.filter((d) => d.tip.level === "high" || d.grade.key === "bad").length;
      const pic = a.role_square_url ? `<img src="${esc(a.role_square_url)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="ph" aria-hidden="true">${esc(String(a.name_mi18n).slice(0, 1))}</span>`;
      return `<a class="ag${a === lastAvatar ? " on" : ""}${a.unowned ? " un" : ""}" href="#${esc(a.id)}" title="${esc(`${a.name_mi18n} · ${goal}${swap ? ` · 디스크 ${swap}개 교체` : ""}`)}"${a === lastAvatar ? ' aria-current="page"' : ""}>` +
        `<span class="pic">${pic}${rankBadge(a)}` +
        `${a.level ? `<span class="lv">Lv. ${esc(a.level)}</span>` : ""}</span>` +
        `<b>${esc(a.name_mi18n)}</b><span class="gl${t && t.pass === false ? " no" : t && t.pass ? " ok" : ""}">${esc(goal)}</span></a>`;
    }).join("");
    return `<nav aria-label="에이전트 목록"><div class="brand"><img src="${chrome.runtime.getURL("icons/icon48.png")}" alt=""><b>디스크 페어리</b></div><div class="sync" id="sync">${syncHtml()}</div><div class="fbar"><button class="hbtn fbtn" id="filt" aria-expanded="${filtOpen}">필터${on ? `<span class="badge">${on}</span>` : ""}</button>` +
      `<span class="fine">${shown.length} / ${all.length}명</span>${on ? `<button class="flink" id="freset">초기화</button>` : ""}</div>` +
      (filtOpen ? `<div class="fpanel">${facetHtml()}</div>` : "") +
      `<div class="ags">${items || `<p class="fine" style="grid-column:1/-1">조건에 맞는 에이전트가 없습니다.</p>`}</div></nav>`;
  }

  function render(res) {
    ensureHost();
    const minimized = !!shadow.querySelector(".panel.min");
    const ref = res.ref;
    const notes = ref ? [ref.targetsRaw && `목표: ${ref.targetsRaw}`, ref.critRaw && `치명타: ${ref.critRaw}`, ref.note].filter(Boolean).join("\n") : "";
    const advice = res.advice.filter((a) => !/기준까지:|모두 달성/.test(a.text) && !(lastAvatar.unowned && /슬롯 비어 있음/.test(a.text)));
    const adviceHtml = advice.length
      ? advice.map((a) => `<div class="row adv ${a.level}"><span class="tag">${TAG[a.level]}</span><p>${esc(a.text)}</p></div>`).join("")
      : `<div class="row"><p class="muted" style="margin:0">바꿀 디스크가 없습니다.</p></div>`;
    const sel = res.tiers[res.selected];
    const borrowed = res.statFrom && res.statFrom !== sel.label ? `<p class="fine">시트의 ${esc(sel.label)} 탭에는 주옵·부옵 기준이 없어서, ${esc(res.statFrom)} 기준으로 판정합니다.</p>` : "";

    const navTop = REPORT && shadow.querySelector("nav") ? shadow.querySelector("nav").scrollTop : 0;
    const profTop = REPORT && shadow.querySelector(".prof") && shadow.querySelector(".prof").dataset.id === String(lastAvatar.id) ? shadow.querySelector(".prof").scrollTop : 0;
    shadow.innerHTML = `<style>${CSS}</style>
      <div class="panel${minimized ? " min" : ""}${REPORT ? " page" : ""}"${theme ? ` data-theme="${theme}"` : ""} role="dialog" aria-label="디스크 평가" style="--w:${clampWidth(width)}px${REPORT ? `;--nw:${sides.nav}px;--pw:${sides.prof}px` : ""}">
        ${REPORT ? navHtml() : `<div class="grip" title="드래그해서 폭 조절" aria-hidden="true"></div>`}
        <div class="scroll">
        <header>
          <div class="title"><span class="eyebrow">디스크 평가</span><h2>${esc(res.name)}</h2></div>
          ${REPORT ? "" : `<a class="hbtn" href="${esc(chrome.runtime.getURL("report.html"))}#${esc(lastAvatar.id)}" target="_blank" rel="noopener" title="보유한 에이전트 전체를 새 탭에서 분석합니다">전체 분석</a>`}
          <button class="icon" id="theme" aria-label="${isDark() ? "라이트 모드로 전환" : "다크 모드로 전환"}" title="${isDark() ? "라이트 모드" : "다크 모드"}">${isDark() ? "☀" : "☾"}</button>
          ${REPORT ? "" : `<button class="icon" id="min" aria-label="접기">${minimized ? "+" : "−"}</button>
          <button class="icon" id="close" aria-label="닫기">✕</button>`}
        </header>
        <div class="body">
          ${res.matched ? "" : `<p class="fine">시트에서 이 에이전트를 찾지 못했습니다. 전적 페이지에 표시된 이름: “${esc(lastAvatar.name_mi18n)}” / “${esc(lastAvatar.full_name_mi18n)}” (id ${esc(lastAvatar.id)})</p>`}
          <section><div class="segs" role="group" aria-label="평가 기준">${["basic", "good", "max"].map((k) => seg(k, res.tiers[k], res.selected)).join("")}</div></section>
          ${lastAvatar.unowned ? `<div class="summary"><div class="big">보유하지 않은 에이전트</div><p class="fine">시트의 권장 세팅만 보여 줍니다. 디스크 카드의 추천 주옵·부옵을 보고 미리 준비해 두세요.</p></div>` : summary(res) + goalBoxes(res)}
          <section><h3>조언</h3><div class="card">${adviceHtml}</div></section>
          ${engineSection(res)}
          ${skillSection(res)}
          ${setSection(res)}
          <section><h3>장착 디스크</h3><div class="discs">${[...res.discs, ...res.empty].sort((a, b) => a.slot - b.slot).map(discRow).join("")}</div>
            <p class="fine" style="margin-top:8px">오른쪽 숫자는 유효한 부옵이 강화된 횟수이며, 가중치를 반영해서 계산합니다. 배경색이 있는 부옵이 유효 옵션이고, +n은 그 부옵이 강화된 횟수입니다.</p>${borrowed}</section>
          ${notes ? `<details open><summary>시트 원문 메모</summary><pre>${esc(notes)}</pre></details>` : ""}
          <div class="foot"><p class="fine">기준 시트 · <a href="${SHEET_URL}" target="_blank" rel="noopener">${esc(window.ZZZ_BENCHMARK.version || "")}</a></p>
            <div class="btns"><a class="btn" href="${STORE_URL}" target="_blank" rel="noopener">업데이트 확인</a><a class="btn" href="${ISSUE_URL}" target="_blank" rel="noopener">개선사항 건의</a></div></div>
        </div>
        </div>
        ${REPORT ? profileHtml(lastAvatar) + SIDES.map((k) => `<div class="sgrip ${k === "nav" ? "l" : "r"}" data-side="${k}" role="separator" aria-orientation="vertical" tabindex="0" aria-label="${k === "nav" ? "에이전트 목록" : "프로필"} 폭 조절 (방향키, 더블클릭하면 원래대로)" aria-valuenow="${sides[k]}"></div>`).join("") : ""}
      </div>`;

    shadow.getElementById("theme").onclick = (e) => {
      theme = isDark() ? "light" : "dark";
      try { localStorage.setItem(THEME_KEY, theme); } catch (err) {}
      shadow.querySelector(".panel").dataset.theme = theme;
      e.currentTarget.textContent = isDark() ? "☀" : "☾";
      e.currentTarget.setAttribute("aria-label", isDark() ? "라이트 모드로 전환" : "다크 모드로 전환");
      e.currentTarget.title = isDark() ? "라이트 모드" : "다크 모드";
    };
    if (REPORT) {
      shadow.querySelector("nav").scrollTop = navTop;
      shadow.querySelector(".prof").scrollTop = profTop;
      shadow.querySelectorAll(".sgrip").forEach(sideGrip);
      bindSync();
      const again = () => render(window.ZZZEval.evaluate(lastAvatar, window.ZZZ_BENCHMARK, tier, pick));
      shadow.getElementById("filt").onclick = () => { filtOpen = !filtOpen; again(); };
      const fall = shadow.getElementById("fall");
      if (fall) fall.onclick = () => {
        showAll = !showAll;
        try { localStorage.setItem(HIDE_KEY, showAll ? "0" : "1"); } catch (e) {}
        if (!showAll && lastAvatar.unowned) location.hash = roster[0].id; else again();
      };
      const reset = shadow.getElementById("freset");
      if (reset) reset.onclick = () => { for (const k in filt) delete filt[k]; again(); };
    }
    shadow.querySelectorAll("[data-f]").forEach((b) =>
      b.addEventListener("click", () => {
        const { f, v } = b.dataset;
        if (filt[f] === v) delete filt[f]; else filt[f] = v;
        render(window.ZZZEval.evaluate(lastAvatar, window.ZZZ_BENCHMARK, tier, pick));
      })
    );
    const grip = shadow.querySelector(".grip");
    if (grip) {
    grip.onpointerdown = (e) => {
      const panel = shadow.querySelector(".panel");
      const x0 = e.clientX, w0 = panel.offsetWidth;
      grip.setPointerCapture(e.pointerId);
      grip.classList.add("on");
      grip.onpointermove = (ev) => { width = clampWidth(w0 + x0 - ev.clientX); panel.style.setProperty("--w", width + "px"); };
      grip.onpointerup = () => {
        grip.onpointermove = grip.onpointerup = null;
        grip.classList.remove("on");
        try { localStorage.setItem(WIDTH_KEY, width); } catch (err) {}
      };
    };
    grip.ondblclick = () => { width = 400; shadow.querySelector(".panel").style.setProperty("--w", "400px"); try { localStorage.removeItem(WIDTH_KEY); } catch (err) {} };
    shadow.getElementById("close").onclick = () => host.remove();
    shadow.getElementById("min").onclick = (e) => {
      const p = shadow.querySelector(".panel");
      p.classList.toggle("min");
      e.currentTarget.textContent = p.classList.contains("min") ? "+" : "−";
    };
    }
    shadow.querySelectorAll("[data-tier]").forEach((b) =>
      b.addEventListener("click", () => {
        tier = b.dataset.tier;
        try { localStorage.setItem(KEY, tier); } catch (e) {}
        render(window.ZZZEval.evaluate(lastAvatar, window.ZZZ_BENCHMARK, tier, pick));
      })
    );
    shadow.querySelectorAll("[data-pick]").forEach((b) =>
      b.addEventListener("click", () => {
        pick = b.dataset.pick;
        render(window.ZZZEval.evaluate(lastAvatar, window.ZZZ_BENCHMARK, tier, pick));
      })
    );
  }

  function show(avatar) {
    lastAvatar = avatar;
    pick = null;
    rememberIcons(avatar);
    const draw = () => render(window.ZZZEval.evaluate(lastAvatar, window.ZZZ_BENCHMARK, tier, pick));
    if (document.body) draw();
    else document.addEventListener("DOMContentLoaded", draw, { once: true });
  }

  if (REPORT) {
    // 리포트 탭: 오늘 받은 결과가 있으면 그대로 보여 주고, 날짜가 바뀌었으면 전적 탭에 연결해서 새로 받아 온다. #id로 에이전트별 화면을 나눈다
    const status = document.getElementById("status");
    // 보여 줄 에이전트가 있으면 목록 위의 갱신 줄에, 없으면 화면 가운데에 알린다
    const say = (html, busy = false) => {
      sync.msg = html; sync.busy = busy;
      if (!roster.length) { status.innerHTML = html; return; }
      const el = shadow && shadow.getElementById("sync");
      if (el) { el.innerHTML = syncHtml(); bindSync(); }
    };
    const RECORD = "https://act.hoyolab.com/app/zzz-game-record/";
    const retry = ` <a href="${RECORD}" target="_blank" rel="noopener">전적 페이지</a>에서 로그인을 확인한 뒤 이 탭을 새로고침하세요.`;
    const route = () => {
      const a = list().find((x) => String(x.id) === decodeURIComponent(location.hash.slice(1))) || roster[0];
      if (a && a !== lastAvatar) show(a);
    };
    window.addEventListener("hashchange", route);
    // 전적 탭이 다 뜰 때까지 기다린다 (status는 tabs 권한 없이도 보인다)
    const loaded = (id, fresh) => new Promise((resolve) => {
      const check = (tabId, info) => { if (tabId === id && info.status === "complete") { chrome.tabs.onUpdated.removeListener(check); resolve(); } };
      chrome.tabs.onUpdated.addListener(check);
      if (!fresh) chrome.tabs.get(id).then((t) => { if (t.status === "complete") check(id, t); }); // 새로고침 직후엔 이전 페이지의 complete가 보일 수 있다
    });
    // 계정(서버:UID)별 마지막 결과. 평가 결과가 아니라 받은 원본을 저장해서, 시트가 바뀌어도 새 기준으로 다시 평가한다.
    // 저장소를 못 쓰면 저장 없이 동작한다.
    const store = (mode, run) => new Promise((resolve, reject) => {
      const open = indexedDB.open("zzzReport", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("rosters", { keyPath: "uid" });
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result, tx = db.transaction("rosters", mode), req = run(tx.objectStore("rosters"));
        tx.oncomplete = () => { db.close(); resolve(req.result); };
        tx.onabort = () => { db.close(); reject(tx.error); };
      };
    });
    const apply = (saved) => {
      const scroll = shadow && shadow.querySelector(".scroll"), top = scroll ? scroll.scrollTop : 0;
      const id = lastAvatar && lastAvatar.id, kept = pick;
      roster = saved.all; ghosts = null;
      sync.uid = saved.uid;
      roster.forEach(rememberIcons);
      status.remove();
      route();
      if (id === lastAvatar.id) { // 보던 에이전트면 고른 조건과 스크롤 위치를 유지한다
        if (kept) { pick = kept; render(window.ZZZEval.evaluate(lastAvatar, window.ZZZ_BENCHMARK, tier, pick)); }
        shadow.querySelector(".scroll").scrollTop = top;
      }
    };
    // 이 브라우저의 날짜 기준으로 오늘 받은 에이전트만 저장된 정보를 그대로 쓴다
    const isToday = (a) => new Date(a.fetchedAt || 0).toDateString() === new Date().toDateString();
    async function receive(m) {
      const old = await store("readonly", (s) => s.get(m.uid)).catch(() => null);
      const at = Date.now(), prev = new Map(((old && old.all) || []).map((a) => [a.id, a]));
      const fresh = new Map(m.all.map((a) => [a.id, { ...a, fetchedAt: at }]));
      const saved = { uid: m.uid, at, failed: m.failed, all: m.ids.map((id) => fresh.get(id) || prev.get(id)).filter(Boolean) };
      if (!saved.all.length) return say("에이전트 정보를 하나도 받지 못했습니다." + retry);
      const reused = m.failed.filter((id) => prev.has(id)).length;
      sync.busy = false;
      sync.msg = m.failed.length ? `${m.failed.length}명의 정보를 받지 못했습니다.${reused ? ` 그중 ${reused}명은 이전 정보로 표시합니다.` : ""}` : "";
      apply(saved);
      await store("readwrite", (s) => s.put(saved)).catch((e) => console.warn("[ZZZ 디스크 페어리] 결과를 저장하지 못했습니다.", e));
    }
    sync.clear = () => store("readwrite", (s) => s.clear()).then(() => say("저장된 데이터를 삭제했습니다."), () => say("저장된 데이터를 삭제하지 못했습니다."));
    // 팝업이 넘긴 전적 탭(?tab=)을 쓰고, 없으면 찾는다. 그래도 없으면 뒤에서 열고,
    // content script가 없는 탭(확장 설치·업데이트 전에 연 탭)이면 한 번 새로고침한다
    // target: 새로 받을 에이전트 id, null이면 전체, 없으면 오늘 받지 않은 에이전트만. 오늘 받지 않은 에이전트는 항상 받는다
    sync.start = async (target) => {
      if (sync.busy) return;
      say("전적 페이지에 연결하는 중입니다.", true);
      try {
        const have = {};
        if (target !== null) for (const r of await store("readonly", (s) => s.getAll()).catch(() => []))
          have[r.uid] = r.all.filter((a) => isToday(a) && String(a.id) !== String(target)).map((a) => a.id);
        const given = Number(new URLSearchParams(location.search).get("tab"));
        let tab = given ? await chrome.tabs.get(given).catch(() => null) : null;
        if (!tab) [tab] = await chrome.tabs.query({ url: RECORD + "*" });
        if (!tab) {
          say("HoYoLAB 전적 페이지를 여는 중입니다.", true);
          tab = await chrome.tabs.create({ url: RECORD, active: false });
        }
        await loaded(tab.id);
        connect(tab, have, false);
      } catch (e) { say("전적 페이지에 연결하지 못했습니다." + retry); }
    };
    // 오늘 이미 다 받았으면 요청하지 않는다. 주소의 에이전트가 저장된 목록에 없으면 새로 얻은 것이므로 받는다
    let autoDay = null; // 실패해도 자동 요청은 하루에 한 번만 한다
    const auto = async () => {
      const today = new Date().toDateString();
      if (sync.busy || autoDay === today) return;
      autoDay = today;
      const all = await store("readonly", (s) => s.getAll()).catch(() => []);
      const saved = all.length ? all.reduce((a, b) => (b.at > a.at ? b : a)) : null;
      if (saved && !roster.length) apply(saved);
      const id = decodeURIComponent(location.hash.slice(1));
      const known = !id || list().some((a) => String(a.id) === id);
      if (saved && known && saved.all.every(isToday) && !(saved.failed || []).length) return;
      sync.start();
    };
    auto();
    // 탭을 열어 둔 채 날짜가 바뀌면 다시 볼 때 새로 받는다
    document.addEventListener("visibilitychange", () => { if (!document.hidden) auto(); });
    function connect(tab, have, reloaded) {
      say("전적 페이지에서 에이전트 목록을 기다리는 중입니다.", true);
      let done = false, heard = false;
      const port = chrome.tabs.connect(tab.id, { name: "zzzReport" });
      port.onMessage.addListener((m) => {
        if (done) return;
        heard = true;
        if (m.progress) say(`에이전트 정보를 불러오는 중입니다. (${m.progress.done}/${m.progress.total})`, true);
        if (m.error) { done = true; say(esc(m.error)); port.disconnect(); }
        if (m.all) { done = true; port.disconnect(); receive(m); }
      });
      port.postMessage({ have });
      port.onDisconnect.addListener(async () => {
        if (done) return;
        if (heard || reloaded) return say("전적 페이지와 연결이 끊겼습니다." + retry);
        say("전적 페이지를 새로고침하는 중입니다.", true);
        try {
          const wait = loaded(tab.id, true);
          await chrome.tabs.reload(tab.id);
          await wait;
          connect(tab, have, true);
        } catch (e) { say("전적 페이지에 연결하지 못했습니다." + retry); }
      });
    }
    return;
  }

  // 리포트 탭이 요청하면 inject.js에 수집을 시키고, 진행 상황과 결과를 그대로 넘긴다
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== "zzzReport") return;
    const relay = (ev) => {
      const d = ev.source === window && ev.data && ev.data.__zzzDiscAdvisor ? ev.data : null;
      if (d && (d.progress || d.all || d.error)) try { port.postMessage(d); } catch (e) {}
    };
    window.addEventListener("message", relay);
    port.onDisconnect.addListener(() => window.removeEventListener("message", relay));
    port.onMessage.addListener((m) => window.postMessage({ __zzzDiscAdvisor: true, cmd: "all", have: m.have }, "*"));
  });

  // 페이지는 한 번 불러온 에이전트를 다시 요청하지 않는다 (A → B → A를 누르면 응답이 안 옴).
  // 그래서 받은 응답을 id별로 모아 두고, 클릭한 카드가 어느 에이전트인지 찾아서 다시 그린다.
  const seen = new Map();
  // 클릭 지점에서 카드 크기(이미지 3장 이하)까지만 올라가며, 이미지 URL(1순위)이나 이름(2순위)이 딱 한 명에게만 맞는 요소를 찾는다.
  // ponytail: 카드 HTML에 에이전트 이미지 URL이나 이름이 있어야 동작함, 안 되면 페이지 DOM을 보고 선택자로 바꿀 것
  function whoIs(target) {
    const urls = (a) => Object.values(a).filter((v) => typeof v === "string" && v.startsWith("http"));
    for (let el = target, i = 0; el && el !== document.body && i < 8; el = el.parentElement, i++) {
      if (el.querySelectorAll("img").length > 3) return null; // 카드를 벗어나 목록까지 올라옴
      const html = el.outerHTML, text = el.textContent || "";
      let hit = [...seen.values()].filter((a) => urls(a).some((u) => html.includes(u)));
      if (!hit.length) hit = [...seen.values()].filter((a) => [a.full_name_mi18n, a.name_mi18n].some((n) => n && text.includes(n)));
      if (hit.length === 1) return hit[0];
      if (hit.length > 1) return null;
    }
    return null;
  }
  document.addEventListener("click", (ev) => {
    if (host && ev.composedPath().includes(host)) return; // 패널 안 클릭은 무시
    const a = seen.size && whoIs(ev.target);
    // 처음 보는 에이전트면 페이지가 요청하므로 message에서 그린다
    if (a && (a !== lastAvatar || !document.contains(host))) show(a);
  }, true);

  window.addEventListener("message", (ev) => {
    if (ev.source !== window || !ev.data || !ev.data.__zzzDiscAdvisor) return;
    const list = ev.data.payload && ev.data.payload.data && ev.data.payload.data.avatar_list;
    if (!list || !list.length) return;
    for (const a of list) seen.set(a.id, a);
    show(list[0]);
  });
})();
