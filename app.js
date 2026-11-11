/* 寶玄宮登記收款畫面。正式資料走 Supabase；?demo=1 只用假資料。 */
(function () {
  const L = window.BaoxuanLogic;
  const $ = (id) => document.getElementById(id);
  const GONG_QTY = { "福宴": "qty-feast", "壽桃麵": "qty-noodle", "鮮花": "qty-flower", "水果籃": "qty-fruit" };
  const PRICE_INPUTS = {
    "宮慶": [["price-feast", "福宴"], ["price-noodle", "壽桃麵"], ["price-flower", "鮮花"], ["price-fruit", "水果籃"]],
    "點燈": [["price-fortune", "財神燈"], ["price-light", "光明燈"], ["price-taisui", "太歲燈"]]
  };

  const state = {
    demo: false,
    profile: null,
    profiles: [],
    entries: [],
    prices: [],
    year: 115,
    event: "宮慶",
    editing: null,
    amountTouched: false,
    filters: { name: "", item: "", paid: "", collector: "" },
    busy: false,
    payIds: [],
    audit: [],
    view: "main"
  };

  let backend = null;

  function todayISO() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  function toast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { el.hidden = true; }, 2400);
  }

  function showLoginError(msg) {
    const el = $("loginError");
    el.textContent = msg || "";
    el.hidden = !msg;
  }

  function profileMap() {
    const map = {};
    state.profiles.forEach((p) => { map[p.id] = p; });
    return map;
  }

  function eventEntries() {
    return state.entries.filter((e) => e.event_type === state.event && Number(e.roc_year) === Number(state.year));
  }

  function visibleEntries() {
    return L.sortEntries(L.filterEntries(eventEntries(), state.filters));
  }

  function isAdmin() {
    return !!(state.profile && state.profile.role === "admin");
  }

  function collectorChoices(currentId) {
    const list = state.profiles.filter((p) => p.active).slice();
    if (currentId && !list.some((p) => p.id === currentId)) {
      const extra = state.profiles.find((p) => p.id === currentId);
      if (extra) list.push(extra);
    }
    list.sort((a, b) => String(a.display_name || "").localeCompare(String(b.display_name || ""), "zh-Hant"));
    const counts = {};
    list.forEach((p) => { counts[p.display_name] = (counts[p.display_name] || 0) + 1; });
    return list.map((p) => {
      let label = p.display_name || p.username;
      if (counts[p.display_name] > 1) label += `（${p.username}）`;
      if (state.profile && p.id === state.profile.id) label += "（我）";
      if (!p.active) label += "（已停用）";
      return { id: p.id, label };
    });
  }

  function fillCollectorSelect(select, selectedId) {
    const options = collectorChoices(selectedId);
    select.innerHTML = options.map((o) => `<option value="${L.esc(o.id)}">${L.esc(o.label)}</option>`).join("");
    if (selectedId && options.some((o) => o.id === selectedId)) select.value = selectedId;
    else if (state.profile) select.value = state.profile.id;
  }

  function gongPicked() {
    return L.GONG_ITEMS.map((it) => ({
      ...it,
      qty: L.num($(GONG_QTY[it.item]).value)
    })).filter((x) => x.qty > 0);
  }

  function checkedLamps() {
    return Array.from(document.querySelectorAll("input[name=lampType]:checked")).map((x) => x.value);
  }

  function guardEdit() {
    if (!state.editing) return true;
    return window.confirm("正在修改，切換後會取消修改。確定嗎？");
  }

  function replaceEntry(row) {
    const i = state.entries.findIndex((e) => e.id === row.id);
    if (i >= 0) state.entries[i] = row;
    else state.entries.push(row);
    if (state.editing && state.editing.id === row.id) state.editing = row;
  }

  async function run(button, work) {
    if (state.busy) return;
    state.busy = true;
    if (button) button.disabled = true;
    try {
      await work();
    } catch (err) {
      console.error(err);
      const msg = L.translateError(err);
      if (msg === "登入已失效，請重新登入。") await forceLogin(msg);
      else window.alert(msg);
    } finally {
      state.busy = false;
      if (button) button.disabled = false;
    }
  }

  function showLogin() {
    $("boot").hidden = true;
    $("loginView").hidden = false;
    $("appView").hidden = true;
    $("demoLoginHint").hidden = !state.demo;
  }

  function showApp() {
    $("boot").hidden = true;
    $("loginView").hidden = true;
    $("appView").hidden = false;
  }

  async function forceLogin(msg) {
    try { await backend.signOut(); } catch (e) { console.error(e); }
    state.profile = null;
    showLogin();
    showLoginError(msg);
  }

  function renderChrome() {
    const p = state.profile;
    $("whoName").textContent = p ? `${p.display_name}（${L.roleLabel(p.role)}）` : "";
    $("yearInput").value = state.year;
    $("yearLabel").textContent = L.yearLabel(state.year);
    document.querySelectorAll("#eventTabs button").forEach((b) => {
      b.setAttribute("aria-selected", b.dataset.event === state.event ? "true" : "false");
    });
    $("adminNav").hidden = !isAdmin();
    const intro = {
      "宮慶": "115 年宮慶預設為福宴每桌 6,000 元，壽桃麵、鮮花、水果籃每對 1,000 元。名稱用「壽桃麵」，與接龍表的壽桃麵線是同一項。空白不會刪除原單價。",
      "點燈": "有單價時，新增點燈會自動計算金額。留空就在每一筆手填金額。空白不會刪除原單價。",
      "安斗": "安斗沒有固定價目，請在下方每一筆自己填單價。"
    };
    $("priceIntro").textContent = intro[state.event] || "";
    const feastQty = state.entries
      .filter((e) => e.event_type === "宮慶" && Number(e.roc_year) === 115 && e.item === "福宴")
      .reduce((sum, e) => sum + L.num(e.quantity), 0);
    const showCut = state.event === "宮慶" && Number(state.year) === 115;
    $("cutoffNote").hidden = !showCut;
    if (showCut) $("cutoffNote").textContent = `115年宮慶福宴目前 ${L.money(feastQty)} 桌。若接龍已截止，補登前請先與現場確認。`;
  }

  function fillPriceInputs() {
    const pairs = PRICE_INPUTS[state.event] || [];
    const map = L.priceMap(state.prices, state.event);
    pairs.forEach(([id, item]) => {
      const el = $(id);
      if (!el || document.activeElement === el) return;
      el.value = map[item] == null ? "" : String(map[item]);
    });
  }

  function fillItemSelect(current) {
    const names = L.baseItemNames(state.event, state.entries);
    if (current && !names.includes(current)) names.push(current);
    $("fItemSelect").innerHTML = names.map((n) => `<option value="${L.esc(n)}">${L.esc(n)}</option>`).join("");
    if (current) $("fItemSelect").value = current;
  }

  function updateMoneyHint() {
    const hint = $("amountHint");
    const editing = !!state.editing;
    if (!editing && state.event === "宮慶") {
      const picked = gongPicked();
      const prices = L.priceMap(state.prices, "宮慶");
      if (picked.length > 1) {
        $("amountRow").hidden = true;
        hint.textContent = "會分成多筆，各自用單價乘數量。接龍序號也各自往下編。";
        return;
      }
      $("amountRow").hidden = false;
      if (picked.length === 1) {
        const it = picked[0];
        const price = prices[it.item];
        if (price == null) hint.textContent = "這項還沒有單價，請手填金額，或先在上方設定單價。";
        else if (!state.amountTouched) {
          $("fAmount").value = String(L.moneyNum(it.qty * price));
          hint.textContent = `單價 ${L.money(price)} 元／${it.unit}，金額可以改。`;
        } else hint.textContent = "金額已手改。更改數量後會重新計算。";
        return;
      }
      hint.textContent = "填了數量之後，金額會自動帶入。";
      return;
    }
    if (!editing && state.event === "點燈") {
      $("amountRow").hidden = false;
      const types = checkedLamps();
      const prices = L.priceMap(state.prices, "點燈");
      const qty = L.num($("fLampQty").value || 0);
      if (!types.length) {
        hint.textContent = "請選擇燈別。";
        return;
      }
      if (types.length > 1) {
        if (types.every((t) => prices[t] != null)) {
          const sum = types.reduce((s, t) => s + qty * prices[t], 0);
          if (!state.amountTouched) $("fAmount").value = String(L.moneyNum(sum));
          hint.textContent = `已選 ${types.length} 種燈。上面是合計，存檔時會依各燈單價分成多筆。`;
        } else hint.textContent = "有燈別還沒設定單價。請先設定，或一次只點一種燈並手填金額。";
        return;
      }
      const price = prices[types[0]];
      if (price == null) hint.textContent = "這盞燈還沒有單價，請手填金額，或先在上方設定。";
      else if (!state.amountTouched) {
        $("fAmount").value = String(L.moneyNum(qty * price));
        hint.textContent = `單價 ${L.money(price)} 元／盞，金額可以改。`;
      } else hint.textContent = "金額已手改。";
      return;
    }
    $("amountRow").hidden = false;
    const price = $("fUnitPrice").value;
    if (!state.amountTouched && String(price).trim() !== "") {
      const money = L.resolveMoney($("fQty").value || 0, price, "", false);
      if (!money.error) $("fAmount").value = String(money.amount);
      hint.textContent = "金額依數量乘單價，可以直接改。";
    } else if (String(price).trim() === "") hint.textContent = "沒有單價時，請自己填金額。";
    else hint.textContent = "金額已手改。";
  }

  function syncForm() {
    const editing = !!state.editing;
    const ev = state.event;
    $("quickGong").hidden = !(ev === "宮慶" && !editing);
    $("quickLamp").hidden = !(ev === "點燈" && !editing);
    $("singleFields").hidden = !(ev === "安斗" || editing);
    $("lampExtras").hidden = ev !== "點燈";
    $("priceGong").hidden = ev !== "宮慶";
    $("priceLamp").hidden = ev !== "點燈";
    $("priceAndou").hidden = ev !== "安斗";
    $("priceActions").hidden = ev === "安斗";
    $("fUnitPriceWrap").hidden = !(ev === "安斗" || editing);
    $("singleItemTextWrap").hidden = ev !== "安斗";
    $("singleItemSelectWrap").hidden = !(editing && ev !== "安斗");
    if (editing && ev !== "安斗") fillItemSelect($("fItemSelect").value || (state.editing && state.editing.item));
    $("btnCancel").hidden = !editing;
    $("btnSaveMore").hidden = editing;
    $("btnClear").hidden = editing;
    $("formTitle").textContent = `${editing ? "修改" : "新增"}${ev}登記`;
    $("btnSave").textContent = editing ? "儲存修改" : "儲存登記";
    $("serialHint").textContent = editing
      ? "留空表示這筆不編接龍序號。"
      : "留空會自動接在這個品項的下一個號碼。一次登記多項時，各自往下編。";
    $("collectorWrap").hidden = $("fStatus").value !== "yes";
    updateMoneyHint();
  }

  function clearForm(keepMeta) {
    state.editing = null;
    state.amountTouched = false;
    if (!keepMeta) {
      $("fDate").value = L.defaultEventDate(state.event, state.year, todayISO());
      $("fStatus").value = "no";
      if (state.profile) fillCollectorSelect($("fCollector"), state.profile.id);
    }
    $("fName").value = "";
    $("fPhone").value = "";
    $("fSeq").value = "";
    $("fNote").value = "";
    $("fBirthday").value = "";
    $("fAddress").value = "";
    $("fAmount").value = "";
    $("fQty").value = state.event === "安斗" ? "1" : "";
    $("fUnitPrice").value = "";
    $("fItemText").value = "";
    $("fLampQty").value = "1";
    document.querySelectorAll("[data-gong-qty]").forEach((el) => { el.value = ""; });
    document.querySelectorAll("input[name=lampType]").forEach((el) => { el.checked = false; });
    syncForm();
  }

  function fillForm(row) {
    state.editing = row;
    state.amountTouched = true;
    $("fDate").value = row.event_date || "";
    $("fName").value = row.donor_name || "";
    $("fPhone").value = row.phone || "";
    $("fSeq").value = row.seq == null ? "" : row.seq;
    $("fNote").value = row.note || "";
    $("fBirthday").value = row.birthday || "";
    $("fAddress").value = row.address || "";
    $("fStatus").value = row.paid ? "yes" : "no";
    fillCollectorSelect($("fCollector"), row.collector_id || (state.profile && state.profile.id));
    if (row.event_type === "安斗") $("fItemText").value = row.item || "";
    else {
      fillItemSelect(row.item);
      $("fItemSelect").value = row.item;
    }
    $("fQty").value = row.quantity == null ? "" : row.quantity;
    $("fUnitPrice").value = row.unit_price == null ? "" : row.unit_price;
    $("fAmount").value = row.amount == null ? "" : row.amount;
    syncForm();
    $("formSection").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function readCommon() {
    return {
      event_date: $("fDate").value,
      donor_name: $("fName").value,
      phone: $("fPhone").value,
      seq: $("fSeq").value,
      note: $("fNote").value,
      birthday: $("fBirthday").value,
      address: $("fAddress").value,
      paid: $("fStatus").value === "yes",
      collector_id: $("fCollector").value
    };
  }

  function collectorName(id) {
    const p = state.profiles.find((x) => x.id === id);
    return p ? p.display_name : (state.profile && state.profile.display_name) || "";
  }

  function paidAtFor(common) {
    if (!common.paid) return null;
    if (state.editing && state.editing.paid && state.editing.paid_at) return state.editing.paid_at;
    return new Date().toISOString();
  }

  function basePayload(common) {
    return {
      event_type: state.event,
      roc_year: state.year,
      event_date: common.event_date,
      donor_name: common.donor_name,
      phone: common.phone,
      birthday: state.event === "點燈" ? common.birthday : "",
      address: state.event === "點燈" ? common.address : "",
      note: common.note,
      paid: common.paid,
      collector_id: common.paid ? (common.collector_id || state.profile.id) : null,
      collector_name: common.paid ? collectorName(common.collector_id || state.profile.id) : "",
      paid_at: paidAtFor(common)
    };
  }

  function seqForCreate(raw, item, single) {
    if (single && String(raw).trim() !== "") return raw;
    return L.nextSeq(state.entries, state.event, state.year, item);
  }

  function buildPayloads() {
    const common = readCommon();
    const base = basePayload(common);
    if (state.editing) {
      const item = state.event === "安斗" ? $("fItemText").value : $("fItemSelect").value;
      const money = L.resolveMoney($("fQty").value, $("fUnitPrice").value, $("fAmount").value, state.amountTouched);
      if (money.error) return { error: money.error };
      const payload = L.buildEntryPayload({
        ...base,
        item,
        quantity: $("fQty").value,
        seq: common.seq,
        amount: money.amount,
        unit_price: money.unit_price
      });
      const err = L.validatePayload(payload);
      return err ? { error: err } : { payloads: [payload] };
    }
    if (state.event === "宮慶") {
      const picked = gongPicked();
      if (!picked.length) return { error: "請至少填寫一項數量（福宴、壽桃麵、鮮花或水果籃）。" };
      const prices = L.priceMap(state.prices, "宮慶");
      const payloads = [];
      for (const it of picked) {
        const hasPrice = Object.prototype.hasOwnProperty.call(prices, it.item);
        let money;
        if (picked.length > 1) {
          if (!hasPrice) return { error: `「${it.item}」還沒有單價。一次登記多項時，請先設定單價，或一次只登記一項並手填金額。` };
          money = { amount: L.moneyNum(it.qty * prices[it.item]), unit_price: prices[it.item] };
        } else {
          money = L.resolveMoney(it.qty, hasPrice ? prices[it.item] : "", $("fAmount").value, state.amountTouched);
          if (money.error) return { error: money.error };
        }
        const payload = L.buildEntryPayload({
          ...base,
          item: it.item,
          quantity: it.qty,
          seq: seqForCreate(common.seq, it.item, picked.length === 1),
          amount: money.amount,
          unit_price: money.unit_price
        });
        const err = L.validatePayload(payload);
        if (err) return { error: err };
        payloads.push(payload);
      }
      return { payloads };
    }
    if (state.event === "點燈") {
      const types = checkedLamps();
      if (!types.length) return { error: "請至少選擇一種燈別。" };
      const prices = L.priceMap(state.prices, "點燈");
      const qty = $("fLampQty").value;
      if (!(L.num(qty) > 0)) return { error: "請填寫大於 0 的數量。" };
      const payloads = [];
      for (const item of types) {
        const hasPrice = Object.prototype.hasOwnProperty.call(prices, item);
        let money;
        if (types.length > 1) {
          if (!hasPrice) return { error: "有燈別還沒設定單價。請先設定單價，或一次只點一種燈並手填金額。" };
          money = { amount: L.moneyNum(L.num(qty) * prices[item]), unit_price: prices[item] };
        } else {
          money = L.resolveMoney(qty, hasPrice ? prices[item] : "", $("fAmount").value, state.amountTouched);
          if (money.error) return { error: money.error };
        }
        const payload = L.buildEntryPayload({
          ...base,
          item,
          quantity: qty,
          seq: seqForCreate(common.seq, item, types.length === 1),
          amount: money.amount,
          unit_price: money.unit_price
        });
        const err = L.validatePayload(payload);
        if (err) return { error: err };
        payloads.push(payload);
      }
      return { payloads };
    }
    const money = L.resolveMoney($("fQty").value, $("fUnitPrice").value, $("fAmount").value, state.amountTouched);
    if (money.error) return { error: money.error };
    const payload = L.buildEntryPayload({
      ...base,
      item: $("fItemText").value,
      quantity: $("fQty").value,
      seq: String(common.seq).trim() === "" ? L.nextSeq(state.entries, state.event, state.year, String($("fItemText").value || "").trim()) : common.seq,
      amount: money.amount,
      unit_price: money.unit_price
    });
    const err = L.validatePayload(payload);
    return err ? { error: err } : { payloads: [payload] };
  }

  async function save(andContinue) {
    const built = buildPayloads();
    if (built.error) {
      window.alert(built.error);
      return;
    }
    if (state.editing) {
      const updated = await backend.updateEntry(state.editing.id, built.payloads[0]);
      replaceEntry(updated);
      toast("已儲存修改。");
    } else {
      const rows = await backend.insertEntries(built.payloads);
      rows.forEach(replaceEntry);
      toast(rows.length > 1 ? `已新增 ${rows.length} 筆。` : "已新增登記。");
    }
    clearForm(andContinue);
    renderData();
    if (andContinue) $("fName").focus();
  }

  function renderStats() {
    const all = eventEntries();
    const s = L.statsOf(all, state.event);
    const cards = s.items.map((it) => {
      const qty = `${L.money(it.quantity)}${it.unit ? " " + it.unit : ""}`;
      return `<div class="stat"><b>${L.esc(it.item)}</b><strong>${L.esc(qty)}</strong><span>${it.count} 筆　${L.esc(L.money(it.amount))} 元</span></div>`;
    });
    cards.push(`<div class="stat" id="stat-receivable"><b>應收</b><strong>${L.esc(L.money(s.receivable))}</strong><span>元</span></div>`);
    cards.push(`<div class="stat ok" id="stat-received"><b>已收</b><strong>${L.esc(L.money(s.received))}</strong><span>元</span></div>`);
    cards.push(`<div class="stat warn" id="stat-outstanding"><b>未收</b><strong>${L.esc(L.money(s.outstanding))}</strong><span>元</span></div>`);
    cards.push(`<div class="stat"><b>筆數</b><strong>${s.count}</strong><span>筆</span></div>`);
    $("statsBox").innerHTML = cards.join("");
    let col = `<div class="collectors"><b>各收款人已收小計</b>`;
    if (!s.collectors.length) col += `<p class="hint">目前還沒有已收紀錄。</p>`;
    else {
      col += `<table><thead><tr><th>收款人</th><th>已收筆數</th><th>已收金額</th></tr></thead><tbody>`;
      s.collectors.forEach((c) => {
        col += `<tr><td>${L.esc(c.name)}</td><td>${c.count}</td><td>${L.esc(L.money(c.collected))}</td></tr>`;
      });
      col += `</tbody></table>`;
    }
    col += `</div>`;
    $("collectorStats").innerHTML = col;
  }

  function renderFilters() {
    const items = L.baseItemNames(state.event, eventEntries());
    const itemHtml = [`<option value="">全部品項</option>`].concat(items.map((item) => `<option value="${L.esc(item)}"${state.filters.item === item ? " selected" : ""}>${L.esc(item)}</option>`)).join("");
    if ($("qItem").dataset.html !== itemHtml) {
      $("qItem").innerHTML = itemHtml;
      $("qItem").dataset.html = itemHtml;
    }
    const names = Array.from(new Set(eventEntries().map((r) => String(r.collector_name || "").trim()).filter(Boolean)))
      .sort((a, b) => a.localeCompare(b, "zh-Hant"));
    const colHtml = [`<option value="">全部收款人</option>`]
      .concat(names.map((n) => `<option value="${L.esc(n)}"${state.filters.collector === n ? " selected" : ""}>${L.esc(n)}</option>`))
      .join("");
    if ($("qCollector").dataset.html !== colHtml) {
      $("qCollector").innerHTML = colHtml;
      $("qCollector").dataset.html = colHtml;
    }
    if (document.activeElement !== $("qName") && $("qName").value !== state.filters.name) $("qName").value = state.filters.name;
    const filtering = state.filters.name || state.filters.item || state.filters.paid || state.filters.collector;
    $("filterNote").hidden = !filtering;
    $("filterNote").textContent = filtering ? "下面的清單是篩選結果。上面的統計是這個活動的全部登記。" : "";
  }

  function renderList() {
    const all = eventEntries();
    const list = visibleEntries();
    $("listCount").textContent = `顯示 ${list.length} / ${all.length} 筆`;
    if (!list.length) {
      $("listBox").innerHTML = `<div class="empty">${all.length ? "目前沒有符合的登記。" : "這一年度還沒有登記。"}</div>`;
      return;
    }
    const map = profileMap();
    const admin = isAdmin();
    $("listBox").innerHTML = list.map((r) => {
      const unit = L.unitFor(r.event_type, r.item);
      const serial = r.seq != null && r.seq !== "" ? `${r.item} ${r.seq}` : r.item;
      const pay = r.paid
        ? `<span class="badge yes">已收</span> ${L.esc(r.collector_name || "")}　${L.esc(L.formatWhen(r.paid_at))}`
        : `<span class="badge no">未收</span>`;
      const qtyLine = r.unit_price != null && r.unit_price !== ""
        ? `${L.money(r.quantity)}${unit} × ${L.money(r.unit_price)}`
        : `數量 ${L.money(r.quantity)}${unit}`;
      const expected = r.unit_price != null && r.unit_price !== "" ? L.moneyNum(L.num(r.quantity) * L.num(r.unit_price)) : null;
      const edited = expected != null && Math.abs(expected - L.num(r.amount)) > 0.001;
      const extra = [];
      if (r.event_type === "點燈") {
        if (r.birthday) extra.push(`生日：${r.birthday}`);
        if (r.address) extra.push(`地址：${r.address}`);
      }
      if (r.phone) extra.push(`電話：${r.phone}`);
      if (r.event_date) extra.push(`日期：${r.event_date}`);
      const buttons = [`<button type="button" class="btn sec" data-act="edit" data-id="${L.esc(r.id)}">修改</button>`];
      if (r.paid) buttons.push(`<button type="button" class="btn sec" data-act="unpay" data-id="${L.esc(r.id)}">改回未收</button>`);
      else {
        buttons.push(`<button type="button" class="btn ok" data-act="pay" data-id="${L.esc(r.id)}">標為已收</button>`);
        buttons.push(`<button type="button" class="btn sec" data-act="pay-as" data-id="${L.esc(r.id)}">指定收款人</button>`);
      }
      if (admin) buttons.push(`<button type="button" class="btn danger" data-act="del" data-id="${L.esc(r.id)}">刪除</button>`);
      return `<article class="rec ${r.paid ? "paid" : ""}">
        <div class="rec-top"><span class="serial">${L.esc(serial)}</span><span class="name">${L.esc(r.donor_name)}</span><span>${pay}</span></div>
        <div class="meta">${L.esc(qtyLine)}${edited ? "　（金額已手改）" : ""}</div>
        <div class="meta">應收 <b>${L.esc(L.money(r.amount))}</b> 元</div>
        ${extra.length ? `<div class="meta">${extra.map((x) => L.esc(x)).join("　")}</div>` : ""}
        <div class="meta">登記人：${L.esc(L.creatorName(r, map))}${r.note ? "　備註：" + L.esc(r.note) : ""}</div>
        <div class="rec-actions">${buttons.join("")}</div>
      </article>`;
    }).join("");
  }

  function renderNameList() {
    const names = Array.from(new Set(state.entries.map((e) => e.donor_name).filter(Boolean)))
      .sort((a, b) => a.localeCompare(b, "zh-Hant"));
    $("nameList").innerHTML = names.map((n) => `<option value="${L.esc(n)}"></option>`).join("");
  }

  function renderData() {
    renderChrome();
    renderStats();
    renderFilters();
    renderList();
    renderNameList();
  }

  function showLoadError(msg) {
    $("appError").hidden = false;
    $("appError").textContent = msg;
    $("retryRow").hidden = false;
  }

  function clearLoadError() {
    $("appError").hidden = true;
    $("appError").textContent = "";
    $("retryRow").hidden = true;
  }

  async function loadYear() {
    clearLoadError();
    const [profiles, pack] = await Promise.all([
      backend.listProfiles(),
      backend.listYear(state.year)
    ]);
    state.profiles = profiles;
    state.entries = pack.entries || [];
    state.prices = pack.prices || [];
    const me = profiles.find((p) => state.profile && p.id === state.profile.id);
    if (me) state.profile = me;
    if (state.profile && state.profile.active !== true) {
      await forceLogin("帳號尚未開通，請洽管理員。");
      return;
    }
    if (state.editing) {
      const fresh = state.entries.find((e) => e.id === state.editing.id);
      if (!fresh) {
        state.editing = null;
        toast("正在改的那一筆已經不在這一年度。");
      }
    }
    fillPriceInputs();
    if (state.profile) fillCollectorSelect($("fCollector"), $("fCollector").value || state.profile.id);
    renderData();
    syncForm();
    if ((pack.entries || []).length >= 5000) toast("這一年度的資料很多，畫面可能沒有全部載入。");
  }

  function viewFromHash() {
    if (location.hash === "#/accounts") return "accounts";
    if (location.hash === "#/audit") return "audit";
    return "main";
  }

  function openView(view) {
    if ((view === "accounts" || view === "audit") && state.profile.role !== "admin") {
      toast("沒有權限進行這個動作。");
      view = "main";
      if (location.hash && location.hash !== "#/") history.replaceState(null, "", location.pathname + location.search);
    }
    state.view = view;
    $("mainView").hidden = view !== "main";
    $("accountsView").hidden = view !== "accounts";
    $("auditView").hidden = view !== "audit";
    $("eventTabs").hidden = view !== "main";
    $("yearbox").hidden = view !== "main";
    document.querySelectorAll("#adminNav button").forEach((b) => {
      b.setAttribute("aria-selected", b.dataset.view === view ? "true" : "false");
    });
    if (view === "accounts") renderAccounts();
    if (view === "audit") loadAudit();
  }

  function renderAccounts() {
    const me = state.profile.id;
    const rows = state.profiles.slice().sort((a, b) => String(a.display_name || "").localeCompare(String(b.display_name || ""), "zh-Hant"));
    $("accountList").innerHTML = rows.map((p) => {
      const self = p.id === me;
      return `<article class="account" data-id="${L.esc(p.id)}">
        <h3>${L.esc(p.display_name)}${self ? "（我）" : ""}</h3>
        <p class="meta">帳號 ${L.esc(p.username)}　${p.active ? "已開通" : "已停用"}　建立 ${L.esc(L.formatWhen(p.created_at))}</p>
        <div class="grid">
          <div class="field"><label>顯示名稱</label><input data-field="display_name" type="text" value="${L.esc(p.display_name)}"></div>
          <div class="field"><label>角色</label>
            <select data-field="role">
              <option value="staff"${p.role === "staff" ? " selected" : ""}>志工</option>
              <option value="admin"${p.role === "admin" ? " selected" : ""}>管理員</option>
            </select>
          </div>
        </div>
        <div class="row-actions">
          <button type="button" class="btn sec" data-act="toggle-active">${p.active ? "改為停用" : "改為開通"}</button>
          <button type="button" class="btn" data-act="save-profile">儲存變更</button>
        </div>
      </article>`;
    }).join("") || `<div class="empty">目前沒有帳號資料。</div>`;
  }

  async function loadAudit() {
    $("auditError").hidden = true;
    $("auditList").innerHTML = `<div class="empty">讀取中…</div>`;
    try {
      state.audit = await backend.listAudit();
      renderAudit();
    } catch (err) {
      console.error(err);
      $("auditList").innerHTML = "";
      $("auditError").hidden = false;
      $("auditError").textContent = L.translateError(err);
    }
  }

  function renderAudit() {
    const q = ($("auditQ").value || "").trim();
    const rows = (state.audit || []).filter((r) => {
      if (!q) return true;
      const blob = `${r.actor_name || ""} ${r.action || ""} ${r.table_name || ""} ${JSON.stringify(r.new_data || {})} ${JSON.stringify(r.old_data || {})}`;
      return blob.includes(q);
    });
    if (!rows.length) {
      $("auditList").innerHTML = `<div class="empty">${state.audit.length ? "目前沒有符合的異動紀錄。" : "目前沒有異動紀錄。"}</div>`;
      return;
    }
    $("auditList").innerHTML = rows.map((r) => {
      const s = L.auditSummary(r);
      const shown = s.changes.slice(0, 8).map((c) => `<li>${L.esc(c)}</li>`).join("");
      const more = s.changes.length > 8 ? `<li>還有 ${s.changes.length - 8} 項</li>` : "";
      return `<article class="audit">
        <div class="rec-top"><span class="tag">${L.esc(s.action)}${L.esc(s.table)}</span><span>${L.esc(L.formatWhen(r.created_at))}</span></div>
        <p><b>${L.esc(r.actor_name || "（未記錄）")}</b>　${L.esc(s.name)}</p>
        <ul>${shown || "<li>沒有可顯示的欄位差異</li>"}${more}</ul>
      </article>`;
    }).join("");
  }

  async function markPaid(ids, collectorId) {
    const name = collectorName(collectorId);
    const paidAt = new Date().toISOString();
    const rows = await Promise.all(ids.map((id) => backend.updateEntry(id, {
      paid: true,
      collector_id: collectorId,
      collector_name: name,
      paid_at: paidAt
    })));
    rows.forEach(replaceEntry);
  }

  function openPay(ids) {
    state.payIds = ids.slice();
    fillCollectorSelect($("payCollector"), state.profile.id);
    $("payHint").textContent = ids.length > 1 ? `共 ${ids.length} 筆，標為已收。` : "選擇實際收款的人。預設是您本人。";
    $("payDialog").showModal();
  }

  function exportXlsx() {
    if (typeof XLSX === "undefined") {
      window.alert("匯出程式沒有載入，請重新整理網頁。");
      return;
    }
    const rows = visibleEntries();
    const map = profileMap();
    const wb = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet(L.sheetRows(rows, map));
    sheet["!cols"] = [8, 8, 8, 14, 10, 12, 16, 8, 8, 10, 12, 10, 12, 18, 12, 16, 20, 14, 20].map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(wb, sheet, "登記");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(L.statsSheet(L.statsOf(rows, state.event))), "統計");
    XLSX.writeFile(wb, `寶玄宮_${state.event}_${state.year}_篩選_${todayISO()}.xlsx`);
  }

  function openPrint(html) {
    $("printSheets").innerHTML = html;
    window.print();
  }

  function assertNo(error) {
    if (!error) return;
    if (error.code === "PGRST116") {
      const err = new Error("沒有權限或找不到這筆資料。");
      err.code = error.code;
      throw err;
    }
    const err = new Error(error.message || "error");
    err.code = error.code;
    err.status = error.status || error.statusCode;
    err.details = error.details;
    throw err;
  }

  async function readFunctionError(error) {
    let message = error.message || "";
    let status = error.status;
    try {
      const res = error.context;
      if (res && typeof res.clone === "function") {
        status = res.status || status;
        const body = await res.clone().json();
        if (body && typeof body.error === "string") message = body.error;
      } else if (res && typeof res.json === "function") {
        const body = await res.json();
        if (body && typeof body.error === "string") message = body.error;
      }
    } catch (e) { /* 保留原本訊息 */ }
    const err = new Error(message);
    err.status = status;
    return err;
  }

  function createRealBackend() {
    const cfg = window.BAOXUAN_CONFIG || {};
    if (!cfg.url || !cfg.key) throw new Error("設定檔不完整，請洽管理員。");
    const client = window.supabase.createClient(cfg.url, cfg.key, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
    });
    const profileCols = "id,username,display_name,role,active,created_at";
    return {
      async signIn(username, password) {
        const email = `${username}@baoxuan.local`;
        const { data, error } = await client.auth.signInWithPassword({ email, password });
        assertNo(error);
        return data.user.id;
      },
      async signOut() { await client.auth.signOut(); },
      async restoreSession() {
        const { data, error } = await client.auth.getSession();
        assertNo(error);
        return data.session && data.session.user ? data.session.user.id : null;
      },
      async getProfile(id) {
        const { data, error } = await client.from("profiles").select(profileCols).eq("id", id).maybeSingle();
        assertNo(error);
        return data;
      },
      async listProfiles() {
        const { data, error } = await client.from("profiles").select(profileCols).order("display_name");
        assertNo(error);
        return data || [];
      },
      async updateProfile(id, patch) {
        const { data, error } = await client.from("profiles").update(patch).eq("id", id).select(profileCols).single();
        assertNo(error);
        return data;
      },
      async listYear(year) {
        const [entries, prices] = await Promise.all([
          client.from("entries").select("*").eq("roc_year", year).limit(5000),
          client.from("prices").select("*").eq("roc_year", year).limit(500)
        ]);
        assertNo(entries.error);
        assertNo(prices.error);
        return { entries: entries.data || [], prices: prices.data || [] };
      },
      async insertEntries(rows) {
        const { data, error } = await client.from("entries").insert(rows).select("*");
        assertNo(error);
        return data || [];
      },
      async updateEntry(id, patch) {
        const { data, error } = await client.from("entries").update(patch).eq("id", id).select("*").single();
        assertNo(error);
        return data;
      },
      async deleteEntry(id) {
        const { data, error } = await client.from("entries").delete().eq("id", id).select("id");
        assertNo(error);
        if (!data || !data.length) throw new Error("沒有權限進行這個動作。");
      },
      async upsertPrices(rows) {
        const { data, error } = await client.from("prices").upsert(rows, { onConflict: "event_type,roc_year,item" }).select("*");
        assertNo(error);
        return data || [];
      },
      async createUser(body) {
        const { data, error } = await client.functions.invoke("admin-create-user", { body });
        if (error) throw await readFunctionError(error);
        if (data && data.error) throw new Error(data.error);
        return data;
      },
      async listAudit() {
        const { data, error } = await client.from("audit_log").select("*").order("created_at", { ascending: false }).limit(200);
        assertNo(error);
        return data || [];
      }
    };
  }

  function createDemoBackend() {
    const KEY = "baoxuan_demo_v1";
    function seed() {
      const stamp = "2026-11-10T00:00:00.000Z";
      return {
        sessionUserId: null,
        users: [
          { id: "demo-admin", username: "admin", display_name: "示範管理員", role: "admin", active: true, password: "admin1234", created_at: stamp },
          { id: "demo-staff", username: "staff", display_name: "示範志工", role: "staff", active: true, password: "staff1234", created_at: stamp },
          { id: "demo-pending", username: "pending", display_name: "未開通示範", role: "staff", active: false, password: "pending1234", created_at: stamp }
        ],
        entries: [
          entry("demo-1", "宮慶", "福宴", "【測試】甲", 1, 6000, 6000, false, 1, "demo-admin"),
          entry("demo-2", "宮慶", "壽桃麵", "【測試】乙", 2, 1000, 2000, true, 1, "demo-staff", { collector_id: "demo-staff", collector_name: "示範志工", paid_at: stamp }),
          entry("demo-3", "點燈", "光明燈", "【測試】丙", 1, 600, 600, false, null, "demo-admin", { birthday: "農曆三月初三", address: "練習路 1 號", phone: "0912000000", note: "練習用" }),
          entry("demo-4", "安斗", "平安斗", "【測試】丁", 1, 800, 800, false, 1, "demo-staff")
        ],
        prices: [
          price("p1", "宮慶", "福宴", 6000),
          price("p2", "宮慶", "壽桃麵", 1000),
          price("p3", "宮慶", "鮮花", 1000),
          price("p4", "宮慶", "水果籃", 1000),
          price("p5", "點燈", "光明燈", 600),
          price("p6", "點燈", "財神燈", 800)
        ],
        audit: []
      };
    }
    function entry(id, eventType, item, name, qty, unit, amount, paid, seq, createdBy, extra) {
      return Object.assign({
        id, event_type: eventType, roc_year: 115, event_date: eventType === "宮慶" ? "2026-12-05" : "2026-11-10",
        item, seq, donor_name: name, quantity: qty, unit_price: unit, amount, paid,
        collector_id: null, collector_name: null, paid_at: null, phone: null, birthday: null, address: null, note: "練習資料",
        created_by: createdBy, updated_by: createdBy, created_at: "2026-11-10T01:00:00.000Z", updated_at: "2026-11-10T01:00:00.000Z"
      }, extra || {});
    }
    function price(id, eventType, item, unit) {
      return { id, event_type: eventType, roc_year: 115, item, unit_price: unit, created_at: "2026-11-10T00:00:00.000Z" };
    }
    function load() {
      try {
        const raw = sessionStorage.getItem(KEY);
        if (!raw) return seed();
        const data = JSON.parse(raw);
        if (!data || !Array.isArray(data.users)) return seed();
        return data;
      } catch (e) { return seed(); }
    }
    let db = load();
    function save() { sessionStorage.setItem(KEY, JSON.stringify(db)); }
    function publicUser(u) {
      return { id: u.id, username: u.username, display_name: u.display_name, role: u.role, active: u.active, created_at: u.created_at };
    }
    function actor() {
      return db.users.find((u) => u.id === db.sessionUserId) || null;
    }
    function requireStaff() {
      const me = actor();
      if (!me || me.active !== true) {
        const err = new Error("permission denied");
        err.code = "42501";
        throw err;
      }
      return me;
    }
    function requireAdmin() {
      const me = requireStaff();
      if (me.role !== "admin") {
        const err = new Error("permission denied");
        err.code = "42501";
        throw err;
      }
      return me;
    }
    function nameOf(id) {
      const u = db.users.find((x) => x.id === id);
      return u ? u.display_name : "";
    }
    function pushAudit(action, table, oldData, newData) {
      const me = actor();
      db.audit.unshift({
        id: crypto.randomUUID(),
        actor_id: me ? me.id : null,
        actor_name: me ? me.display_name : "系統",
        action,
        table_name: table,
        record_id: (newData && newData.id) || (oldData && oldData.id) || null,
        old_data: oldData,
        new_data: newData,
        created_at: new Date().toISOString()
      });
    }
    return {
      async signIn(username, password) {
        const user = db.users.find((u) => u.username === username);
        if (!user || user.password !== password) {
          const err = new Error("Invalid login credentials");
          err.code = "invalid_credentials";
          throw err;
        }
        db.sessionUserId = user.id;
        save();
        return user.id;
      },
      async signOut() { db.sessionUserId = null; save(); },
      async restoreSession() { return db.sessionUserId; },
      async getProfile(id) {
        const user = db.users.find((u) => u.id === id);
        return user ? publicUser(user) : null;
      },
      async listProfiles() {
        requireStaff();
        return db.users.map(publicUser);
      },
      async updateProfile(id, patch) {
        const me = requireStaff();
        const user = db.users.find((u) => u.id === id);
        if (!user) throw new Error("找不到這個帳號。");
        const old = publicUser(user);
        if (me.role !== "admin") {
          if (id !== me.id) throw new Error("沒有權限進行這個動作。");
          if (patch.display_name) user.display_name = String(patch.display_name).trim();
        } else {
          if (patch.display_name) user.display_name = String(patch.display_name).trim();
          if (patch.role) user.role = patch.role === "admin" ? "admin" : "staff";
          if (typeof patch.active === "boolean") user.active = patch.active;
        }
        pushAudit("update", "profiles", old, publicUser(user));
        save();
        return publicUser(user);
      },
      async listYear(year) {
        requireStaff();
        return {
          entries: db.entries.filter((e) => Number(e.roc_year) === Number(year)).map((e) => ({ ...e })),
          prices: db.prices.filter((p) => Number(p.roc_year) === Number(year)).map((p) => ({ ...p }))
        };
      },
      async insertEntries(rows) {
        const me = requireStaff();
        const made = rows.map((row) => L.applyEntryWrite(row, null, me, nameOf));
        db.entries.push(...made);
        made.forEach((row) => pushAudit("insert", "entries", null, row));
        save();
        return made;
      },
      async updateEntry(id, patch) {
        const me = requireStaff();
        const old = db.entries.find((e) => e.id === id);
        if (!old) throw new Error("沒有權限或找不到這筆資料。");
        const prev = { ...old };
        const next = L.applyEntryWrite(patch, old, me, nameOf);
        Object.assign(old, next);
        pushAudit("update", "entries", prev, { ...old });
        save();
        return { ...old };
      },
      async deleteEntry(id) {
        requireAdmin();
        const old = db.entries.find((e) => e.id === id);
        if (!old) throw new Error("沒有權限或找不到這筆資料。");
        db.entries = db.entries.filter((e) => e.id !== id);
        pushAudit("delete", "entries", old, null);
        save();
      },
      async upsertPrices(rows) {
        const me = requireStaff();
        rows.forEach((row) => {
          let found = db.prices.find((p) => p.event_type === row.event_type && Number(p.roc_year) === Number(row.roc_year) && p.item === row.item);
          if (!found) {
            found = { id: crypto.randomUUID(), event_type: row.event_type, roc_year: row.roc_year, item: row.item, unit_price: row.unit_price };
            db.prices.push(found);
            pushAudit("insert", "prices", null, found);
          } else {
            const prev = { ...found };
            found.unit_price = row.unit_price;
            pushAudit("update", "prices", prev, { ...found });
          }
        });
        save();
        return db.prices.filter((p) => rows.some((r) => r.item === p.item && r.event_type === p.event_type));
      },
      async createUser(body) {
        requireAdmin();
        const username = L.normalizeUsername(body.username);
        const uerr = L.usernameError(username);
        if (uerr) throw new Error(uerr);
        const perr = L.passwordError(body.password);
        if (perr) throw new Error(perr);
        if (!String(body.display_name || "").trim()) throw new Error("請填寫顯示名稱。");
        if (db.users.some((u) => u.username === username)) throw new Error("這個帳號或資料已經存在。");
        const user = {
          id: crypto.randomUUID(),
          username,
          display_name: String(body.display_name).trim(),
          role: body.role === "admin" ? "admin" : "staff",
          active: body.active !== false,
          password: body.password,
          created_at: new Date().toISOString()
        };
        db.users.push(user);
        pushAudit("insert", "profiles", null, publicUser(user));
        save();
        return { id: user.id, username, email: `${username}@baoxuan.local`, display_name: user.display_name, role: user.role, active: user.active };
      },
      async listAudit() {
        requireAdmin();
        return db.audit.slice(0, 200);
      }
    };
  }

  async function enter(userId) {
    const profile = await backend.getProfile(userId);
    if (!profile) {
      await backend.signOut();
      showLogin();
      showLoginError("找不到您的帳號資料，請洽管理員。");
      return;
    }
    if (profile.active !== true) {
      await backend.signOut();
      showLogin();
      showLoginError("帳號尚未開通，請洽管理員。");
      return;
    }
    if (profile.role !== "admin" && profile.role !== "staff") {
      await backend.signOut();
      showLogin();
      showLoginError("沒有權限使用登記功能，請洽管理員。");
      return;
    }
    state.profile = profile;
    showApp();
    try {
      await loadYear();
    } catch (err) {
      console.error(err);
      showLoadError(L.translateError(err));
      return;
    }
    if (!state.profile) return;
    clearForm(false);
    openView(viewFromHash());
  }

  function bind() {
    $("loginForm").addEventListener("submit", (ev) => {
      ev.preventDefault();
      const username = L.normalizeUsername($("loginUser").value);
      const password = $("loginPass").value;
      showLoginError("");
      if (!username || !password) return showLoginError("請輸入帳號和密碼。");
      if (username.includes("@")) return showLoginError("帳號不用加 @，請只填帳號名稱。");
      if (state.busy) return;
      state.busy = true;
      $("loginBtn").disabled = true;
      backend.signIn(username, password).then(async (id) => {
        $("loginPass").value = "";
        await enter(id);
      }).catch((err) => {
        console.error(err);
        showLoginError(L.translateError(err));
      }).finally(() => {
        state.busy = false;
        $("loginBtn").disabled = false;
      });
    });

    $("btnLogout").addEventListener("click", () => {
      if (!window.confirm("確定登出？")) return;
      run($("btnLogout"), async () => {
        await backend.signOut();
        state.profile = null;
        showLogin();
        showLoginError("");
        toast("已登出。");
      });
    });

    $("btnMyName").addEventListener("click", () => {
      $("myNameInput").value = state.profile.display_name || "";
      $("nameError").hidden = true;
      $("nameDialog").showModal();
      $("myNameInput").focus();
    });
    $("nameCancel").addEventListener("click", () => $("nameDialog").close());
    $("nameForm").addEventListener("submit", (ev) => {
      ev.preventDefault();
      const display_name = $("myNameInput").value.trim();
      if (!display_name) {
        $("nameError").hidden = false;
        $("nameError").textContent = "請填寫顯示名稱。";
        return;
      }
      run(ev.submitter, async () => {
        const updated = await backend.updateProfile(state.profile.id, { display_name });
        state.profile = updated;
        const i = state.profiles.findIndex((p) => p.id === updated.id);
        if (i >= 0) state.profiles[i] = updated;
        $("nameDialog").close();
        renderChrome();
        toast("已更新顯示名稱。");
      });
    });

    $("yearInput").addEventListener("change", () => {
      const y = Number($("yearInput").value);
      if (!Number.isInteger(y) || y < 100 || y > 200) {
        $("yearInput").value = state.year;
        window.alert("年度請填 100 到 200 的民國年。");
        return;
      }
      if (y === Number(state.year)) return;
      if (!guardEdit()) {
        $("yearInput").value = state.year;
        return;
      }
      state.year = y;
      state.editing = null;
      run(null, async () => {
        await loadYear();
        clearForm(false);
      });
    });

    document.querySelectorAll("#eventTabs button").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.dataset.event === state.event) return;
        if (!guardEdit()) return;
        state.event = btn.dataset.event;
        state.filters = { name: "", item: "", paid: "", collector: "" };
        $("qName").value = "";
        $("qItem").dataset.html = "";
        $("qCollector").dataset.html = "";
        state.editing = null;
        clearForm(false);
        fillPriceInputs();
        renderData();
      });
    });

    document.querySelectorAll("#adminNav button").forEach((btn) => {
      btn.addEventListener("click", () => {
        const view = btn.dataset.view;
        const hash = view === "main" ? "#/" : `#/${view}`;
        if (location.hash !== hash) location.hash = hash;
        else openView(view);
      });
    });
    window.addEventListener("hashchange", () => {
      if (!state.profile) return;
      openView(viewFromHash());
    });

    $("entryForm").addEventListener("submit", (ev) => {
      ev.preventDefault();
      run($("btnSave"), () => save(false));
    });
    $("btnSaveMore").addEventListener("click", () => run($("btnSaveMore"), () => save(true)));
    $("btnClear").addEventListener("click", () => clearForm(false));
    $("btnCancel").addEventListener("click", () => { clearForm(false); toast("已取消修改。"); });

    document.querySelectorAll("[data-gong-qty]").forEach((el) => {
      el.addEventListener("input", () => { state.amountTouched = false; updateMoneyHint(); });
    });
    $("fLampQty").addEventListener("input", () => { state.amountTouched = false; updateMoneyHint(); });
    document.querySelectorAll("input[name=lampType]").forEach((el) => {
      el.addEventListener("change", () => { state.amountTouched = false; updateMoneyHint(); });
    });
    ["fQty", "fUnitPrice"].forEach((id) => {
      $(id).addEventListener("input", () => {
        if (id === "fUnitPrice") state.amountTouched = false;
        if (id === "fQty") state.amountTouched = false;
        updateMoneyHint();
      });
    });
    $("fAmount").addEventListener("input", () => { state.amountTouched = true; updateMoneyHint(); });
    $("fItemText").addEventListener("change", () => {
      const map = L.priceMap(state.prices, "安斗");
      const item = $("fItemText").value.trim();
      if (item && Object.prototype.hasOwnProperty.call(map, item) && $("fUnitPrice").value === "") {
        $("fUnitPrice").value = String(map[item]);
        state.amountTouched = false;
        updateMoneyHint();
      }
    });
    $("fStatus").addEventListener("change", () => {
      if ($("fStatus").value === "yes" && !$("fCollector").value && state.profile) {
        fillCollectorSelect($("fCollector"), state.profile.id);
      }
      syncForm();
    });

    $("qName").addEventListener("input", () => { state.filters.name = $("qName").value.trim(); renderFilters(); renderList(); });
    ["qItem", "qStatus", "qCollector"].forEach((id) => {
      $(id).addEventListener("change", () => {
        state.filters.item = $("qItem").value;
        state.filters.paid = $("qStatus").value;
        state.filters.collector = $("qCollector").value;
        renderFilters();
        renderList();
      });
    });

    $("listBox").addEventListener("click", (ev) => {
      const btn = ev.target.closest("button[data-act]");
      if (!btn) return;
      const rec = state.entries.find((r) => r.id === btn.dataset.id);
      if (!rec) return;
      const act = btn.dataset.act;
      if (act === "edit") {
        if (rec.event_type !== state.event) state.event = rec.event_type;
        fillForm(rec);
        renderChrome();
        return;
      }
      if (act === "pay") {
        run(btn, async () => {
          await markPaid([rec.id], state.profile.id);
          toast("已標為已收。");
          renderData();
        });
      } else if (act === "pay-as") openPay([rec.id]);
      else if (act === "unpay") {
        if (!window.confirm(`確定把「${rec.donor_name}」改回未收？收款人與收款時間會清掉。`)) return;
        run(btn, async () => {
          const updated = await backend.updateEntry(rec.id, { paid: false, collector_id: null, collector_name: null, paid_at: null });
          replaceEntry(updated);
          toast("已改回未收。");
          renderData();
        });
      } else if (act === "del") {
        if (state.profile.role !== "admin") return window.alert("沒有權限進行這個動作。");
        if (!window.confirm(`確定刪除「${rec.donor_name}」的${rec.item}？刪除後無法復原。`)) return;
        run(btn, async () => {
          await backend.deleteEntry(rec.id);
          state.entries = state.entries.filter((r) => r.id !== rec.id);
          if (state.editing && state.editing.id === rec.id) clearForm(false);
          toast("已刪除。");
          renderData();
        });
      }
    });

    $("btnPayFiltered").addEventListener("click", () => {
      const ids = visibleEntries().filter((r) => r.paid !== true).map((r) => r.id);
      if (!ids.length) return window.alert("目前篩選中沒有未收的資料。");
      if (!window.confirm(`即將把目前篩選的 ${ids.length} 筆標為已收。\n收款人是「${state.profile.display_name}」。\n確定嗎？`)) return;
      run($("btnPayFiltered"), async () => {
        await markPaid(ids, state.profile.id);
        toast("已標為已收。");
        renderData();
      });
    });
    $("btnRefresh").addEventListener("click", () => run($("btnRefresh"), () => loadYear().then(() => toast("已重新整理。"))));
    $("btnRetry").addEventListener("click", () => run($("btnRetry"), () => loadYear()));

    $("btnSavePrices").addEventListener("click", () => {
      const pairs = PRICE_INPUTS[state.event] || [];
      const current = L.priceMap(state.prices, state.event);
      const rows = [];
      for (const [id, item] of pairs) {
        const raw = $(id).value.trim();
        if (raw === "") continue;
        const unit_price = Number(raw);
        if (!Number.isFinite(unit_price) || unit_price < 0) {
          window.alert("單價請填 0 以上的數字。");
          return;
        }
        if (current[item] != null && Number(current[item]) === unit_price) continue;
        rows.push({ event_type: state.event, roc_year: state.year, item, unit_price });
      }
      if (!rows.length) return toast("單價沒有變更。");
      run($("btnSavePrices"), async () => {
        const saved = await backend.upsertPrices(rows);
        saved.forEach((row) => {
          const i = state.prices.findIndex((p) => p.event_type === row.event_type && Number(p.roc_year) === Number(row.roc_year) && p.item === row.item);
          if (i >= 0) state.prices[i] = row;
          else state.prices.push(row);
        });
        fillPriceInputs();
        updateMoneyHint();
        toast("已儲存單價。");
      });
    });

    $("btnExport").addEventListener("click", exportXlsx);
    $("btnPrintList").addEventListener("click", () => {
      const rows = visibleEntries();
      const filtering = state.filters.name || state.filters.item || state.filters.paid || state.filters.collector;
      openPrint(L.buildListPrint({
        eventType: state.event,
        yearLabel: L.yearLabel(state.year),
        rows,
        stats: L.statsOf(rows, state.event),
        profileMap: profileMap(),
        note: filtering ? "本表是目前畫面上的篩選結果。" : "本表是這一年度這個活動的全部登記。"
      }));
    });
    $("btnPrintGong").addEventListener("click", () => {
      const rows = L.sortEntries(state.entries.filter((e) => e.event_type === "宮慶" && Number(e.roc_year) === Number(state.year)));
      openPrint(L.buildSummaryPrint({
        yearLabel: L.yearLabel(state.year),
        eventType: "宮慶",
        stats: L.statsOf(rows, "宮慶"),
        rows,
        profileMap: profileMap(),
        note: "本表為本年度全部宮慶登記，不受畫面上的搜尋篩選影響。"
      }));
    });
    $("btnPrintLamps").addEventListener("click", () => printLamps(null));
    $("lampPick").addEventListener("change", () => {
      const t = $("lampPick").value;
      $("lampPick").value = "";
      if (t) printLamps([t]);
    });

    $("payForm").addEventListener("submit", (ev) => {
      ev.preventDefault();
      const collectorId = $("payCollector").value;
      const ids = state.payIds.slice();
      if (!collectorId || !ids.length) return;
      $("payDialog").close();
      run($("payOk"), async () => {
        await markPaid(ids, collectorId);
        toast("已標為已收。");
        renderData();
      });
    });
    $("payCancel").addEventListener("click", () => $("payDialog").close());

    $("accountForm").addEventListener("submit", (ev) => {
      ev.preventDefault();
      const username = L.normalizeUsername($("newUser").value);
      const display_name = $("newName").value.trim();
      const password = $("newPass").value;
      const role = $("newRole").value === "admin" ? "admin" : "staff";
      const active = $("newActive").checked;
      const show = (msg) => { $("accountError").hidden = !msg; $("accountError").textContent = msg || ""; };
      show("");
      const uerr = L.usernameError(username);
      if (uerr) return show(uerr);
      if (!display_name) return show("請填寫顯示名稱。");
      const perr = L.passwordError(password);
      if (perr) return show(perr);
      run($("btnCreateUser"), async () => {
        const created = await backend.createUser({ username, password, display_name, role, active });
        $("newPass").value = "";
        $("newUser").value = "";
        $("newName").value = "";
        state.profiles = await backend.listProfiles();
        renderAccounts();
        toast(`已建立帳號 ${created.username}。請把密碼私下交給這位志工。`);
      });
    });

    $("accountList").addEventListener("click", (ev) => {
      const btn = ev.target.closest("button[data-act]");
      if (!btn) return;
      const card = btn.closest(".account");
      const id = card.dataset.id;
      const current = state.profiles.find((p) => p.id === id);
      if (!current) return;
      if (btn.dataset.act === "toggle-active") {
        const next = !current.active;
        if (!next && id === state.profile.id) return window.alert("不能停用自己的帳號，以免無法再管理。");
        const question = next
          ? `確定開通「${current.display_name}」？`
          : `確定停用「${current.display_name}」？停用後不能登記，也不能看名單。`;
        if (!window.confirm(question)) return;
        run(btn, async () => {
          const updated = await backend.updateProfile(id, { active: next });
          const i = state.profiles.findIndex((p) => p.id === id);
          if (i >= 0) state.profiles[i] = updated;
          renderAccounts();
          toast(next ? "已開通。" : "已停用。");
        });
      } else if (btn.dataset.act === "save-profile") {
        const display_name = card.querySelector("[data-field=display_name]").value.trim();
        const role = card.querySelector("[data-field=role]").value === "admin" ? "admin" : "staff";
        if (!display_name) return window.alert("請填寫顯示名稱。");
        if (role !== current.role) {
          if (id === state.profile.id && role !== "admin") {
            if (!window.confirm("確定把自己改成志工？之後就不能管理帳號與刪除登記。")) return;
          } else if (!window.confirm(`確定把「${current.display_name}」的角色改為${role === "admin" ? "管理員" : "志工"}？`)) return;
        }
        run(btn, async () => {
          const updated = await backend.updateProfile(id, { display_name, role });
          const i = state.profiles.findIndex((p) => p.id === id);
          if (i >= 0) state.profiles[i] = updated;
          if (id === state.profile.id) {
            state.profile = updated;
            renderChrome();
            if (updated.role !== "admin") openView("main");
          }
          renderAccounts();
          toast("已儲存帳號。");
        });
      }
    });

    $("auditQ").addEventListener("input", renderAudit);
    $("btnAuditRefresh").addEventListener("click", () => loadAudit());

    window.addEventListener("offline", () => { $("offlineBanner").hidden = false; });
    window.addEventListener("online", () => { $("offlineBanner").hidden = true; });
  }

  function printLamps(types) {
    const entries = state.entries.filter((e) => e.event_type === "點燈" && Number(e.roc_year) === Number(state.year));
    const chose = types || L.LAMP_ITEMS.filter((t) => entries.some((e) => e.item === t));
    if (!chose.length) {
      window.alert("這一年度還沒有點燈資料可列印。");
      return;
    }
    openPrint(L.buildLampPrint({
      yearLabel: L.yearLabel(state.year),
      types: chose,
      entries,
      printedAt: L.formatWhen(new Date().toISOString())
    }));
  }

  async function start() {
    state.demo = new URLSearchParams(location.search).get("demo") === "1";
    $("demoBanner").hidden = !state.demo;
    if (state.demo) {
      $("demoLoginHint").textContent = "練習帳號：admin／admin1234（管理員）、staff／staff1234（志工）、pending／pending1234（尚未開通）。";
    }
    if (!navigator.onLine) $("offlineBanner").hidden = false;
    bind();
    try {
      if (!state.demo && (typeof window.supabase === "undefined" || !window.supabase.createClient)) {
        showLogin();
        showLoginError("無法載入連線程式，請檢查網路後重新整理。");
        return;
      }
      backend = state.demo ? createDemoBackend() : createRealBackend();
      const userId = await backend.restoreSession();
      if (userId) await enter(userId);
      else showLogin();
    } catch (err) {
      console.error(err);
      showLogin();
      showLoginError(L.translateError(err));
    }
  }

  start();
})();
