const $ = (selector, root = document) => root.querySelector(selector);
const panel = $("#screen");
const icon = (id) => `<svg aria-hidden="true"><use href="#${id}"/></svg>`;
const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[c],
  );
const stamp = (date) =>
  new Date(date).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
const labels = { pending: "Pending", replied: "Replied", resolved: "Resolved", all: "All" };
const alertBox = '<p class="error" role="alert"></p>';
const displayCode = (code) =>
  code
    .toUpperCase()
    .match(/.{1,4}/g)
    .join("-");
let loadId = 0;
let draft = {};
let recent = [];
try {
  recent = JSON.parse(sessionStorage.getItem("receipts") || "[]");
} catch {}
function remember(list) {
  recent = list.slice(0, 10);
  try {
    sessionStorage.setItem("receipts", JSON.stringify(recent));
  } catch {}
}
function saveCode(code, topic) {
  remember([{ code, topic }, ...recent.filter((r) => r.code !== code)]);
}
async function request(action, fields = {}) {
  let res, data;
  try {
    res = await fetch("/api", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...fields, action }),
      signal: AbortSignal.timeout(18000),
    });
    data = await res.json();
  } catch {
    throw new Error("Couldn’t confirm the request. Check your connection and retry.");
  }
  if (!res.ok) throw Object.assign(new Error(data.error || "Please try again."), { status: res.status });
  return data;
}
function bindForm(form, submit) {
  form.onsubmit = async (event) => {
    event.preventDefault();
    const btn = $("button:not([type=button])", form);
    if (btn.disabled) return;
    const error = $(".error", form);
    error.textContent = "";
    const initial = btn.innerHTML;
    const fields = Object.fromEntries(new FormData(form));
    if ("message" in fields && !fields.message.trim()) {
      error.textContent = "Please write a message.";
      form.elements.message.focus();
      return;
    }
    btn.disabled = true;
    btn.textContent = "Please wait…";
    try {
      await submit(fields);
    } catch (e) {
      error.textContent = e.message;
    } finally {
      btn.disabled = false;
      btn.innerHTML = initial;
    }
  };
}
function show(html) {
  panel.innerHTML = html;
  if ($("#title")) document.title = $("#title").textContent + " · Aquilonia";
}
function compose() {
  show($("#compose").innerHTML);
  const form = $("#new");
  for (const [k, v] of Object.entries(draft)) if (form.elements[k]) form.elements[k].value = v;
  const update = () => {
    draft = { ...Object.fromEntries(new FormData(form)), code: draft.code };
    $(".counter").textContent = form.elements.message.value.length + " / 1500";
  };
  form.oninput = () => {
    draft.code = null;
    update();
  };
  update();
  bindForm(form, async (fields) => {
    const code = (draft.code ||= crypto.randomUUID().replaceAll("-", ""));
    const inputs = Array.from(form.querySelectorAll("input,textarea,select"));
    inputs.forEach((el) => (el.disabled = true));
    const response = await request("submit", { ...fields, code }).finally(() =>
      inputs.forEach((el) => (el.disabled = false)),
    );
    if (!response.id) throw new Error("Could not confirm delivery. Please retry.");
    saveCode(code, fields.topic);
    if (draft.code === code) draft = {};
    if (!form.isConnected) return;
    show(`<h1 id="title">${icon("mail")}Message sent</h1>
      <p class="sub">Save this private inbox code. You’ll need it to read replies or send a follow-up.</p>
      <div class="stack">
        <code class="code">${displayCode(code)}</code>
        <button id="copy" class="secondary">${icon("copy")}Copy inbox code</button>
        <p class="muted small">Anyone with the code can read this conversation. Keep it private.</p>
        <a href="#inbox" class="primary">Open my inbox</a>
        <button id="again">Write another message</button>
      </div>`);
    panel.focus();
    $("#again").onclick = compose;
    $("#copy").onclick = async (event) => {
      const btn = event.currentTarget;
      try {
        await navigator.clipboard.writeText(displayCode(code));
        btn.textContent = "Code copied";
      } catch {
        btn.textContent = "Select and copy the code above";
      }
    };
  });
}
function inbox() {
  show(`<h1 id="title">${icon("mail")}My inbox</h1>
    <p class="sub">Enter the private code you received after sending your message.</p>
    <form id="lookup">
      <label>Inbox code<input name="code" autocomplete="off" spellcheck="false" placeholder="Paste your code" required maxlength="64"></label>
      ${alertBox}<button class="primary">View conversation</button>
    </form>
    ${
      recent.length
        ? `<div class="saved"><h3>Saved in this tab<button id="forget" class="small link">Clear all</button></h3>
      ${recent
        .map(
          (r, i) => `<button class="row" data-entry="${i}"><span class="split">${esc(r.topic)}
      <span class="muted">···· ${esc(r.code.slice(-4).toUpperCase())} →</span></span></button>`,
        )
        .join("")}</div>`
        : ""
    }`);
  const form = $("#lookup");
  bindForm(form, async ({ code }) => {
    code = code.replace(/[ -]/g, "").toLowerCase();
    const data = await request("read", { code });
    if (!form.isConnected) return;
    saveCode(code, data.ticket.topic);
    thread(panel, data, code);
    panel.focus();
  });
  if ($("#forget"))
    $("#forget").onclick = () => {
      remember([]);
      inbox();
    };
  for (const btn of document.querySelectorAll("[data-entry]"))
    btn.onclick = () => {
      form.elements.code.value = displayCode(recent[btn.dataset.entry].code);
      form.requestSubmit();
    };
}
function thread(root, { ticket: t, replies }, code) {
  const admin = !code;
  const tag = admin ? "h2" : "h1";
  const post = (author, name, body, date) => `<article class="post ${author}">
    <div class="split"><strong>${esc(name)}</strong><time class="small">${stamp(date)}</time></div><p>${esc(body)}</p></article>`;
  root.innerHTML = `<div class="stack thread">
    <div class="split">
      <button class="return ${admin ? "mobile-only" : ""}">${icon("back")}${admin ? "Queue" : "My inbox"}</button>
      <span class="status">${labels[t.status]}</span><button class="refresh">${icon("refresh")}Refresh</button>
    </div>
    <div class="split"><${tag} ${admin ? "" : 'id="title"'}>${esc(t.topic)}</${tag}>
    ${admin ? `<button class="change link">${t.status === "resolved" ? "Reopen" : "Mark resolved"}</button>` : ""}</div>
    ${
      admin
        ? `<div class="meta">UID ${esc(t.uid)} · ${esc(t.sender_type)} · Ref ${esc(t.id.slice(0, 8))}<br>Contact · ${esc(t.contact_method || "None provided")}</div>`
        : `<details class="small"><summary>View private code</summary><code class="code">${displayCode(code)}</code></details>`
    }
    <div class="log" tabindex="0" aria-label="Conversation" role="region">
      ${post("player", t.player_name, t.message, t.created_at)}
      ${replies.map((r) => post(r.author, r.author_name, r.body, r.created_at)).join("")}
    </div>
    <p class="error action-error" role="alert"></p>
    ${
      t.status === "resolved"
        ? '<p class="muted">This request has been resolved.</p>'
        : `<form><textarea name="message" rows="3" aria-label="Your reply" required maxlength="1500" placeholder="Write a reply…"></textarea>
      ${alertBox}<button class="primary">${icon("send")}Send reply</button></form>`
    }
  </div>`;
  const current = $(".thread", root);
  const log = $(".log", current);
  log.scrollTop = log.scrollHeight;
  const refresh = async (operation, fields = {}) => {
    if (operation) {
      await request(operation, { ...fields, ...(admin ? { id: t.id } : { code }) });
      if (!current.isConnected) return;
      if (operation === "reply" || operation === "followup") $("form", current).reset();
      if (admin) loadQueue();
    }
    let latest;
    try {
      latest = await request(admin ? "detail" : "read", admin ? { id: t.id } : { code });
    } catch (e) {
      if (operation) throw new Error("Saved. Refresh to load the latest conversation.");
      throw e;
    }
    if (!current.isConnected) return;
    const text = $("textarea", current)?.value;
    thread(root, latest, code);
    if (text && $("textarea", root)) $("textarea", root).value = text;
  };
  $(".return", root).onclick = admin ? closeDetail : inbox;
  for (const btn of current.querySelectorAll(".change,.refresh"))
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        await refresh(
          btn.classList.contains("change") ? (t.status === "resolved" ? "reopen" : "resolve") : null,
        );
      } catch (e) {
        $(".action-error", current).textContent = e.message;
      } finally {
        btn.disabled = false;
      }
    };
  if ($("form", current))
    bindForm($("form", current), (fields) => refresh(admin ? "reply" : "followup", fields));
}
let filter = "all",
  search = "",
  offset = 0,
  selected = "",
  detailId = 0;
function login() {
  panel.classList.remove("wide");
  show(`<h1 id="title">${icon("lock")}Staff sign-in</h1><form>
    <label>Password<input type="password" name="password" autocomplete="current-password" required></label>
    ${alertBox}<button class="primary">Sign in</button></form>`);
  const form = $("form", panel);
  bindForm(form, async (fields) => {
    await request("login", fields);
    if (form.isConnected) desk();
  });
}
function closeDetail() {
  selected = "";
  detailId++;
  $(".desk").classList.remove("has-ticket");
  $("#detail").innerHTML = '<h2>Conversation</h2><p class="sub">Choose a request to read and reply.</p>';
  for (const row of document.querySelectorAll(".row")) row.removeAttribute("aria-current");
}
async function openDetail(id) {
  const version = ++detailId;
  selected = id;
  const detail = $("#detail");
  $(".desk").classList.add("has-ticket");
  for (const row of document.querySelectorAll(".row"))
    row.setAttribute("aria-current", String(row.dataset.id === id));
  detail.innerHTML = '<p role="status">Loading conversation…</p>';
  try {
    const data = await request("detail", { id });
    if (detail.isConnected && version === detailId) thread(detail, data);
  } catch (e) {
    if (version !== detailId || !detail.isConnected) return;
    detail.innerHTML = '<button>Back to queue</button><p role="alert">' + esc(e.message) + "</p>";
    $("button", detail).onclick = closeDetail;
  }
}
async function loadQueue() {
  const version = ++loadId;
  const target = $("#list");
  if (!target) return;
  $("#deskError").textContent = "";
  try {
    const data = await request("queue", { search, filter, offset });
    if (version !== loadId || !target.isConnected) return;
    const counts = { pending: 0, replied: 0, resolved: 0, ...data.counts };
    counts.all = counts.pending + counts.replied + counts.resolved;
    if (offset && offset >= counts[filter]) {
      offset = 0;
      return loadQueue();
    }
    $("#today").textContent = data.today + " new today (UTC)";
    const telegram = $("#telegram");
    telegram.hidden = false;
    $("#telegramTest").hidden = !data.telegramConfigured;
    $("#telegramState").textContent = data.telegramConfigured
      ? "Telegram alerts configured"
      : "Telegram alerts off. Add TELEGRAM_BOT_TOKEN and TELEGRAM_ADMIN_ID in Cloudflare.";
    $(".filters").innerHTML = ["all", "pending", "replied", "resolved"]
      .map(
        (f) =>
          `<button type="button" data-filter="${f}" ${f === filter ? 'aria-current="true"' : ""}>${labels[f]} ${counts[f]}</button>`,
      )
      .join("");
    for (const btn of document.querySelectorAll("[data-filter]"))
      btn.onclick = () => {
        filter = btn.dataset.filter;
        offset = 0;
        closeDetail();
        loadQueue();
      };
    target.innerHTML = data.rows.length
      ? data.rows
          .map(
            (
              r,
            ) => `<button class="row" data-id="${esc(r.id)}" ${r.id === selected ? 'aria-current="true"' : ""}>
      <span>${esc(r.player_name)} · ${esc(r.topic)}</span><span class="muted">${esc(r.message)}</span>
      <span class="small"><span class="status">${labels[r.status]}</span> · ${stamp(r.updated_at)}</span></button>`,
          )
          .join("")
      : '<p class="empty muted">No requests in this view.</p>';
    for (const btn of target.querySelectorAll(".row")) btn.onclick = () => openDetail(btn.dataset.id);
    $("#next").hidden = offset + 20 >= counts[filter];
    $("#prev").hidden = !offset;
  } catch (e) {
    if (!target.isConnected || version !== loadId) return;
    if (e.status === 401) return login();
    $("#deskError").textContent = e.message;
  }
}
function desk() {
  search = "";
  offset = 0;
  filter = "all";
  panel.classList.add("wide");
  show(`<div class="split"><h1 id="title">Support queue</h1><span class="muted" id="today"></span>
    <button id="logout">Sign out</button></div><p role="alert" class="error" id="deskError"></p>
    <div id="telegram" class="split small" hidden>
      <span id="telegramState" class="muted"></span>
      <button class="link" id="telegramTest" hidden>Send Telegram test</button>
      <span role="status" id="telegramResult"></span>
    </div>
    <div class="desk"><section id="queue">
      <form><div class="line"><input type="search" placeholder="Name, UID, reference or message" maxlength="100" aria-label="Search requests">
      <button aria-label="Refresh queue">${icon("refresh")}</button></div>
      <div class="filters"></div></form>
      <div id="list" aria-live="polite">Loading requests…</div>
      <div class="split"><button id="prev" hidden>Previous</button><button id="next" hidden>Next</button></div>
    </section><section id="detail"></section></div>`);
  closeDetail();
  $("#telegramTest").onclick = async (event) => {
    const button = event.currentTarget;
    const result = $("#telegramResult");
    button.disabled = true;
    result.textContent = "Sending test…";
    try {
      await request("telegram_test");
      result.textContent = "Telegram accepted the test message.";
    } catch (error) {
      result.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  };
  $("#logout").onclick = async () => {
    try {
      await request("logout");
      if ($("#queue")) login();
    } catch (e) {
      if ($("#deskError")) $("#deskError").textContent = e.message;
    }
  };
  let timer;
  const query = () => {
    search = $("#queue input").value.trim();
    offset = 0;
    closeDetail();
    loadQueue();
  };
  $("#queue input").oninput = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if ($("#queue")) query();
    }, 250);
  };
  $("#queue form").onsubmit = (e) => {
    e.preventDefault();
    clearTimeout(timer);
    query();
  };
  $("#prev").onclick = () => {
    offset -= 20;
    closeDetail();
    loadQueue();
  };
  $("#next").onclick = () => {
    offset += 20;
    closeDetail();
    loadQueue();
  };
  loadQueue();
}
function route() {
  const mode = ["#inbox", "#admin"].includes(location.hash) ? location.hash : "#write";
  document.body.classList.toggle("staff", mode === "#admin");
  panel.classList.remove("wide");
  for (const a of document.querySelectorAll("nav a")) {
    if (a.hash === mode) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  if (mode === "#admin") desk();
  else if (mode === "#inbox") inbox();
  else compose();
  window.scrollTo(0, 0);
}
$(".help").onclick = () => $("dialog").showModal();
$(".close").onclick = $("#staff").onclick = () => $("dialog").close();
window.addEventListener("hashchange", route);
route();
