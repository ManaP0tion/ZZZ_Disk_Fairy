// 팝업: 전적 페이지가 이미 열려 있으면 그 탭으로, 아니면 새 탭으로 연다.
const URL = "https://act.hoyolab.com/app/zzz-game-record/";
async function openRecord() {
  const [tab] = await chrome.tabs.query({ url: URL + "*" });
  if (!tab) return chrome.tabs.create({ url: URL });
  await chrome.windows.update(tab.windowId, { focused: true });
  return chrome.tabs.update(tab.id, { active: true });
}
document.getElementById("go").onclick = async () => {
  await openRecord();
  window.close();
};
// 전체 에이전트 분석: 전적 페이지를 준비하고, 진행 상황이 보이도록 리포트 탭을 바로 옆에 앞으로 연다.
document.getElementById("report").onclick = async () => {
  const [found] = await chrome.tabs.query({ url: URL + "*" });
  const tab = found || await chrome.tabs.create({ url: URL, active: false });
  await chrome.tabs.create({ url: `report.html?tab=${tab.id}`, index: tab.index + 1, windowId: tab.windowId });
  window.close();
};
document.getElementById("ver").textContent = "v" + chrome.runtime.getManifest().version;
// 패치노트: 이 버전의 노트가 있고 아직 안 봤으면 한 번만 보여 준다
const notes = document.getElementById("notes"), ver = chrome.runtime.getManifest().version;
try {
  if (notes.dataset.ver === ver && localStorage.getItem("seenNotes") !== ver) {
    notes.hidden = false;
    localStorage.setItem("seenNotes", ver);
  }
} catch (e) {}
// 업데이트 확인: 웹 스토어에 새 버전이 있으면 받아서 바로 적용한다 (확장 관리 페이지의 업데이트 버튼과 같은 효과)
const upd = document.getElementById("update");
upd.onclick = async () => {
  upd.textContent = "확인 중…";
  try {
    chrome.runtime.onUpdateAvailable.addListener(() => chrome.runtime.reload()); // 다운로드가 끝나면 적용
    const { status, version } = await chrome.runtime.requestUpdateCheck();
    upd.textContent = status === "update_available" ? `v${version} 받는 중…`
      : status === "throttled" ? "잠시 후 다시 시도해 주세요" : "최신 버전입니다";
  } catch (e) { upd.textContent = "확인하지 못했습니다"; }
};
