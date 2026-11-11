/* 寶玄宮登記收款：純函式。瀏覽器與 node 測試共用。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.BaoxuanLogic = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const EVENTS = ["宮慶", "安斗", "點燈"];
  const GONG_ITEMS = [
    { item: "福宴", unit: "桌" },
    { item: "壽桃麵", unit: "對" },
    { item: "鮮花", unit: "對" },
    { item: "水果籃", unit: "對" }
  ];
  const LAMP_ITEMS = ["財神燈", "光明燈", "太歲燈"];
  const GONGQING_115_DATE = "2026-12-05";
  const AUDIT_FIELDS = [
    ["donor_name", "姓名"],
    ["item", "品項"],
    ["quantity", "數量"],
    ["unit_price", "單價"],
    ["amount", "金額"],
    ["paid", "收款"],
    ["collector_name", "收款人"],
    ["paid_at", "收款時間"],
    ["seq", "接龍序號"],
    ["note", "備註"],
    ["event_type", "活動"],
    ["roc_year", "年度"],
    ["event_date", "活動日期"],
    ["birthday", "生日"],
    ["address", "地址"],
    ["phone", "電話"],
    ["role", "角色"],
    ["active", "開通"],
    ["display_name", "顯示名稱"],
    ["username", "帳號"]
  ];

  function num(v) {
    if (v == null || v === "") return 0;
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }

  function moneyNum(v) {
    return Math.round(num(v) * 100) / 100;
  }

  function money(v) {
    const n = moneyNum(v);
    return n.toLocaleString("zh-Hant-TW", { maximumFractionDigits: 2 });
  }

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    }[c]));
  }

  function emptyToNull(v) {
    const s = String(v ?? "").trim();
    return s ? s : null;
  }

  function ganzhi(roc) {
    const y = Number(roc) + 1911;
    if (!Number.isFinite(y) || y < 4) return "";
    const stems = "甲乙丙丁戊己庚辛壬癸";
    const branches = "子丑寅卯辰巳午未申酉戌亥";
    return stems[(y - 4) % 10] + branches[(y - 4) % 12];
  }

  function yearLabel(roc) {
    const g = ganzhi(roc);
    return g ? `歲次${g}(${roc})年` : `民國${roc}年`;
  }

  function unitFor(eventType, item) {
    if (eventType === "宮慶") {
      const found = GONG_ITEMS.find((x) => x.item === item);
      return found ? found.unit : "";
    }
    if (eventType === "點燈") return "盞";
    return "";
  }

  function itemRank(eventType, item) {
    if (eventType === "點燈") {
      const i = LAMP_ITEMS.indexOf(item);
      return i === -1 ? 50 : i;
    }
    if (eventType === "宮慶") {
      const i = GONG_ITEMS.findIndex((x) => x.item === item);
      return i === -1 ? 50 : i;
    }
    return 0;
  }

  function sortEntries(entries) {
    return entries.slice().sort((a, b) => {
      if (a.event_type === "安斗" && b.event_type === "安斗") {
        const c = String(a.item || "").localeCompare(String(b.item || ""), "zh-Hant");
        if (c) return c;
      } else {
        const ra = itemRank(a.event_type, a.item);
        const rb = itemRank(b.event_type, b.item);
        if (ra !== rb) return ra - rb;
      }
      const sa = a.seq == null || a.seq === "" ? 999999 : Number(a.seq);
      const sb = b.seq == null || b.seq === "" ? 999999 : Number(b.seq);
      if (sa !== sb) return sa - sb;
      return String(a.created_at || "").localeCompare(String(b.created_at || ""));
    });
  }

  function filterEntries(entries, query) {
    const q = query || {};
    const name = String(q.name || "").trim();
    const item = q.item || "";
    const paid = q.paid || "";
    const collector = q.collector || "";
    return entries.filter((r) => {
      if (name) {
        const hay = `${r.donor_name || ""} ${r.phone || ""}`;
        if (!hay.includes(name)) return false;
      }
      if (item && r.item !== item) return false;
      if (paid === "yes" && r.paid !== true) return false;
      if (paid === "no" && r.paid === true) return false;
      if (collector === "__blank__" && String(r.collector_name || "").trim()) return false;
      if (collector && collector !== "__blank__" && String(r.collector_name || "") !== collector) return false;
      return true;
    });
  }

  function baseItemNames(eventType, entries) {
    const set = [];
    const push = (item) => {
      if (item && !set.includes(item)) set.push(item);
    };
    if (eventType === "宮慶") GONG_ITEMS.forEach((x) => push(x.item));
    if (eventType === "點燈") LAMP_ITEMS.forEach(push);
    (entries || []).forEach((r) => {
      if (r.event_type === eventType) push(r.item);
    });
    return set;
  }

  function statsOf(entries, eventType) {
    const list = (entries || []).filter((r) => !eventType || r.event_type === eventType);
    const names = baseItemNames(eventType, list);
    const items = names.map((item) => ({
      item,
      unit: unitFor(eventType, item),
      count: 0,
      quantity: 0,
      amount: 0,
      paid: 0,
      unpaid: 0
    }));
    const byItem = {};
    items.forEach((it) => { byItem[it.item] = it; });
    let receivable = 0;
    let received = 0;
    let outstanding = 0;
    const collectors = {};
    for (const r of list) {
      const amt = num(r.amount);
      receivable += amt;
      if (r.paid === true) received += amt;
      else outstanding += amt;
      if (!byItem[r.item]) {
        const extra = {
          item: r.item || "（未填品項）",
          unit: unitFor(eventType, r.item),
          count: 0,
          quantity: 0,
          amount: 0,
          paid: 0,
          unpaid: 0
        };
        items.push(extra);
        byItem[extra.item] = extra;
      }
      const it = byItem[r.item || "（未填品項）"];
      it.count += 1;
      it.quantity += num(r.quantity);
      it.amount += amt;
      if (r.paid === true) it.paid += amt;
      else it.unpaid += amt;
      if (r.paid === true) {
        const name = String(r.collector_name || "").trim() || "（未填收款人）";
        if (!collectors[name]) collectors[name] = { name, count: 0, collected: 0 };
        collectors[name].count += 1;
        collectors[name].collected += amt;
      }
    }
    return {
      count: list.length,
      receivable: moneyNum(receivable),
      received: moneyNum(received),
      outstanding: moneyNum(outstanding),
      items: items.map((it) => ({
        ...it,
        quantity: moneyNum(it.quantity),
        amount: moneyNum(it.amount),
        paid: moneyNum(it.paid),
        unpaid: moneyNum(it.unpaid)
      })),
      collectors: Object.values(collectors).sort((a, b) => a.name.localeCompare(b.name, "zh-Hant"))
    };
  }

  function nextSeq(entries, eventType, year, item) {
    const nums = (entries || [])
      .filter((e) => e.event_type === eventType && Number(e.roc_year) === Number(year) && e.item === item && e.seq != null && e.seq !== "")
      .map((e) => Number(e.seq))
      .filter((n) => Number.isFinite(n));
    return (nums.length ? Math.max(...nums) : 0) + 1;
  }

  function defaultEventDate(eventType, year, today) {
    if (eventType === "宮慶" && Number(year) === 115) return GONGQING_115_DATE;
    return today || "";
  }

  function priceMap(prices, eventType) {
    const map = {};
    for (const p of prices || []) {
      if (!eventType || p.event_type === eventType) map[p.item] = num(p.unit_price);
    }
    return map;
  }

  function resolveMoney(qty, unitPrice, typedAmount, amountTouched) {
    const quantity = num(qty);
    const hasPrice = unitPrice != null && unitPrice !== "";
    const typed = String(typedAmount ?? "").trim();
    if (hasPrice && !amountTouched) {
      return { amount: moneyNum(quantity * num(unitPrice)), unit_price: moneyNum(unitPrice) };
    }
    if (typed === "") {
      if (hasPrice) return { amount: moneyNum(quantity * num(unitPrice)), unit_price: moneyNum(unitPrice) };
      return { error: "請手填金額，或先填單價。" };
    }
    return {
      amount: moneyNum(typed),
      unit_price: hasPrice ? moneyNum(unitPrice) : null
    };
  }

  function buildEntryPayload(fields) {
    const seqRaw = fields.seq;
    let seq = null;
    if (seqRaw != null && String(seqRaw).trim() !== "") seq = Number(seqRaw);
    return {
      event_type: fields.event_type,
      roc_year: Number(fields.roc_year),
      event_date: emptyToNull(fields.event_date),
      item: String(fields.item || "").trim(),
      seq,
      donor_name: String(fields.donor_name || "").trim(),
      birthday: emptyToNull(fields.birthday),
      address: emptyToNull(fields.address),
      phone: emptyToNull(fields.phone),
      quantity: moneyNum(fields.quantity),
      unit_price: fields.unit_price == null || fields.unit_price === "" ? null : moneyNum(fields.unit_price),
      amount: moneyNum(fields.amount),
      paid: fields.paid === true,
      collector_id: fields.paid === true ? (fields.collector_id || null) : null,
      collector_name: fields.paid === true ? emptyToNull(fields.collector_name) : null,
      paid_at: fields.paid === true ? (fields.paid_at || null) : null,
      note: emptyToNull(fields.note)
    };
  }

  function validatePayload(p) {
    if (!p.donor_name) return "請填寫姓名。";
    if (!p.item) return "請填寫品項。";
    if (!EVENTS.includes(p.event_type)) return "活動類型不正確。";
    if (!Number.isInteger(p.roc_year) || p.roc_year < 100 || p.roc_year > 200) return "年度請填 100 到 200 的民國年。";
    if (!(p.quantity > 0)) return "請填寫大於 0 的數量。";
    if (p.amount < 0) return "金額不能為負數。";
    if (p.unit_price != null && p.unit_price < 0) return "單價不能為負數。";
    if (p.seq != null && (!Number.isInteger(p.seq) || p.seq < 1)) return "接龍序號請填正整數，或留空。";
    if (p.paid && !p.collector_id) return "已收款時，請選擇收款人。";
    return "";
  }

  function normalizeUsername(raw) {
    return String(raw || "").trim().toLowerCase();
  }

  function usernameError(name) {
    if (!name) return "請輸入帳號。";
    if (name.includes("@")) return "帳號不用加 @，請只填帳號名稱。";
    if (!/^[a-z0-9._-]{2,32}$/.test(name)) return "帳號限 2–32 字，僅能使用英數、點、底線、連字號。";
    return "";
  }

  function passwordError(password) {
    if (!password || String(password).length < 8) return "密碼至少 8 個字。";
    return "";
  }

  function errorText(err) {
    if (err == null) return "";
    if (typeof err === "string") return err;
    return String(err.message || err.msg || err.error_description || err.error || "");
  }

  function translateError(err) {
    const offline = typeof navigator !== "undefined" && navigator && navigator.onLine === false;
    const text = errorText(err);
    const code = String((err && (err.code || err.error_code)) || "");
    const lower = text.toLowerCase();
    if (offline || /failed to fetch|networkerror|load failed|network request failed|fetch failed/i.test(text)) {
      return "目前沒有網路，請檢查連線後再試。";
    }
    if (code === "invalid_credentials" || /invalid login credentials|invalid_credentials/i.test(text)) {
      return "帳號或密碼不正確，請再試一次。";
    }
    if (/email not confirmed/i.test(text)) return "這個帳號尚未完成確認，請洽管理員。";
    if (/too many requests|over_request_rate_limit|rate limit/i.test(text)) return "嘗試次數太多，請稍等一分鐘再試。";
    if (/jwt expired|invalid jwt|session expired|refresh token/i.test(lower)) return "登入已失效，請重新登入。";
    if (/already been registered|already registered|already exists|duplicate key|user already|23505/i.test(lower)) return "這個帳號或資料已經存在。";
    if (/password/i.test(lower) && /at least|weak|short/i.test(lower)) return "密碼至少 8 個字。";
    if (/[\u4e00-\u9fff]/.test(text)) return text;
    if (code === "42501" || /permission denied|row-level security|not authorized|forbidden/i.test(lower) || (err && err.status === 403)) {
      return "沒有權限進行這個動作。";
    }
    if (err && err.status === 401) return "登入已失效，請重新登入。";
    if (!text) return "發生問題，請稍後再試。";
    return "發生問題，請稍後再試。";
  }

  function formatWhen(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    try {
      return new Intl.DateTimeFormat("zh-TW", {
        timeZone: "Asia/Taipei",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23"
      }).format(d);
    } catch (e) {
      return d.toISOString().slice(0, 16).replace("T", " ");
    }
  }

  function displayFlag(key, value) {
    if (key === "paid") return value === true ? "已收" : "未收";
    if (key === "active") return value === true ? "開通" : "停用";
    if (key === "role") return value === "admin" ? "管理員" : value === "staff" ? "志工" : String(value ?? "");
    if (key === "amount" || key === "unit_price" || key === "quantity") return value == null || value === "" ? "" : money(value);
    if (key === "paid_at") return formatWhen(value);
    if (value == null || value === "") return "（空）";
    return String(value);
  }

  function auditChanges(row) {
    const action = row.action;
    const oldData = row.old_data || {};
    const newData = row.new_data || {};
    const changes = [];
    for (const [key, label] of AUDIT_FIELDS) {
      const before = oldData[key];
      const after = newData[key];
      if (action === "insert") {
        if (after == null || after === "" || after === false) continue;
        changes.push(`${label}：${displayFlag(key, after)}`);
      } else if (action === "delete") {
        if (before == null || before === "") continue;
        changes.push(`${label}：${displayFlag(key, before)}`);
      } else if (String(before ?? "") !== String(after ?? "")) {
        changes.push(`${label}：${displayFlag(key, before)} → ${displayFlag(key, after)}`);
      }
    }
    return changes;
  }

  function auditSummary(row) {
    const actionMap = { insert: "新增", update: "修改", delete: "刪除" };
    const tableMap = { entries: "登記", prices: "單價", profiles: "帳號" };
    const data = row.action === "delete" ? (row.old_data || {}) : (row.new_data || {});
    const name = data.donor_name || data.display_name || data.username || data.item || "";
    return {
      action: actionMap[row.action] || row.action || "",
      table: tableMap[row.table_name] || row.table_name || "",
      name,
      changes: auditChanges(row)
    };
  }

  function creatorName(row, profileMap) {
    if (!row || !row.created_by) return "（未記錄）";
    const p = profileMap && profileMap[row.created_by];
    return (p && p.display_name) || "（未記錄）";
  }

  function roleLabel(role) {
    return role === "admin" ? "管理員" : "志工";
  }

  function applyEntryWrite(input, oldRow, actor, nameOf) {
    const now = new Date().toISOString();
    const row = Object.assign({}, oldRow || {}, input);
    if (!oldRow) {
      row.id = row.id || (globalThis.crypto && crypto.randomUUID ? crypto.randomUUID() : `tmp-${Date.now()}`);
      row.created_by = actor ? actor.id : null;
      row.created_at = now;
    } else {
      row.id = oldRow.id;
      row.created_by = oldRow.created_by;
      row.created_at = oldRow.created_at;
    }
    row.updated_by = actor ? actor.id : null;
    row.updated_at = now;
    const becamePaid = row.paid === true && (!oldRow || oldRow.paid !== true);
    if (becamePaid) {
      if (!row.collector_id && actor) row.collector_id = actor.id;
      if (!String(row.collector_name || "").trim()) {
        const lookup = typeof nameOf === "function" ? nameOf(row.collector_id) : "";
        row.collector_name = lookup || (actor && row.collector_id === actor.id ? actor.display_name : "") || null;
      }
      if (!row.paid_at) row.paid_at = now;
    }
    return row;
  }

  function sheetRows(entries, profileMap) {
    const header = ["年度", "歲次", "活動", "活動日期", "接龍序號", "品項", "姓名", "數量", "單位", "單價", "應收金額", "收款狀態", "收款人", "收款時間", "登記人", "生日", "地址", "電話", "備註"];
    const body = sortEntries(entries).map((r) => [
      r.roc_year,
      ganzhi(r.roc_year),
      r.event_type,
      r.event_date || "",
      r.seq == null ? "" : r.seq,
      r.item || "",
      r.donor_name || "",
      num(r.quantity),
      unitFor(r.event_type, r.item),
      r.unit_price == null || r.unit_price === "" ? "" : num(r.unit_price),
      num(r.amount),
      r.paid ? "已收" : "未收",
      r.collector_name || "",
      formatWhen(r.paid_at),
      creatorName(r, profileMap),
      r.birthday || "",
      r.address || "",
      r.phone || "",
      r.note || ""
    ]);
    return [header, ...body];
  }

  function statsSheet(stats) {
    const rows = [["品項", "筆數", "數量", "單位", "應收", "已收", "未收"]];
    for (const it of stats.items) {
      rows.push([it.item, it.count, it.quantity, it.unit, it.amount, it.paid, it.unpaid]);
    }
    rows.push([]);
    rows.push(["合計筆數", stats.count]);
    rows.push(["應收", stats.receivable]);
    rows.push(["已收", stats.received]);
    rows.push(["未收", stats.outstanding]);
    rows.push([]);
    rows.push(["收款人", "已收筆數", "已收金額"]);
    for (const c of stats.collectors) rows.push([c.name, c.count, c.collected]);
    return rows;
  }

  function blankCells(n) {
    return Array.from({ length: n }, () => "<td>&nbsp;</td>").join("");
  }

  function buildLampPrint(opts) {
    const yearText = opts.yearLabel || "";
    const types = opts.types || [];
    const all = opts.entries || [];
    return types.map((t) => {
      const rows = sortEntries(all.filter((r) => r.item === t));
      let body = rows.map((r) => {
        let note = r.note || "";
        if (num(r.quantity) > 1) note = `${note}${note ? " " : ""}（數量 ${money(r.quantity)}）`;
        return `<tr><td class="nm">${esc(r.donor_name)}</td><td>${esc(r.birthday)}</td><td>${esc(r.address)}</td><td>${esc(r.phone)}</td><td>${esc(note)}</td></tr>`;
      }).join("");
      const extra = Math.max(3, 8 - (rows.length % 8));
      for (let i = 0; i < extra; i++) body += `<tr>${blankCells(5)}</tr>`;
      return `<section class="sheet"><h1 class="print-title">寶玄宮</h1><h2 class="print-sub">${esc(yearText)} ${esc(t)}</h2>
        <table class="print"><colgroup><col style="width:18%"><col style="width:16%"><col style="width:32%"><col style="width:16%"><col style="width:18%"></colgroup>
        <thead><tr><th>姓名</th><th>生日</th><th>地址</th><th>電話</th><th>備註</th></tr></thead><tbody>${body}</tbody></table>
        <p class="print-foot">共 ${rows.length} 名（此為點燈名冊，不列出收款狀態）　列印時間 ${esc(opts.printedAt || "")}</p></section>`;
    }).join("");
  }

  function buildSummaryPrint(opts) {
    const stats = opts.stats;
    const rows = opts.rows || [];
    const eventType = opts.eventType || "宮慶";
    const itemRows = stats.items.map((it) => `<tr><td>${esc(it.item)}</td><td>${esc(money(it.quantity))}${esc(it.unit)}</td><td>${it.count}</td><td>${esc(money(it.amount))}</td><td>${esc(money(it.paid))}</td><td>${esc(money(it.unpaid))}</td></tr>`).join("");
    const colRows = stats.collectors.length
      ? stats.collectors.map((c) => `<tr><td>${esc(c.name)}</td><td>${c.count}</td><td>${esc(money(c.collected))}</td></tr>`).join("")
      : `<tr><td colspan="3">目前還沒有已收紀錄</td></tr>`;
    const detail = rows.map((r, i) => `<tr><td>${esc(r.seq == null || r.seq === "" ? i + 1 : r.seq)}</td><td>${esc(r.item)}</td><td class="nm">${esc(r.donor_name)}</td><td>${esc(money(r.quantity))}${esc(unitFor(r.event_type, r.item))}</td><td>${esc(money(r.amount))}</td><td>${r.paid ? "已收" : "未收"}</td><td>${esc(r.collector_name)}</td><td>${esc(creatorName(r, opts.profileMap))}</td><td>${esc(r.note)}</td></tr>`).join("");
    return `<section class="sheet"><h1 class="print-title">寶玄宮</h1><h2 class="print-sub">${esc(opts.yearLabel || "")} ${esc(eventType)}彙總</h2>
      <p>${esc(opts.note || "本表為本年度全部登記。")}</p>
      <table class="print"><thead><tr><th>品項</th><th>數量</th><th>筆數</th><th>應收</th><th>已收</th><th>未收</th></tr></thead><tbody>${itemRows}</tbody></table>
      <p class="print-foot">應收 ${esc(money(stats.receivable))} 元，已收 ${esc(money(stats.received))} 元，未收 ${esc(money(stats.outstanding))} 元。共 ${stats.count} 筆。</p>
      <h2 class="print-sub" style="margin-top:8mm">收款人已收小計</h2>
      <table class="print"><thead><tr><th>收款人</th><th>已收筆數</th><th>已收金額</th></tr></thead><tbody>${colRows}</tbody></table>
      </section>
      <section class="sheet"><h1 class="print-title">寶玄宮</h1><h2 class="print-sub">${esc(opts.yearLabel || "")} ${esc(eventType)}登記明細</h2>
      <table class="print"><thead><tr><th>序號</th><th>品項</th><th>姓名</th><th>數量</th><th>金額</th><th>狀態</th><th>收款人</th><th>登記人</th><th>備註</th></tr></thead><tbody>${detail || `<tr><td colspan="9">目前沒有登記</td></tr>`}</tbody></table>
      </section>`;
  }

  function buildListPrint(opts) {
    const eventType = opts.eventType;
    const rows = opts.rows || [];
    const stats = opts.stats;
    const isLamp = eventType === "點燈";
    const head = `<h1 class="print-title">寶玄宮</h1><h2 class="print-sub">${esc(opts.yearLabel || "")} ${esc(eventType)}登記收款清單</h2>`;
    const summary = `<p>應收 ${esc(money(stats.receivable))} 元，已收 ${esc(money(stats.received))} 元，未收 ${esc(money(stats.outstanding))} 元。共 ${stats.count} 筆。${esc(opts.note || "")}</p>`;
    const cols = isLamp
      ? `<tr><th>序</th><th>燈別</th><th>姓名</th><th>生日</th><th>電話</th><th>金額</th><th>狀態</th><th>收款人</th><th>登記人</th></tr>`
      : `<tr><th>序號</th><th>品項</th><th>姓名</th><th>數量</th><th>金額</th><th>狀態</th><th>收款人</th><th>登記人</th><th>備註</th></tr>`;
    const body = rows.map((r, i) => isLamp
      ? `<tr><td>${i + 1}</td><td>${esc(r.item)}</td><td class="nm">${esc(r.donor_name)}</td><td>${esc(r.birthday)}</td><td>${esc(r.phone)}</td><td>${esc(money(r.amount))}</td><td>${r.paid ? "已收" : "未收"}</td><td>${esc(r.collector_name)}</td><td>${esc(creatorName(r, opts.profileMap))}</td></tr>`
      : `<tr><td>${esc(r.seq == null || r.seq === "" ? i + 1 : r.seq)}</td><td>${esc(r.item)}</td><td class="nm">${esc(r.donor_name)}</td><td>${esc(money(r.quantity))}${esc(unitFor(r.event_type, r.item))}</td><td>${esc(money(r.amount))}</td><td>${r.paid ? "已收" : "未收"}</td><td>${esc(r.collector_name)}</td><td>${esc(creatorName(r, opts.profileMap))}</td><td>${esc(r.note)}</td></tr>`
    ).join("");
    return `<section class="sheet">${head}${summary}<table class="print"><thead>${cols}</thead><tbody>${body || `<tr><td colspan="9">目前沒有符合的登記</td></tr>`}</tbody></table></section>`;
  }

  return {
    EVENTS,
    GONG_ITEMS,
    LAMP_ITEMS,
    GONGQING_115_DATE,
    num,
    moneyNum,
    money,
    esc,
    ganzhi,
    yearLabel,
    unitFor,
    sortEntries,
    filterEntries,
    baseItemNames,
    statsOf,
    nextSeq,
    defaultEventDate,
    priceMap,
    resolveMoney,
    buildEntryPayload,
    validatePayload,
    normalizeUsername,
    usernameError,
    passwordError,
    translateError,
    formatWhen,
    auditSummary,
    creatorName,
    roleLabel,
    applyEntryWrite,
    sheetRows,
    statsSheet,
    buildLampPrint,
    buildSummaryPrint,
    buildListPrint
  };
});
