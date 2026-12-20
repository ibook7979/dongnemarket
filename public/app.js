const state = {
  user: null,
  config: { product_categories: [], service_categories: [], news_categories: [], payment: { notice: "안전결제 준비 중입니다." } },
  newsCategory: "",
  mode: "product",
  condition: "",
  category: "",
  q: "",
  onlyMineHood: false,
  view: "home",
  chatId: null,
  lastMessageId: 0,
  pollTimer: null,
};

const app = document.getElementById("app");
const modal = document.getElementById("modal");
const modalBody = document.getElementById("modalBody");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const won = (n) => n > 0 ? Number(n).toLocaleString("ko-KR") + "원" : "가격 상담";
const timeText = (ts) => new Date(ts * 1000).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });
const dateText = (ts) => new Date(ts * 1000).toLocaleDateString("ko-KR", { year: "numeric", month: "long", day: "numeric" });
function agoText(ts) {
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - ts);
  if (diff < 60) return "방금 전";
  if (diff < 3600) return `${Math.floor(diff / 60)}분 전`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}시간 전`;
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)}일 전`;
  return dateText(ts);
}
const initialOf = (name) => esc(String(name || "동").trim().slice(0, 1) || "동");
const conditionLabel = (item) => item.condition === "new" ? "새 상품" : "중고";
const conditionBadge = (item) => item.kind === "product"
  ? `<span class="badge ${item.condition === "new" ? "condition-new" : "condition-used"}">${conditionLabel(item)}</span> ` : "";
const CATEGORY_ICONS = {
  "디지털기기": "📱", "가구·인테리어": "🛋️", "생활·주방": "🍳", "의류·잡화": "👕",
  "도서·취미": "📚", "스포츠·레저": "🚲", "유아동": "🧸", "기타": "🧺",
  "AI·컴퓨터": "🤖", "자격 과정 상담": "🎓", "방과후·코딩": "💻", "스마트농업·드론": "🚁",
  "공간정보·GIS": "🗺️", "외국어": "🌐", "음악·미술": "🎨", "생활 서비스": "🧹",
};
const categoryIcon = (c) => CATEGORY_ICONS[c] || "✨";
const stars = (n) => "★".repeat(Math.round(n)) + "☆".repeat(5 - Math.round(n));
function mannerBar(temp) {
  const pct = Math.max(0, Math.min(100, temp));
  const color = temp >= 50 ? "#e8590c" : temp >= 40 ? "#f2a81d" : temp >= 36.5 ? "#2f9e6e" : "#5b8def";
  return `<span class="manner"><span class="manner-temp" style="color:${color}">${Number(temp).toFixed(1)}℃</span>
    <span class="manner-track"><span class="manner-fill" style="width:${pct}%;background:${color}"></span></span></span>`;
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "요청을 처리하지 못했습니다.");
  return data;
}

function toast(message) {
  const el = document.getElementById("toast");
  el.textContent = message;
  el.classList.remove("hidden");
  setTimeout(() => el.classList.add("hidden"), 2600);
}

function openModal(html) {
  modalBody.innerHTML = html;
  modal.classList.remove("hidden");
}
function closeModal() {
  modal.classList.add("hidden");
  modalBody.innerHTML = "";
}
document.getElementById("modalClose").addEventListener("click", closeModal);
modal.addEventListener("click", (e) => { if (e.target === modal) closeModal(); });

function setTab(view) {
  state.view = view;
  document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b.dataset.nav === view));
  if (state.pollTimer && view !== "chatRoom") {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
}

function updateHoodButton() {
  const btn = document.getElementById("neighborhoodBtn");
  btn.innerHTML = state.user?.neighborhood
    ? `<span class="hood-name">${esc(state.user.neighborhood)}</span><span class="hood-caret">⌄</span>`
    : `<span class="hood-name">내 동네</span><span class="hood-caret">⌄</span>`;
}
document.getElementById("neighborhoodBtn").addEventListener("click", () => {
  if (!state.user) return showAuth("login");
  openModal(`
    <h2>내 동네 설정</h2>
    <p class="meta">동네를 정하면 같은 동네 글만 모아 볼 수 있습니다. 예: 한솔동, 보람동, 판교동</p>
    <form id="hoodForm">
      <label for="hoodInput">내 동네</label>
      <input id="hoodInput" value="${esc(state.user.neighborhood || "")}" maxlength="30" placeholder="동네 이름을 입력하세요">
      <button class="btn block" type="submit">저장하기</button>
    </form>`);
  document.getElementById("hoodForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const data = await api("/api/me", { method: "PATCH", body: JSON.stringify({ neighborhood: document.getElementById("hoodInput").value }) });
      state.user = data.user;
      updateHoodButton();
      closeModal();
      toast("내 동네를 저장했습니다.");
      renderHome();
    } catch (err) { toast(err.message); }
  });
});

function listingCard(item) {
  const flag = item.status === "done" ? '<span class="status-flag done">거래완료</span>'
    : item.status === "reserved" ? '<span class="status-flag">예약중</span>' : "";
  const emptyIcon = item.kind === "service" ? "🎓" : "🧺";
  const emptyText = item.kind === "service" ? "강사·서비스" : conditionLabel(item);
  return `
  <button class="listing" data-open-listing="${item.id}" aria-label="${esc(item.title)} 상세 보기">
    <span class="thumb">${item.photo
      ? `<img src="${esc(item.photo)}" alt="" loading="lazy">`
      : `<span class="thumb-empty"><span class="big" aria-hidden="true">${emptyIcon}</span><small>${emptyText}</small></span>`}${flag}</span>
    <span class="listing-main">
      <span>${conditionBadge(item)}<span class="badge${item.kind === "service" ? " amber" : ""}">${esc(item.category)}</span></span>
      <h3>${esc(item.title)}</h3>
      <span class="meta">${esc(item.neighborhood || "동네 미설정")} · ${item.bumped_at > item.created_at ? `끌올 ${agoText(item.bumped_at)}` : agoText(item.created_at)}</span>
      <span class="card-meta">
        <span class="price${item.price > 0 ? "" : " consult"}">${item.kind === "service" && item.price <= 0 ? "상담 문의" : won(item.price)}</span>
        <span class="fav-count"><span aria-label="관심 ${item.favorite_count}"><span class="heart" aria-hidden="true">♥</span> ${item.favorite_count}</span>
        <span aria-label="채팅 ${item.chat_count || 0}">💬 ${item.chat_count || 0}</span>
        <span aria-label="조회 ${item.view_count || 0}">👁 ${item.view_count || 0}</span></span>
      </span>
    </span>
  </button>`;
}

function newsCard(item) {
  const d = new Date(item.created_at * 1000);
  const excerpt = String(item.body || "").replace(/\s+/g, " ").trim();
  return `
  <button class="news-item" data-open-news="${item.id}" aria-label="${esc(item.title)} 소식 보기">
    <span class="news-date"><strong>${d.getDate()}</strong><small>${d.getMonth() + 1}월</small></span>
    <span class="news-main">
      <span class="badge amber">${esc(item.category)}</span>${item.pinned ? ' <span class="pin">📌 고정</span>' : ""}
      <h3>${esc(item.title)}</h3>
      ${item.event_date ? `<p>🗓 ${esc(item.event_date)}</p>` : ""}
      ${excerpt ? `<p>${esc(excerpt)}</p>` : ""}
    </span>
  </button>`;
}

function bindNewsButtons(root) {
  root.querySelectorAll("[data-open-news]").forEach((b) =>
    b.addEventListener("click", () => showNews(Number(b.dataset.openNews))));
}

async function showNews(id) {
  try {
    const { news: item } = await api(`/api/news/${id}`);
    openModal(`
      <p style="margin:0 0 8px"><span class="badge amber">${esc(item.category)}</span>${item.pinned ? ' <span class="pin">📌 고정</span>' : ""}</p>
      <h2>${esc(item.title)}</h2>
      <p class="meta">${dateText(item.created_at)} · 동네마켓 강사 소식</p>
      ${item.event_date ? `<div class="notice">🗓 일정: ${esc(item.event_date)}</div>` : ""}
      <div class="detail-body">${esc(item.body || "자세한 내용은 상담으로 안내합니다.")}</div>
      <div class="form-tip">자격 과정은 상담과 제휴 교육기관 연계로 안내합니다. 궁금한 점은 강사·서비스에서 상담 문의를 남겨 주세요.</div>
      <button class="btn block" id="newsToService">강사·서비스 둘러보기</button>
      ${state.user?.is_admin ? `<div class="action-row">
        <button class="btn secondary" id="newsEditBtn">소식 수정</button>
        <button class="btn danger" id="newsDeleteBtn">소식 삭제</button>
      </div>` : ""}`);
    document.getElementById("newsToService").addEventListener("click", () => {
      closeModal(); state.mode = "service"; state.category = ""; renderHome();
    });
    document.getElementById("newsEditBtn")?.addEventListener("click", () => showNewsForm(item));
    document.getElementById("newsDeleteBtn")?.addEventListener("click", async () => {
      if (!confirm("이 소식을 삭제할까요?")) return;
      try {
        await api(`/api/admin/news/${item.id}`, { method: "DELETE" });
        closeModal(); toast("소식을 삭제했습니다."); renderNews();
      } catch (err) { toast(err.message); }
    });
  } catch (err) { toast(err.message); }
}

function showNewsForm(editItem = null) {
  const categories = state.config.news_categories?.length
    ? state.config.news_categories
    : ["새 강사 소개", "강의·행사 일정", "기관 출강 소식", "자격 과정 상담 안내", "공지"];
  openModal(`
    <h2>${editItem ? "강사 소식 수정" : "강사 소식 등록"}</h2>
    <p class="meta">새 강사 소개, 강의·행사 일정, 기관 출강 소식, 자격 과정 상담 안내를 올릴 수 있습니다. 자격 과정은 상담·제휴 연계로만 표현해 주세요.</p>
    <form id="newsForm">
      <label for="newsCategory">소식 종류</label>
      <select id="newsCategory">${categories.map((c) => `<option ${editItem?.category === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>
      <label for="newsTitle">제목</label>
      <input id="newsTitle" maxlength="120" required value="${esc(editItem?.title || "")}" placeholder="예: 새 AI 실무 강사님을 소개합니다">
      <label for="newsEventDate">일정 (선택)</label>
      <input id="newsEventDate" maxlength="40" value="${esc(editItem?.event_date || "")}" placeholder="예: 12월 28일 토요일 오후 2시">
      <label for="newsBody">내용</label>
      <textarea id="newsBody" maxlength="6000" placeholder="소식 내용을 적어 주세요">${esc(editItem?.body || "")}</textarea>
      <label class="check-row"><input type="checkbox" id="newsPinned" ${editItem?.pinned ? "checked" : ""}> 목록 맨 위에 고정하기</label>
      <button class="btn block" type="submit">${editItem ? "수정 저장" : "소식 등록하기"}</button>
    </form>`);
  document.getElementById("newsForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const payload = {
      category: document.getElementById("newsCategory").value,
      title: document.getElementById("newsTitle").value,
      event_date: document.getElementById("newsEventDate").value,
      body: document.getElementById("newsBody").value,
      pinned: document.getElementById("newsPinned").checked,
    };
    try {
      if (editItem) await api(`/api/admin/news/${editItem.id}`, { method: "PUT", body: JSON.stringify(payload) });
      else await api("/api/admin/news", { method: "POST", body: JSON.stringify(payload) });
      closeModal(); toast(editItem ? "소식을 수정했습니다." : "소식을 등록했습니다.");
      renderNews();
    } catch (err) { toast(err.message); }
  });
}

async function renderNews() {
  setTab("news");
  const categories = state.config.news_categories || [];
  app.innerHTML = `
    <div class="page-head">
      <h1>강사 소식</h1>
      <p>새 강사 소개, 강의·행사 일정, 기관 출강 소식, 자격 과정 상담 안내를 전합니다.</p>
    </div>
    <div class="chips">
      <button class="chip ${!state.newsCategory ? "active" : ""}" data-news-category="">전체</button>
      ${categories.map((c) => `<button class="chip ${state.newsCategory === c ? "active" : ""}" data-news-category="${esc(c)}">${esc(c)}</button>`).join("")}
    </div>
    ${state.user?.is_admin ? `<button class="btn amber block" id="newsWriteBtn" style="margin:0 0 14px">＋ 강사 소식 등록하기 (관리자)</button>` : ""}
    <div id="newsArea"><div class="skeleton"></div><p class="loading-note">소식을 불러오는 중입니다…</p></div>
    <div class="form-tip">자격 과정은 상담과 제휴 교육기관 연계로 안내합니다. 동네마켓은 대한민국4차산업협회·TGAI가 운영합니다.</div>`;
  app.querySelectorAll("[data-news-category]").forEach((b) => b.addEventListener("click", () => {
    state.newsCategory = b.dataset.newsCategory; renderNews();
  }));
  document.getElementById("newsWriteBtn")?.addEventListener("click", () => showNewsForm());
  const area = document.getElementById("newsArea");
  try {
    const params = new URLSearchParams();
    if (state.newsCategory) params.set("category", state.newsCategory);
    const data = await api(`/api/news?${params}`);
    if (!data.news.length) {
      area.innerHTML = `
        <div class="empty">
          <div class="empty-icon" aria-hidden="true">📣</div>
          <h2>아직 올라온 강사 소식이 없습니다</h2>
          <p>새 강사 소개와 강의·행사 일정, 기관 출강 소식이 여기에 올라옵니다. 먼저 강사·서비스를 둘러보세요.</p>
          <div class="empty-actions">
            <button class="btn" id="newsEmptyService">강사·서비스 보기</button>
            ${state.user?.is_admin ? `<button class="btn amber" id="newsEmptyWrite">첫 소식 등록하기</button>` : ""}
          </div>
        </div>`;
      document.getElementById("newsEmptyService").addEventListener("click", () => {
        state.mode = "service"; state.category = ""; renderHome();
      });
      document.getElementById("newsEmptyWrite")?.addEventListener("click", () => showNewsForm());
      return;
    }
    area.innerHTML = `<div class="news-list">${data.news.map(newsCard).join("")}</div>`;
    bindNewsButtons(area);
  } catch (err) {
    area.innerHTML = `<div class="empty"><div class="empty-icon" aria-hidden="true">⚠️</div>
      <h2>소식을 불러오지 못했습니다</h2><p>${esc(err.message)}</p>
      <button class="btn" id="newsRetry">다시 불러오기</button></div>`;
    document.getElementById("newsRetry").addEventListener("click", renderNews);
  }
}

async function renderHome() {
  setTab("home");
  const categories = state.mode === "product" ? state.config.product_categories : state.config.service_categories;
  app.innerHTML = `
    <section class="hero">
      <p class="eyebrow">동네마켓 · town.tgaitech.com</p>
      <h1>새것도, 중고도, 배우는 것도<br>우리 동네에서</h1>
      <p>새 상품과 중고거래부터 동네 강사·서비스, 강사 소식까지 한곳에서 찾습니다.</p>
      <form class="hero-search" id="heroSearch">
        <input id="searchInput" type="search" enterkeyhint="search"
          placeholder="${state.mode === "product" ? "새 상품·중고를 검색하세요 (예: 자전거)" : "강사·분야를 검색하세요 (예: AI)"}"
          value="${esc(state.q)}" aria-label="검색어">
        <button type="submit">검색</button>
      </form>
    </section>
    <div class="entry-grid">
      <button class="entry product ${state.mode === "product" ? "active" : ""}" data-mode="product">
        <span class="entry-icon" aria-hidden="true">🧺</span>
        <span><strong>새 상품·중고거래</strong><span>새것부터 이웃의 중고까지</span></span>
      </button>
      <button class="entry service ${state.mode === "service" ? "active" : ""}" data-mode="service">
        <span class="entry-icon" aria-hidden="true">🎓</span>
        <span><strong>강사·서비스</strong><span>배우고 상담 문의하기</span></span>
      </button>
    </div>
    <div class="mode-tabs" role="tablist" aria-label="거래 종류">
      <button data-mode="product" class="${state.mode === "product" ? "active" : ""}">새 상품·중고</button>
      <button data-mode="service" class="${state.mode === "service" ? "active" : ""}">강사·서비스</button>
    </div>
    ${state.mode === "product" ? `<div class="condition-tabs" role="tablist" aria-label="새 상품·중고 구분">
      <button data-condition="" class="${!state.condition ? "active" : ""}">전체</button>
      <button data-condition="new" class="${state.condition === "new" ? "active" : ""}">새 상품</button>
      <button data-condition="used" class="${state.condition === "used" ? "active" : ""}">중고</button>
    </div>` : ""}
    <div class="filters">
      <button id="hoodFilter" class="btn secondary" type="button">${state.onlyMineHood ? "전체 동네 보기" : "⌖ 내 동네만 보기"}</button>
      <button id="goNewsBtn" class="btn secondary" type="button">📣 강사 소식</button>
    </div>
    <div class="cat-grid" aria-label="${state.mode === "product" ? "카테고리" : "분야"}">
      <button class="cat-cell ${!state.category ? "active" : ""}" data-category="">
        <span class="cat-icon" aria-hidden="true">🏠</span><span>전체</span></button>
      ${categories.map((c) => `<button class="cat-cell ${state.category === c ? "active" : ""}" data-category="${esc(c)}">
        <span class="cat-icon" aria-hidden="true">${categoryIcon(c)}</span><span>${esc(c)}</span></button>`).join("")}
    </div>
    <section class="keyword-box" id="keywordBox"></section>
    <div id="recentArea"></div>
    <div class="chips" aria-label="빠른 선택">
      <button class="chip ${!state.category ? "active" : ""}" data-category="">전체</button>
      ${categories.map((c) => `<button class="chip ${state.category === c ? "active" : ""}" data-category="${esc(c)}">${esc(c)}</button>`).join("")}
    </div>
    <div id="listingArea"><div class="skeleton"></div><p class="loading-note">불러오는 중입니다…</p></div>
    <div class="section-head"><h2>📣 강사 소식</h2><button id="newsMoreBtn" type="button">전체 보기 ›</button></div>
    <div id="homeNewsArea"><p class="loading-note">소식을 불러오는 중입니다…</p></div>
    <section class="trust">
      <h2>안심하고 이용하세요</h2>
      <div class="trust-grid">
        <div class="trust-item"><span class="t-icon" aria-hidden="true">🛡️</span>
          <span><strong>신고·차단</strong><p>문제 있는 글과 사용자는 상세 화면에서 신고·차단할 수 있고, 관리자가 확인합니다.</p></span></div>
        <div class="trust-item"><span class="t-icon" aria-hidden="true">💳</span>
          <span><strong>안전결제 준비 중</strong><p>${esc(state.config.payment?.notice || "안전결제 준비 중입니다.")}</p></span></div>
        <div class="trust-item"><span class="t-icon" aria-hidden="true">🤝</span>
          <span><strong>직접 만나 거래</strong><p>처음 만나는 거래는 사람이 많은 장소에서 만나고, 돈을 먼저 보내 달라는 요청은 조심하세요.</p></span></div>
        <div class="trust-item"><span class="t-icon" aria-hidden="true">🎓</span>
          <span><strong>자격 과정 상담</strong><p>자격 과정은 상담과 제휴 교육기관 연계로 안내합니다.</p></span></div>
      </div>
    </section>
    <p class="footer-note">동네마켓 · town.tgaitech.com<br>대한민국4차산업협회·TGAI 운영</p>`;

  app.querySelectorAll("[data-mode]").forEach((b) => b.addEventListener("click", () => {
    state.mode = b.dataset.mode; state.category = ""; state.q = ""; renderHome();
  }));
  app.querySelectorAll("[data-category]").forEach((b) => b.addEventListener("click", () => {
    state.category = b.dataset.category; renderHome();
  }));
  app.querySelectorAll("[data-condition]").forEach((b) => b.addEventListener("click", () => {
    state.condition = b.dataset.condition; renderHome();
  }));
  const search = document.getElementById("searchInput");
  let timer;
  search.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => { state.q = search.value.trim(); loadListings(); }, 350);
  });
  document.getElementById("heroSearch").addEventListener("submit", (e) => {
    e.preventDefault();
    state.q = search.value.trim();
    loadListings();
    document.getElementById("listingArea")?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  document.getElementById("goNewsBtn").addEventListener("click", renderNews);
  document.getElementById("newsMoreBtn").addEventListener("click", renderNews);
  loadHomeNews();
  loadKeywordBox();
  loadRecent();
  document.getElementById("hoodFilter").addEventListener("click", () => {
    if (!state.onlyMineHood && !state.user?.neighborhood) {
      toast(state.user ? "먼저 내 동네를 설정해 주세요." : "로그인 후 내 동네를 설정할 수 있습니다.");
      if (!state.user) showAuth("login");
      return;
    }
    state.onlyMineHood = !state.onlyMineHood;
    renderHome();
  });
  await loadListings();
}

async function loadKeywordBox() {
  const box = document.getElementById("keywordBox");
  if (!box) return;
  if (!state.user) {
    box.innerHTML = `<div class="keyword-inner"><span class="keyword-icon" aria-hidden="true">🔔</span>
      <span><strong>관심 키워드 알림</strong><small>로그인하면 원하는 상품·강사가 올라올 때 모아 볼 수 있습니다.</small></span>
      <button class="btn secondary" id="kwLogin">로그인</button></div>`;
    document.getElementById("kwLogin").addEventListener("click", () => showAuth("login"));
    return;
  }
  try {
    const data = await api("/api/keywords");
    box.innerHTML = `<div class="keyword-inner"><span class="keyword-icon" aria-hidden="true">🔔</span>
      <span class="keyword-main"><strong>관심 키워드 알림</strong>
      <span class="keyword-chips">${data.keywords.length
        ? data.keywords.map((k) => `<button class="kw-chip" data-kw-search="${esc(k.keyword)}">${esc(k.keyword)}${k.match_count ? ` <b>${k.match_count}</b>` : ""}<span data-kw-delete="${esc(k.keyword)}" aria-label="${esc(k.keyword)} 삭제">×</span></button>`).join("")
        : "<small>키워드를 등록하면 맞는 글이 몇 건인지 보여 드립니다.</small>"}</span></span>
      <form id="kwForm" class="kw-form"><input id="kwInput" maxlength="30" placeholder="예: 자전거, AI 강의" aria-label="관심 키워드">
      <button class="btn secondary" type="submit">등록</button></form></div>`;
    document.getElementById("kwForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        await api("/api/keywords", { method: "POST", body: JSON.stringify({ keyword: document.getElementById("kwInput").value }) });
        toast("관심 키워드를 등록했습니다."); loadKeywordBox();
      } catch (err) { toast(err.message); }
    });
    box.querySelectorAll("[data-kw-search]").forEach((b) => b.addEventListener("click", async (e) => {
      const del = e.target.closest("[data-kw-delete]");
      if (del) {
        e.stopPropagation();
        await api("/api/keywords", { method: "DELETE", body: JSON.stringify({ keyword: del.dataset.kwDelete }) });
        toast("키워드를 삭제했습니다."); loadKeywordBox(); return;
      }
      state.q = b.dataset.kwSearch;
      const input = document.getElementById("searchInput");
      if (input) input.value = state.q;
      loadListings();
      document.getElementById("listingArea")?.scrollIntoView({ behavior: "smooth" });
    }));
  } catch (_) { box.innerHTML = ""; }
}

async function loadRecent() {
  const area = document.getElementById("recentArea");
  if (!area || !state.user) return;
  try {
    const data = await api("/api/my");
    if (!data.recent?.length) { area.innerHTML = ""; return; }
    area.innerHTML = `<div class="section-head"><h2>최근 본 글</h2></div>
      <div class="recent-row">${data.recent.map((item) => `
        <button class="recent-card" data-open-listing="${item.id}">
          <span class="recent-thumb">${item.photo ? `<img src="${esc(item.photo)}" alt="" loading="lazy">` : `<span aria-hidden="true">${item.kind === "service" ? "🎓" : "🧺"}</span>`}</span>
          <span class="recent-title">${esc(item.title)}</span>
          <span class="recent-price">${item.kind === "service" && item.price <= 0 ? "상담 문의" : won(item.price)}</span>
        </button>`).join("")}</div>`;
    bindListingButtons(area);
  } catch (_) { area.innerHTML = ""; }
}

async function loadHomeNews() {
  const area = document.getElementById("homeNewsArea");
  if (!area) return;
  try {
    const data = await api("/api/news");
    if (!data.news.length) {
      area.innerHTML = `<div class="empty">
        <div class="empty-icon" aria-hidden="true">📣</div>
        <h2>아직 올라온 강사 소식이 없습니다</h2>
        <p>새 강사 소개와 강의·행사 일정이 여기에 올라옵니다.</p>
        <button class="btn secondary" id="homeNewsGo">강사 소식 보러 가기</button></div>`;
      document.getElementById("homeNewsGo").addEventListener("click", renderNews);
      return;
    }
    area.innerHTML = `<div class="news-list">${data.news.slice(0, 3).map(newsCard).join("")}</div>`;
    bindNewsButtons(area);
  } catch (err) {
    area.innerHTML = `<p class="loading-note">소식을 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요.</p>`;
  }
}

async function loadListings() {
  const area = document.getElementById("listingArea");
  if (!area) return;
  const params = new URLSearchParams({ kind: state.mode });
  if (state.q) params.set("q", state.q);
  if (state.mode === "product" && state.condition) params.set("condition", state.condition);
  if (state.category) params.set("category", state.category);
  if (state.onlyMineHood && state.user?.neighborhood) params.set("neighborhood", state.user.neighborhood);
  try {
    const data = await api(`/api/listings?${params}`);
    if (!data.listings.length) {
      const searching = state.q || state.category || state.condition || state.onlyMineHood;
      area.innerHTML = `
        <div class="empty">
          <div class="empty-icon" aria-hidden="true">${state.mode === "product" ? "🧺" : "🎓"}</div>
          <h2>${searching ? "조건에 맞는 글이 없습니다" : state.mode === "product" ? "아직 올라온 상품이 없습니다" : "아직 등록된 강사·서비스가 없습니다"}</h2>
          <p>${searching
            ? "검색어나 카테고리를 바꿔 보거나, 전체 동네로 넓혀 보세요."
            : state.mode === "product"
              ? "첫 상품을 올려 보세요. 사진, 가격, 동네를 적으면 이웃이 채팅으로 연락할 수 있습니다."
              : "강사·서비스를 등록해 보세요. 분야와 상담 방법을 적으면 문의가 채팅으로 들어옵니다."}</p>
          <div class="empty-actions">
            <button class="btn" data-go-write>${state.mode === "product" ? "첫 상품 올리기" : "강사·서비스 등록하기"}</button>
            ${searching ? `<button class="btn secondary" data-clear-filter>조건 지우고 전체 보기</button>` : ""}
            <button class="btn secondary" data-go-news>강사 소식 보기</button>
          </div>
        </div>`;
      area.querySelector("[data-go-write]").addEventListener("click", () => renderWrite());
      area.querySelector("[data-go-news]").addEventListener("click", renderNews);
      area.querySelector("[data-clear-filter]")?.addEventListener("click", () => {
        state.q = ""; state.category = ""; state.condition = ""; state.onlyMineHood = false; renderHome();
      });
      return;
    }
    area.innerHTML = `<div class="card-list">${data.listings.map(listingCard).join("")}</div>`;
    bindListingButtons(area);
  } catch (err) {
    area.innerHTML = `<div class="empty"><div class="empty-icon" aria-hidden="true">⚠️</div>
      <h2>불러오지 못했습니다</h2><p>${esc(err.message)}</p>
      <button class="btn" data-retry>다시 불러오기</button></div>`;
    area.querySelector("[data-retry]").addEventListener("click", loadListings);
  }
}

function bindListingButtons(root) {
  root.querySelectorAll("[data-open-listing]").forEach((b) =>
    b.addEventListener("click", () => showListing(Number(b.dataset.openListing))));
}

async function showListing(id) {
  try {
    const { listing: item } = await api(`/api/listings/${id}`);
    const mine = state.user && state.user.id === item.user_id;
    openModal(`
      ${item.photo ? `<img class="detail-photo" src="${esc(item.photo)}" alt="">` : `<div class="detail-placeholder"><span>${item.kind === "service" ? "🎓<br>강사·서비스" : `🧺<br>${conditionLabel(item)}`}</span></div>`}
      <p style="margin:16px 0 6px">${conditionBadge(item)}<span class="badge">${esc(item.category)}</span>
      ${item.status === "done" ? '<span class="badge done">거래완료</span>' : item.status === "reserved" ? '<span class="badge">예약중</span>' : ""}</p>
      <h2>${esc(item.title)}</h2>
      <button class="seller-row seller-link" id="sellerProfileBtn" aria-label="${esc(item.seller_nickname)} 프로필 보기">
        <span class="avatar" aria-hidden="true">${initialOf(item.seller_nickname)}</span>
        <span class="seller-main"><strong>${esc(item.seller_nickname)}</strong>
        <span class="meta">${esc(item.neighborhood || "동네 미설정")} · ${item.bumped_at > item.created_at ? `끌올 ${agoText(item.bumped_at)}` : agoText(item.created_at)} · 관심 ${item.favorite_count} · 채팅 ${item.chat_count || 0} · 조회 ${item.view_count || 0}</span></span>
        <span class="seller-temp"><small>매너온도</small>${mannerBar(item.seller?.manner_temp ?? 36.5)}</span>
      </button>
      <p class="price${item.price > 0 ? "" : " consult"}" style="font-size:24px;margin:0 0 10px">${item.kind === "service" && item.price <= 0 ? "상담 문의" : won(item.price)}</p>
      <div class="detail-body">${esc(item.description || "설명이 없습니다.")}</div>
      <div class="notice">${esc(state.config.payment?.notice || "안전결제 준비 중입니다.")}<br>
      처음 만나는 거래는 사람이 많은 장소에서 만나고, 돈을 먼저 보내 달라는 요청은 조심하세요.</div>
      <div class="action-row">
        <button class="btn secondary" id="favBtn">${item.favorite ? "♥ 찜 취소" : "♡ 찜하기"}</button>
        ${mine
          ? `<button class="btn" id="editBtn">수정하기</button><button class="btn amber" id="bumpBtn">⬆ 끌올하기</button><button class="btn danger" id="deleteBtn">삭제</button>`
          : `<button class="btn" id="chatBtn">${item.kind === "service" ? "상담 문의하기" : "채팅하기"}</button>
             ${item.kind === "product" && item.price > 0 ? `<button class="btn amber" id="offerBtn">가격 제안</button>` : ""}`}
      </div>
      ${mine ? `<p class="meta" style="margin-top:12px">끌올하면 목록 맨 위로 올라갑니다. 1시간에 한 번 할 수 있습니다.</p>`
        : `<div class="small-actions">
        <button id="reviewBtn">⭐ 거래 후기 남기기</button>
        <button id="reportBtn">🚨 신고하기</button>
        <button id="blockBtn">⛔ 이 사용자 차단</button>
      </div>`}
    `);
    document.getElementById("favBtn").addEventListener("click", async () => {
      if (!state.user) return showAuth("login");
      try {
        const data = await api(`/api/listings/${id}/favorite`, { method: "POST", body: "{}" });
        toast(data.favorite ? "찜했습니다." : "찜을 취소했습니다.");
        showListing(id);
      } catch (err) { toast(err.message); }
    });
    document.getElementById("sellerProfileBtn").addEventListener("click", () => showSellerProfile(item.user_id));
    if (mine) {
      document.getElementById("bumpBtn").addEventListener("click", async () => {
        try {
          await api(`/api/listings/${id}/bump`, { method: "POST", body: "{}" });
          toast("목록 맨 위로 끌어올렸습니다."); closeModal(); renderHome();
        } catch (err) { toast(err.message); }
      });
      document.getElementById("editBtn").addEventListener("click", () => { closeModal(); renderWrite(item); });
      document.getElementById("deleteBtn").addEventListener("click", async () => {
        if (!confirm("이 글을 삭제할까요?")) return;
        try {
          await api(`/api/listings/${id}`, { method: "DELETE" });
          closeModal(); toast("삭제했습니다."); renderHome();
        } catch (err) { toast(err.message); }
      });
    } else {
      document.getElementById("chatBtn").addEventListener("click", async () => {
        if (!state.user) return showAuth("login");
        const first = item.kind === "service"
          ? "안녕하세요. 상담 문의드립니다. 가능한 시간과 방법을 알려 주세요."
          : "안녕하세요. 아직 거래 가능할까요?";
        try {
          const data = await api(`/api/listings/${id}/chat`, { method: "POST", body: JSON.stringify({ message: first }) });
          closeModal();
          renderChatRoom(data.chat_id);
        } catch (err) { toast(err.message); }
      });
      document.getElementById("offerBtn")?.addEventListener("click", () => showOffer(item));
      document.getElementById("reviewBtn").addEventListener("click", () => showReviewForm(item));
      document.getElementById("reportBtn").addEventListener("click", () => showReport("listing", id));
      document.getElementById("blockBtn").addEventListener("click", async () => {
        if (!state.user) return showAuth("login");
        if (!confirm("이 사용자를 차단할까요? 차단한 사용자의 글은 보이지 않습니다.")) return;
        try {
          await api("/api/blocks", { method: "POST", body: JSON.stringify({ user_id: item.user_id }) });
          closeModal(); toast("차단했습니다."); renderHome();
        } catch (err) { toast(err.message); }
      });
    }
  } catch (err) { toast(err.message); }
}

function showOffer(item) {
  if (!state.user) return showAuth("login");
  openModal(`
    <h2>가격 제안하기</h2>
    <p class="meta">현재 가격 ${won(item.price)} · 제안은 채팅으로 전달됩니다. 안전결제는 준비 중이니, 약속은 채팅으로 정하고 직접 거래해 주세요.</p>
    <form id="offerForm">
      <label for="offerPrice">제안 가격(원)</label>
      <input id="offerPrice" type="number" min="100" step="100" required placeholder="예: ${Math.max(100, Math.round(item.price * 0.9 / 100) * 100).toLocaleString("ko-KR")}">
      <label for="offerMsg">함께 보낼 말 (선택)</label>
      <input id="offerMsg" maxlength="500" placeholder="예: 오늘 바로 거래할 수 있습니다">
      <button class="btn block" type="submit">채팅으로 제안 보내기</button>
    </form>`);
  document.getElementById("offerForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const data = await api(`/api/listings/${item.id}/offer`, { method: "POST", body: JSON.stringify({
        price: Number(document.getElementById("offerPrice").value),
        message: document.getElementById("offerMsg").value,
      }) });
      closeModal(); toast("가격 제안을 보냈습니다."); renderChatRoom(data.chat_id);
    } catch (err) { toast(err.message); }
  });
}

function showReviewForm(item) {
  if (!state.user) return showAuth("login");
  openModal(`
    <h2>거래 후기 남기기</h2>
    <p class="meta">이 글과 채팅한 분만 후기를 남길 수 있습니다. 후기는 판매자 매너온도에 반영됩니다.</p>
    <form id="reviewForm">
      <label for="reviewRating">별점</label>
      <select id="reviewRating">
        <option value="5">★★★★★ 아주 좋았어요</option>
        <option value="4">★★★★☆ 좋았어요</option>
        <option value="3">★★★☆☆ 보통이었어요</option>
        <option value="2">★★☆☆☆ 아쉬웠어요</option>
        <option value="1">★☆☆☆☆ 별로였어요</option>
      </select>
      <label for="reviewBody">후기 (선택)</label>
      <textarea id="reviewBody" maxlength="500" placeholder="약속을 잘 지키셨는지, 상태가 설명과 같았는지 적어 주세요"></textarea>
      <button class="btn block" type="submit">후기 등록</button>
    </form>`);
  document.getElementById("reviewForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api(`/api/listings/${item.id}/review`, { method: "POST", body: JSON.stringify({
        rating: Number(document.getElementById("reviewRating").value),
        body: document.getElementById("reviewBody").value,
      }) });
      closeModal(); toast("후기를 남겼습니다. 감사합니다.");
    } catch (err) { toast(err.message); }
  });
}

async function showSellerProfile(userId) {
  try {
    const data = await api(`/api/users/${userId}`);
    const seller = data.seller;
    openModal(`
      <div class="seller-head">
        <span class="avatar big-avatar" aria-hidden="true">${initialOf(seller.nickname)}</span>
        <span><h2 style="margin:0">${esc(seller.nickname)}</h2>
        <p class="meta">${esc(seller.neighborhood || "동네 미설정")}
          ${seller.neighborhood_verified ? '<span class="badge">✓ 동네 인증</span>' : '<span class="badge condition-used">동네 인증 준비 중</span>'}
          · ${dateText(seller.joined_at)} 가입</p></span>
      </div>
      <div class="manner-box">
        <div class="manner-row"><span>매너온도</span>${mannerBar(seller.manner_temp)}</div>
        <p class="meta">거래완료 ${seller.done_count}건 · 후기 ${seller.review_count}건${seller.review_count ? ` · 평균 ${stars(seller.review_avg)} ${seller.review_avg}` : ""} · 판매·등록 ${seller.listing_count}건<br>
        매너온도는 실제 거래완료와 후기만 반영합니다.</p>
      </div>
      <h3 class="modal-section">거래 후기 ${data.reviews.length}건</h3>
      ${data.reviews.length ? data.reviews.map((r) => `
        <div class="review-item"><strong>${stars(r.rating)}</strong> <span class="meta">${esc(r.reviewer_nickname)} · ${agoText(r.created_at)} · ${esc(r.listing_title)}</span>
        ${r.body ? `<p>${esc(r.body)}</p>` : ""}</div>`).join("")
        : "<p class='meta'>아직 받은 후기가 없습니다.</p>"}
      <h3 class="modal-section">판매·등록한 글 ${data.listings.length}건</h3>
      ${data.listings.length ? `<div class="card-list">${data.listings.map(listingCard).join("")}</div>`
        : "<p class='meta'>공개된 글이 없습니다.</p>"}
    `);
    bindListingButtons(modalBody);
  } catch (err) { toast(err.message); }
}

function showReport(targetType, targetId) {
  if (!state.user) return showAuth("login");
  openModal(`
    <h2>신고하기</h2>
    <p class="meta">사기 의심, 금지 물품, 욕설 등 문제가 있으면 알려 주세요. 관리자가 확인합니다.</p>
    <form id="reportForm">
      <label for="reportReason">신고 사유</label>
      <textarea id="reportReason" maxlength="500" required placeholder="무슨 문제가 있었는지 적어 주세요"></textarea>
      <button class="btn block" type="submit">신고 접수</button>
    </form>`);
  document.getElementById("reportForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/reports", { method: "POST", body: JSON.stringify({
        target_type: targetType, target_id: targetId,
        reason: document.getElementById("reportReason").value,
      }) });
      closeModal(); toast("신고가 접수됐습니다.");
    } catch (err) { toast(err.message); }
  });
}

function showAuth(mode = "login") {
  openModal(`
    <h2>${mode === "login" ? "동네마켓 로그인" : "동네마켓 회원가입"}</h2>
    <p class="meta">이메일과 비밀번호로 시작합니다. 비밀번호는 안전하게 암호화해 저장합니다.</p>
    <form id="authForm">
      ${mode === "register" ? `<label for="nickname">닉네임</label><input id="nickname" maxlength="30" required placeholder="이웃에게 보일 이름">
      <label for="hood">내 동네</label><input id="hood" maxlength="30" placeholder="예: 한솔동">` : ""}
      <label for="email">이메일</label>
      <input id="email" type="email" required autocomplete="email" placeholder="you@example.com">
      <label for="password">비밀번호</label>
      <input id="password" type="password" required minlength="8" autocomplete="${mode === "login" ? "current-password" : "new-password"}" placeholder="8자 이상">
      <button class="btn block" type="submit">${mode === "login" ? "로그인" : "가입하고 시작하기"}</button>
    </form>
    <button class="btn secondary block" id="authSwitch">${mode === "login" ? "처음이신가요? 회원가입" : "이미 가입하셨나요? 로그인"}</button>
  `);
  document.getElementById("authSwitch").addEventListener("click", () => showAuth(mode === "login" ? "register" : "login"));
  document.getElementById("authForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const payload = {
      email: document.getElementById("email").value,
      password: document.getElementById("password").value,
    };
    if (mode === "register") {
      payload.nickname = document.getElementById("nickname").value;
      payload.neighborhood = document.getElementById("hood").value;
    }
    try {
      const data = await api(`/api/auth/${mode}`, { method: "POST", body: JSON.stringify(payload) });
      state.user = data.user;
      updateHoodButton();
      closeModal();
      toast(mode === "login" ? "로그인했습니다." : "가입을 환영합니다.");
      renderHome();
    } catch (err) { toast(err.message); }
  });
}

function readPhoto(file) {
  return new Promise((resolve, reject) => {
    if (!file) return resolve("");
    if (file.size > 3 * 1024 * 1024) return reject(new Error("사진은 3MB 이하로 올려 주세요."));
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("사진을 읽지 못했습니다."));
    reader.readAsDataURL(file);
  });
}

function renderWrite(editItem = null) {
  if (!state.user) return showAuth("login");
  setTab("write");
  const kind = editItem?.kind || state.mode;
  const categories = kind === "product" ? state.config.product_categories : state.config.service_categories;
  app.innerHTML = `
    <div class="page-head"><h1>${editItem ? "글 수정하기" : "글쓰기"}</h1>
      <p>동네마켓 이웃에게 상품과 강사·서비스를 알려 보세요.</p></div>
    <section class="panel">
      <h2>${editItem ? "글 수정하기" : kind === "product" ? "상품 올리기" : "강사·서비스 등록하기"}</h2>
      <p>${kind === "product"
        ? "새 상품인지 중고인지 고르고, 사진과 가격, 동네를 적으면 이웃이 채팅으로 연락합니다."
        : "분야, 상담 방법, 가능한 시간을 적어 주세요. 자격 과정은 상담·제휴 연계로 표현해 주세요."}</p>
      ${editItem ? "" : `<div class="mode-tabs">
        <button data-write-kind="product" class="${kind === "product" ? "active" : ""}">새 상품·중고</button>
        <button data-write-kind="service" class="${kind === "service" ? "active" : ""}">강사·서비스</button>
      </div>`}
      <form id="writeForm">
        <label>사진 (선택, 3MB 이하)</label>
        <label class="photo-drop" for="photo">
          <strong>📷 사진 올리기</strong>
          <span>사진이 있으면 이웃이 훨씬 빨리 알아봅니다 (JPG·PNG·WEBP)</span>
          <input id="photo" type="file" accept="image/jpeg,image/png,image/webp">
        </label>
        <img id="photoPreview" class="photo-preview ${editItem?.photo ? "" : "hidden"}" src="${esc(editItem?.photo || "")}" alt="올린 사진 미리보기">
        ${kind === "product" ? `<label>새 상품·중고 구분</label>
        <div class="condition-tabs write-condition" role="radiogroup" aria-label="새 상품·중고 구분">
          <label class="condition-option"><input type="radio" name="condition" value="new" ${editItem?.condition === "new" ? "checked" : ""}> 새 상품</label>
          <label class="condition-option"><input type="radio" name="condition" value="used" ${editItem?.condition !== "new" ? "checked" : ""}> 중고</label>
        </div>` : ""}
        <label for="title">제목</label>
        <input id="title" maxlength="100" required value="${esc(editItem?.title || "")}" placeholder="${kind === "product" ? "예: 미개봉 새 상품 / 상태 좋은 자전거 팝니다" : "예: AI 실무 1:1 상담·강의"}">
        <label for="category">${kind === "product" ? "카테고리" : "분야"}</label>
        <select id="category">${categories.map((c) => `<option ${editItem?.category === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>
        <label for="price">${kind === "product" ? "가격(원)" : "상담·수강료 안내 금액(원, 선택)"}</label>
        <input id="price" type="number" min="0" step="100" value="${editItem?.price || ""}" placeholder="비워 두면 가격 상담으로 표시">
        <label for="hood">동네</label>
        <input id="hood" maxlength="30" value="${esc(editItem?.neighborhood || state.user.neighborhood || "")}" placeholder="예: 한솔동">
        ${editItem ? `<label for="status">상태</label>
        <select id="status">
          <option value="open" ${editItem.status === "open" ? "selected" : ""}>판매·상담 가능</option>
          <option value="reserved" ${editItem.status === "reserved" ? "selected" : ""}>예약중</option>
          <option value="done" ${editItem.status === "done" ? "selected" : ""}>거래완료</option>
        </select>` : ""}
        <label for="description">설명</label>
        <textarea id="description" maxlength="4000" placeholder="${kind === "product" ? "새 상품은 미개봉 여부와 구매 시기, 중고는 상태와 사용 기간, 거래 장소를 적어 주세요" : "경력, 상담 방법, 가능한 시간을 적어 주세요"}">${esc(editItem?.description || "")}</textarea>
        <div class="form-tip">${kind === "product"
          ? "새 상품은 미개봉 여부, 중고는 상태와 사용 기간을 솔직하게 적으면 채팅이 빨라집니다. 금지 물품과 사기성 글은 신고·숨김 처리될 수 있습니다."
          : "경력, 상담 방법, 가능한 시간을 적어 주세요. 자격 과정은 상담·제휴 연계로만 표현해 주세요."}</div>
        <button class="btn block" type="submit">${editItem ? "수정 저장" : "등록하기"}</button>
      </form>
    </section>`;
  app.querySelectorAll("[data-write-kind]").forEach((b) => b.addEventListener("click", () => {
    state.mode = b.dataset.writeKind;
    renderWrite();
  }));
  document.getElementById("photo").addEventListener("change", async (e) => {
    try {
      const dataUrl = await readPhoto(e.target.files[0]);
      const preview = document.getElementById("photoPreview");
      if (dataUrl) { preview.src = dataUrl; preview.classList.remove("hidden"); }
    } catch (err) { toast(err.message); }
  });
  document.getElementById("writeForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const photo = await readPhoto(document.getElementById("photo").files[0]);
      const payload = {
        kind,
        condition: kind === "product"
          ? (document.querySelector('input[name="condition"]:checked')?.value || "used")
          : "used",
        title: document.getElementById("title").value,
        category: document.getElementById("category").value,
        price: Number(document.getElementById("price").value || 0),
        neighborhood: document.getElementById("hood").value,
        description: document.getElementById("description").value,
      };
      if (photo) payload.photo = photo;
      if (editItem) {
        payload.status = document.getElementById("status").value;
        await api(`/api/listings/${editItem.id}`, { method: "PUT", body: JSON.stringify(payload) });
        toast("수정했습니다.");
      } else {
        await api("/api/listings", { method: "POST", body: JSON.stringify(payload) });
        toast("등록했습니다.");
      }
      state.mode = kind;
      renderHome();
    } catch (err) { toast(err.message); }
  });
}

async function renderChats() {
  if (!state.user) return showAuth("login");
  setTab("chats");
  app.innerHTML = `<div class="page-head"><h1>채팅·상담 문의</h1><p>상품 문의와 강사 상담이 여기에 모입니다.</p></div><div id="chatArea"><div class="skeleton"></div><p class="loading-note">불러오는 중입니다…</p></div>`;
  try {
    const data = await api("/api/chats");
    const area = document.getElementById("chatArea");
    if (!data.chats.length) {
      area.innerHTML = `<div class="empty"><div class="empty-icon" aria-hidden="true">💬</div><h2>아직 채팅이 없습니다</h2><p>마음에 드는 상품이나 강사를 찾으면 채팅·상담 문의를 시작해 보세요.</p><div class="empty-actions"><button class="btn" id="goHome">둘러보기</button></div></div>`;
      document.getElementById("goHome").addEventListener("click", renderHome);
      return;
    }
    area.innerHTML = `<div class="chat-list">${data.chats.map((chat) => `
      <button class="chat-item" data-chat="${chat.id}">
        <span class="thumb">${chat.photo ? `<img src="${esc(chat.photo)}" alt="">` : `<span class="thumb-empty"><span class="big" aria-hidden="true">💬</span></span>`}</span>
        <span class="listing-main">
          <span><strong>${esc(chat.other_nickname)}</strong>
          <span class="badge${chat.kind === "inquiry" ? " amber" : ""}">${chat.kind === "inquiry" ? "상담 문의" : "상품 채팅"}</span></span>
          <div class="meta">${esc(chat.listing_title)}</div>
          <div class="last">${esc(chat.last_message || "메시지가 없습니다.")}</div>
          <div class="meta">${agoText(chat.last_at)}</div>
        </span>
      </button>`).join("")}</div>`;
    area.querySelectorAll("[data-chat]").forEach((b) =>
      b.addEventListener("click", () => renderChatRoom(Number(b.dataset.chat))));
  } catch (err) { toast(err.message); }
}

async function renderChatRoom(chatId) {
  if (!state.user) return showAuth("login");
  setTab("chatRoom");
  state.chatId = chatId;
  state.lastMessageId = 0;
  app.innerHTML = `
    <section class="panel"><div class="chat-head">
      <span class="avatar" aria-hidden="true">💬</span>
      <span><h2 id="chatTitle">채팅</h2>
      <p>개인정보와 계좌번호는 꼭 필요할 때만 알려 주세요. 안전결제는 준비 중입니다.</p></span>
    </div></section>
    <div id="messages" class="messages"></div>
    <form id="sendForm" class="send-row">
      <input id="messageInput" maxlength="2000" placeholder="메시지를 입력하세요" autocomplete="off">
      <button class="btn" type="submit">보내기</button>
    </form>`;
  const load = async () => {
    try {
      const data = await api(`/api/chats/${chatId}/messages?after=${state.lastMessageId}`);
      document.getElementById("chatTitle").textContent = data.listing_title;
      const box = document.getElementById("messages");
      for (const msg of data.messages) {
        state.lastMessageId = Math.max(state.lastMessageId, msg.id);
        const div = document.createElement("div");
        div.className = "msg" + (msg.sender_id === state.user.id ? " mine" : "");
        div.innerHTML = `${esc(msg.body)}<small>${esc(msg.nickname)} · ${timeText(msg.created_at)}</small>`;
        box.appendChild(div);
      }
      if (data.messages.length) window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" });
    } catch (err) {
      if (state.pollTimer) clearInterval(state.pollTimer);
      toast(err.message);
    }
  };
  await load();
  state.pollTimer = setInterval(load, 3000);
  document.getElementById("sendForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = document.getElementById("messageInput");
    if (!input.value.trim()) return;
    try {
      await api(`/api/chats/${chatId}/messages`, { method: "POST", body: JSON.stringify({ body: input.value }) });
      input.value = "";
      await load();
    } catch (err) { toast(err.message); }
  });
}

async function renderMy() {
  setTab("my");
  if (!state.user) {
    app.innerHTML = `
      <div class="empty"><div class="empty-icon" aria-hidden="true">🏠</div><h2>동네마켓에 오신 것을 환영합니다</h2>
      <p>로그인하면 내 상품, 찜, 채팅, 상담 문의를 한곳에서 관리할 수 있습니다.</p>
      <div class="empty-actions"><button class="btn" id="loginBtn">로그인·회원가입</button>
      <button class="btn secondary" id="myNewsBtn">강사 소식 보기</button></div></div>`;
    document.getElementById("loginBtn").addEventListener("click", () => showAuth("login"));
    document.getElementById("myNewsBtn").addEventListener("click", renderNews);
    return;
  }
  app.innerHTML = `<div class="skeleton"></div><p class="loading-note">불러오는 중입니다…</p>`;
  try {
    const data = await api("/api/my");
    app.innerHTML = `
      <section class="profile-card">
        <div class="profile-top">
          <span class="avatar" aria-hidden="true">${initialOf(data.user.nickname)}</span>
          <span><h2>${esc(data.user.nickname)}님</h2>
          <p>${esc(data.user.email)}<br>⌖ ${esc(data.user.neighborhood || "내 동네를 설정해 보세요")}</p></span>
        </div>
        <div class="stat-row">
          <div class="stat"><strong>${data.my_listings.length}</strong><span>내 글</span></div>
          <div class="stat"><strong>${data.favorites.length}</strong><span>찜</span></div>
          <div class="stat"><strong>${data.blocks.length}</strong><span>차단</span></div>
        </div>
        <div class="profile-manner"><span>내 매너온도</span>${mannerBar(data.seller?.manner_temp ?? 36.5)}
          <small>거래완료 ${data.seller?.done_count || 0}건 · 후기 ${data.seller?.review_count || 0}건 반영</small></div>
        <div class="action-row">
          <button class="btn secondary" id="profileBtn">닉네임·동네 수정</button>
          <button class="btn secondary" id="logoutBtn">로그아웃</button>
        </div>
        ${data.user.is_admin ? `<button class="btn amber block" id="adminBtn">관리자 화면 열기</button>` : ""}
      </section>
      <section class="panel"><h2>내 글 ${data.my_listings.length}건</h2>
        ${data.my_listings.length ? `<div class="card-list">${data.my_listings.map(listingCard).join("")}</div>` : `<p>아직 올린 글이 없습니다.</p><button class="btn" id="myFirstWrite">첫 글 올리기</button>`}
      </section>
      <section class="panel"><h2>찜한 글 ${data.favorites.length}건</h2>
        ${data.favorites.length ? `<div class="card-list">${data.favorites.map(listingCard).join("")}</div>` : "<p>마음에 드는 글을 찜하면 여기에 모입니다.</p>"}
      </section>
      <section class="panel"><h2>🔔 관심 키워드</h2>
        ${data.keywords?.length ? `<span class="keyword-chips">${data.keywords.map((k) => `<span class="kw-chip static">${esc(k)}</span>`).join("")}</span>
          <p>홈에서 키워드를 누르면 맞는 글을 모아 볼 수 있습니다.</p>` : "<p>홈에서 관심 키워드를 등록하면 맞는 글이 몇 건인지 알려 드립니다.</p>"}
      </section>
      <section class="panel"><h2>최근 본 글 ${data.recent?.length || 0}건</h2>
        ${data.recent?.length ? `<div class="card-list">${data.recent.map(listingCard).join("")}</div>` : "<p>둘러본 글이 여기에 모입니다.</p>"}
      </section>
      <section class="panel"><h2>차단한 사용자</h2>
        ${data.blocks.length ? data.blocks.map((b) => `<p>${esc(b.nickname)} <button class="chip" data-unblock="${b.id}">차단 해제</button></p>`).join("") : "<p>차단한 사용자가 없습니다.</p>"}
      </section>
      <section class="panel"><h2>대한민국4차산업협회·TGAI 연계</h2>
        <p>강사 위촉·등록, 기관 출강 문의, 자격 과정 상담은 협회 상담으로 연결할 수 있습니다. 자격 과정은 상담과 제휴 교육기관 연계로 안내합니다.</p>
      </section>`;
    bindListingButtons(app);
    document.getElementById("myFirstWrite")?.addEventListener("click", () => renderWrite());
    document.getElementById("profileBtn").addEventListener("click", () => {
      openModal(`<h2>내 정보 수정</h2><form id="profileForm">
        <label for="nick">닉네임</label><input id="nick" maxlength="30" value="${esc(data.user.nickname)}">
        <label for="hood">내 동네</label><input id="hood" maxlength="30" value="${esc(data.user.neighborhood || "")}">
        <button class="btn block" type="submit">저장하기</button></form>`);
      document.getElementById("profileForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const updated = await api("/api/me", { method: "PATCH", body: JSON.stringify({
          nickname: document.getElementById("nick").value,
          neighborhood: document.getElementById("hood").value,
        }) });
        state.user = updated.user; updateHoodButton(); closeModal(); renderMy();
      });
    });
    document.getElementById("logoutBtn").addEventListener("click", async () => {
      await api("/api/auth/logout", { method: "POST", body: "{}" });
      state.user = null; updateHoodButton(); toast("로그아웃했습니다."); renderHome();
    });
    document.getElementById("adminBtn")?.addEventListener("click", renderAdmin);
    app.querySelectorAll("[data-unblock]").forEach((b) => b.addEventListener("click", async () => {
      await api("/api/blocks", { method: "POST", body: JSON.stringify({ user_id: Number(b.dataset.unblock) }) });
      toast("차단을 해제했습니다."); renderMy();
    }));
  } catch (err) { toast(err.message); }
}

async function renderAdmin() {
  setTab("my");
  app.innerHTML = `<div class="skeleton"></div><p class="loading-note">관리자 정보를 불러오는 중입니다…</p>`;
  try {
    const [data, newsData] = await Promise.all([api("/api/admin/reports"), api("/api/news")]);
    app.innerHTML = `
      <div class="page-head"><h1>관리자</h1><p>강사 소식 등록, 신고 확인, 글 숨김·복원, 회원 정지를 관리합니다.</p></div>
      <section class="panel"><h2>강사 소식 관리</h2>
        <p>새 강사 소개, 강의·행사 일정, 기관 출강 소식, 자격 과정 상담 안내를 등록합니다.</p>
        <button class="btn amber block" id="adminNewsWrite" style="margin:0 0 14px">＋ 강사 소식 등록하기</button>
        ${newsData.news.length ? `<div class="news-list">${newsData.news.map(newsCard).join("")}</div>`
          : "<p>아직 등록된 소식이 없습니다. 첫 소식을 등록해 보세요.</p>"}
      </section>
      <section class="panel"><h2>신고 목록</h2><div class="table-wrap"><table>
        <thead><tr><th>대상</th><th>사유</th><th>신고자</th><th>상태</th><th>처리</th></tr></thead>
        <tbody>${data.reports.map((r) => `<tr>
          <td>${r.target_type === "listing" ? "글" : "회원"}: ${esc(r.target_label)}</td>
          <td>${esc(r.reason)}</td><td>${esc(r.reporter_nickname)}</td><td>${esc(r.status)}</td>
          <td>${r.status === "open" ? `<button class="chip" data-resolve="${r.id}">처리 완료</button>` : ""}</td>
        </tr>`).join("") || '<tr><td colspan="5">신고가 없습니다.</td></tr>'}</tbody></table></div></section>
      <section class="panel"><h2>최근 글</h2><div class="table-wrap"><table>
        <thead><tr><th>제목</th><th>작성자</th><th>상태</th><th>처리</th></tr></thead>
        <tbody>${data.listings.map((l) => `<tr>
          <td>${esc(l.title)}</td><td>${esc(l.seller_nickname)}</td><td>${l.hidden ? "숨김" : "공개"}</td>
          <td><button class="chip" data-hide="${l.id}" data-hidden="${l.hidden ? 0 : 1}">${l.hidden ? "복원" : "숨기기"}</button></td>
        </tr>`).join("")}</tbody></table></div></section>
      <section class="panel"><h2>회원</h2><div class="table-wrap"><table>
        <thead><tr><th>닉네임</th><th>이메일</th><th>상태</th><th>처리</th></tr></thead>
        <tbody>${data.users.map((u) => `<tr>
          <td>${esc(u.nickname)}${u.is_admin ? " (관리자)" : ""}</td><td>${esc(u.email)}</td>
          <td>${u.suspended ? "정지" : "정상"}</td>
          <td>${u.is_admin ? "" : `<button class="chip" data-suspend="${u.id}" data-suspended="${u.suspended ? 0 : 1}">${u.suspended ? "정지 해제" : "정지"}</button>`}</td>
        </tr>`).join("")}</tbody></table></div></section>`;
    document.getElementById("adminNewsWrite").addEventListener("click", () => showNewsForm());
    bindNewsButtons(app);
    app.querySelectorAll("[data-resolve]").forEach((b) => b.addEventListener("click", async () => {
      await api(`/api/admin/reports/${b.dataset.resolve}/resolve`, { method: "POST", body: "{}" }); renderAdmin();
    }));
    app.querySelectorAll("[data-hide]").forEach((b) => b.addEventListener("click", async () => {
      await api(`/api/admin/listings/${b.dataset.hide}/hide`, { method: "POST", body: JSON.stringify({ hidden: b.dataset.hidden === "1" }) }); renderAdmin();
    }));
    app.querySelectorAll("[data-suspend]").forEach((b) => b.addEventListener("click", async () => {
      await api(`/api/admin/users/${b.dataset.suspend}/suspend`, { method: "POST", body: JSON.stringify({ suspended: b.dataset.suspended === "1" }) }); renderAdmin();
    }));
  } catch (err) { toast(err.message); }
}

document.querySelectorAll("[data-nav]").forEach((b) => b.addEventListener("click", () => {
  const view = b.dataset.nav;
  if (view === "home") renderHome();
  else if (view === "news") renderNews();
  else if (view === "write") renderWrite();
  else if (view === "chats") renderChats();
  else if (view === "my") renderMy();
}));

(async function init() {
  try {
    state.config = await api("/api/config");
    const me = await api("/api/me");
    state.user = me.user;
  } catch (_) {}
  updateHoodButton();
  renderHome();
})();
