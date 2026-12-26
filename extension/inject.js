// 페이지(MAIN world)에서 실행: 페이지가 원래 보내는 avatar/info 응답을 복사해서 content script로 전달한다.
// 추가 API 호출은 사용자가 전체 리포트를 열 때(cmd: "all")만 보낸다.
(() => {
  const INFO = "/zzz/avatar/info", BASIC = "/zzz/avatar/basic";
  const post = (msg) => window.postMessage({ __zzzDiscAdvisor: true, ...msg }, "*");

  // 전체 리포트용: 페이지가 마지막으로 부른 전적 API 주소(서버·UID)와 페이지가 보낸 x-rpc-* 헤더(언어, 앱 버전 등)
  // 응답 자체는 모아 두지 않는다. 디스크나 계정이 바뀐 뒤에도 옛 정보를 보여 주게 되므로 요청받을 때마다 새로 받는다.
  let apiUrl = null, rpcHeaders = {}, gotApi;
  const apiReady = new Promise((r) => { gotApi = r; });
  function keepHeaders(headers) {
    for (const [k, v] of new Headers(headers || {})) if (k.startsWith("x-rpc-")) rpcHeaders[k] = v;
  }
  function onResponse(url, body) {
    const u = new URL(url, location.href);
    if (body && body.retcode === 0 && u.searchParams.get("role_id")) { apiUrl = u; gotApi(); }
    if (url.includes(INFO)) post({ payload: body });
  }
  const watched = (url) => url && url.includes("/game_record_zzz/api/zzz/");

  const origFetch = window.fetch;
  window.fetch = async function (...args) {
    const res = await origFetch.apply(this, args);
    try {
      const req = args[0];
      const url = typeof req === "string" ? req : req && req.url;
      if (watched(url)) {
        if (req instanceof Request) keepHeaders(req.headers);
        if (args[1] && args[1].headers) keepHeaders(args[1].headers);
        res.clone().json().then((b) => onResponse(url, b)).catch(() => {});
      }
    } catch (e) {}
    return res;
  };

  const origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__zzzUrl = String(url);
    return origOpen.call(this, method, url, ...rest);
  };
  const origSetHeader = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.setRequestHeader = function (k, v) {
    if (watched(this.__zzzUrl) && /^x-rpc-/i.test(k)) rpcHeaders[k.toLowerCase()] = v;
    return origSetHeader.call(this, k, v);
  };
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...args) {
    if (watched(this.__zzzUrl)) {
      const url = this.__zzzUrl;
      this.addEventListener("load", () => {
        try {
          onResponse(url, this.responseType === "json" ? this.response : JSON.parse(this.responseText));
        } catch (e) {}
      });
    }
    return origSend.apply(this, args);
  };

  // 에이전트 목록을 받고, 리포트가 이미 가진 에이전트(have: { "서버:UID": [id] })를 뺀 나머지의 상세 정보를 요청한다.
  // avatar/info는 id를 하나만 받는다 (2개부터 retcode -400005, 2026-12-26 실제 응답으로 확인).
  // ponytail: 동시 2개 고정, HoYoLAB이 요청 제한을 걸면 간격을 두는 쪽으로 바꿀 것
  async function fetchAll(have) {
    // 방금 열린 탭이면 페이지가 전적 API를 한 번 부를 때까지 기다린다. 로그인이 안 되어 있으면 이 요청 자체가 없다.
    const timeout = new Promise((r) => setTimeout(r, 20000));
    await Promise.race([apiReady, timeout]);
    if (!apiUrl) throw new Error("전적 페이지에서 전적 정보를 받지 못했습니다. HoYoLAB에 로그인되어 있는지 확인해 주세요.");
    // 받는 도중에 계정을 바꿔도 섞이지 않게 서버·UID를 고정한다
    const server = apiUrl.searchParams.get("server") || "", uid = apiUrl.searchParams.get("role_id");
    const api = (path) => apiBase + path + `?server=${encodeURIComponent(server)}&role_id=${encodeURIComponent(uid)}`;
    const apiBase = apiUrl.href.replace(/\/zzz\/.*/, "");
    const basicRes = await origFetch(api(BASIC), { credentials: "include", headers: rpcHeaders });
    const basic = await basicRes.json();
    if (basic.retcode === -100) throw new Error("HoYoLAB 로그인이 풀렸습니다. 전적 페이지에서 다시 로그인해 주세요.");
    if (basic.retcode !== 0) throw new Error(`에이전트 목록을 받지 못했습니다. (${basic.message || "HTTP " + basicRes.status})`);
    const basicList = basic.data.avatar_list || [], infoById = new Map();
    const key = `${server}:${uid}`, known = new Set(have[key] || []);
    const need = basicList.map((a) => a.id).filter((id) => !known.has(id)), total = need.length;
    let next = 0, done = 0;
    const getInfo = async (id) => {
      // 페이지와 같은 모양으로 보낸다 (URLSearchParams는 id_list[]를 id_list%5B%5D로 인코딩한다)
      const res = await origFetch(`${api(INFO)}&id_list[]=${encodeURIComponent(id)}&need_wiki=true`, { credentials: "include", headers: rpcHeaders });
      const body = await res.json();
      if (body.retcode !== 0) throw Object.assign(new Error(body.message || `HTTP ${res.status}`), { retcode: body.retcode });
      return (body.data.avatar_list || [])[0];
    };
    const worker = async () => {
      while (next < total) {
        const id = need[next++];
        try {
          const info = await getInfo(id);
          if (info) infoById.set(id, info);
        } catch (e) {
          if (e.retcode === -100) throw new Error("HoYoLAB 로그인이 풀렸습니다. 전적 페이지에서 다시 로그인해 주세요.");
        }
        post({ progress: { done: ++done, total } });
      }
    };
    await Promise.all([worker(), worker()]);
    // ids: 보유 에이전트 전체, failed: 요청했지만 못 받은 에이전트, all: 새로 받은 에이전트 (목록 항목에 상세 정보를 덮어쓴다)
    return { uid: key, ids: basicList.map((a) => a.id), failed: need.filter((id) => !infoById.has(id)),
      all: basicList.filter((a) => infoById.has(a.id)).map((a) => ({ ...a, ...infoById.get(a.id) })) };
  }

  window.addEventListener("message", (ev) => {
    if (ev.source !== window || !ev.data || !ev.data.__zzzDiscAdvisor || ev.data.cmd !== "all") return;
    fetchAll(ev.data.have || {}).then(post, (e) => post({ error: e.message }));
  });
})();
