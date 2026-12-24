/* ==========================================================================
   ميزان — Unified Personal Finance Application Logic
   Multi-User Encrypted Vaults (PBKDF2 + AES-GCM) | مصاريفي | الذهب | زكاتي
   ========================================================================== */
(function () {
  "use strict";

  const ACCOUNTS_KEY = "mizan_accounts_v1";
  const VAULT_PREFIX = "mizan_vault_";
  const THEME_KEY = "mizan_theme_v1";

  const ARABIC_MONTHS = [
    "يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو",
    "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"
  ];

  const EXPENSE_CATEGORIES = [
    { id: "groceries", name: "مقاضي أنا", color: "#0f6b4b" },
    { id: "egypt", name: "مصاريف مصر", color: "#2563eb" },
    { id: "zakat", name: "زكاة", color: "#157f4b" },
    { id: "bills", name: "فواتير", color: "#0d7c85" },
    { id: "transport", name: "سيارة", color: "#d4af37" },
    { id: "dining", name: "مطعم", color: "#d97706" },
    { id: "other", name: "أخرى", color: "#64748b" }
  ];

  const DEFAULT_BANKS = [
    { id: "rajhi", name: "الراجحي", currency: "SAR", unit: "ر.س", color: "#0f6b4b", opening: 0, budget: 5000 },
    { id: "snb", name: "الأهلي السعودي", currency: "SAR", unit: "ر.س", color: "#0d7c85", opening: 0, budget: 4000 },
    { id: "cash_sar", name: "نقدي ريال", currency: "SAR", unit: "ر.س", color: "#b88917", opening: 0, budget: 2000 },
    { id: "nbe", name: "الأهلي المصري", currency: "EGP", unit: "ج.م", color: "#157f4b", opening: 0, budget: 15000 },
    { id: "cash_egp", name: "نقدي جنيه", currency: "EGP", unit: "ج.م", color: "#d97706", opening: 0, budget: 8000 }
  ];

  const today = new Date();
  const todayISO = toISODate(today);

  function defaultState() {
    return {
      banks: DEFAULT_BANKS.map((b) => ({ ...b })),
      expThreshold: 80,
      expenses: [],
      deposits: [],
      loans: [],
      gold: {
        ounceUsd: 2680,
        usdEgp: 50.2,
        usdSar: 3.75,
        lastUpdated: "",
        entries: []
      },
      zakat: {
        annualTarget: 25000,
        threshold: 80,
        expenses: []
      }
    };
  }

  let state = defaultState();
  let activeAccount = null;
  let activePin = null;
  let pendingUnlockAccount = null;

  // UI Ephemeral State
  const ui = {
    activeTab: "home",
    expYear: today.getFullYear(),
    expMonth: today.getMonth(),
    expSelectedBank: "rajhi",
    expSelectedCat: "groceries",
    expLedgerTab: "expenses",
    expFilterBank: "all",
    expFilterCat: "all",
    depSelectedBank: "rajhi",
    depSelectedSource: "راتب",
    loanSelectedType: "lent",
    loanSelectedBank: "rajhi",
    goldSelectedKarat: 21,
    goldFilter: "all",
    zakYear: today.getFullYear(),
    zakMonth: today.getMonth(),
    zakSelectedCat: "people",
    zakFilter: "all"
  };

  /* ========================================================================
     Helpers & Per-Account Encryption (PBKDF2 + AES-GCM)
     ======================================================================== */
  function $(id) {
    return document.getElementById(id);
  }

  function toISODate(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function formatDateAr(iso) {
    if (!iso) return "بدون تاريخ";
    const parts = iso.split("-");
    if (parts.length !== 3) return iso;
    return `${parts[0]}-${parts[1]}-${parts[2]}`;
  }

  function nowTimeStr() {
    const d = new Date();
    let h = d.getHours();
    const m = String(d.getMinutes()).padStart(2, "0");
    const period = h >= 12 ? "م" : "ص";
    h = h % 12 || 12;
    return `${String(h).padStart(2, "0")}:${m} ${period}`;
  }

  function formatDateTimeAr(iso, time) {
    const d = formatDateAr(iso);
    return time ? `${d} • ${time}` : d;
  }

  function fmtNum(val, decimals = 2) {
    const num = Number(val) || 0;
    return num.toLocaleString("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals
    });
  }

  function fmtInt(val) {
    return Math.round(Number(val) || 0).toLocaleString("en-US");
  }

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function getInitial(name) {
    const clean = (name || "م").trim();
    return clean.charAt(0).toUpperCase();
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
  }

  const memStore = new Map();
  const safeStorage = {
    getItem(k) {
      try { return window.localStorage.getItem(k); }
      catch { return memStore.has(k) ? memStore.get(k) : null; }
    },
    setItem(k, v) {
      try { window.localStorage.setItem(k, v); }
      catch { memStore.set(k, String(v)); }
    },
    removeItem(k) {
      try { window.localStorage.removeItem(k); }
      catch { memStore.delete(k); }
    }
  };

  function getAccounts() {
    try {
      const raw = safeStorage.getItem(ACCOUNTS_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }

  function saveAccounts(list) {
    safeStorage.setItem(ACCOUNTS_KEY, JSON.stringify(list));
  }

  async function hashPin(pin, salt) {
    try {
      if (window.crypto && window.crypto.subtle) {
        const data = new TextEncoder().encode(`${pin}::${salt}::mizan`);
        const buf = await crypto.subtle.digest("SHA-256", data);
        return Array.from(new Uint8Array(buf))
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("");
      }
    } catch {}
    let h = 0;
    const str = `${pin}::${salt}`;
    for (let i = 0; i < str.length; i++) {
      h = (h << 5) - h + str.charCodeAt(i);
      h |= 0;
    }
    return "fb_" + Math.abs(h).toString(16);
  }

  async function deriveAesKey(pin, salt) {
    const baseKey = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(pin),
      "PBKDF2",
      false,
      ["deriveKey"]
    );
    return crypto.subtle.deriveKey(
      {
        name: "PBKDF2",
        salt: new TextEncoder().encode(salt),
        iterations: 60000,
        hash: "SHA-256"
      },
      baseKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
  }

  function toB64(bytes) {
    let bin = "";
    bytes.forEach((b) => { bin += String.fromCharCode(b); });
    return btoa(bin);
  }

  function fromB64(str) {
    const bin = atob(str);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  }

  async function encryptVault(obj, pin, salt) {
    const json = JSON.stringify(obj);
    try {
      if (window.crypto && window.crypto.subtle) {
        const key = await deriveAesKey(pin, salt);
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const ct = await crypto.subtle.encrypt(
          { name: "AES-GCM", iv },
          key,
          new TextEncoder().encode(json)
        );
        return JSON.stringify({ v: 1, alg: "AES-GCM", iv: toB64(iv), ct: toB64(new Uint8Array(ct)) });
      }
    } catch {}
    return JSON.stringify({ v: 1, alg: "PLAIN", data: json });
  }

  async function decryptVault(raw, pin, salt) {
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw);
    let dataObj;
    if (parsed.alg === "AES-GCM" && window.crypto && window.crypto.subtle) {
      const key = await deriveAesKey(pin, salt);
      const pt = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: fromB64(parsed.iv) },
        key,
        fromB64(parsed.ct)
      );
      dataObj = JSON.parse(new TextDecoder().decode(pt));
    } else if (parsed.alg === "PLAIN") {
      dataObj = JSON.parse(parsed.data);
    } else {
      dataObj = parsed;
    }
    const base = defaultState();
    return {
      ...base,
      ...dataObj,
      banks: Array.isArray(dataObj.banks) && dataObj.banks.length ? dataObj.banks : base.banks,
      gold: { ...base.gold, ...(dataObj.gold || {}) },
      zakat: { ...base.zakat, ...(dataObj.zakat || {}) }
    };
  }

  const CLOUD_TOKEN_KEY = "masareef_gh_token_v1";
  const CLOUD_GIST_ID_KEY = "masareef_gh_gist_id_v1";
  const CLOUD_UPDATED_KEY = "masareef_local_updated_v1";
  const CLOUD_LAST_SYNC_KEY = "masareef_last_sync_v1";
  const GIST_FILENAME = "masareef-encrypted-vault.json";
  const GIST_DESC = "مصاريف — نسخة سحابية مشفّرة (لا تحذف)";

  let cloudPushTimer = null;

  function buildCloudBundle() {
    const accounts = getAccounts();
    const vaults = {};
    accounts.forEach((a) => {
      const v = safeStorage.getItem(VAULT_PREFIX + a.id);
      if (v) vaults[a.id] = v;
    });
    return {
      version: 1,
      updatedAt: Number(safeStorage.getItem(CLOUD_UPDATED_KEY)) || Date.now(),
      accounts,
      vaults
    };
  }

  async function ghApiFetch(url, token, options = {}) {
    const method = (options.method || "GET").toUpperCase();
    const finalUrl = method === "GET"
      ? `${url}${url.includes("?") ? "&" : "?"}_t=${Date.now()}`
      : url;
    const res = await fetch(finalUrl, {
      cache: "no-store",
      ...options,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        ...(options.headers || {})
      }
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`GitHub API ${res.status}: ${errText.slice(0, 120)}`);
    }
    return res.json();
  }

  async function findOrCreateCloudGist(token) {
    let gistId = safeStorage.getItem(CLOUD_GIST_ID_KEY);
    if (gistId) {
      try {
        const g = await ghApiFetch(`https://api.github.com/gists/${gistId}`, token);
        if (g && g.files && g.files[GIST_FILENAME]) return g;
      } catch {
        gistId = null;
      }
    }
    // Auto-discover existing secret gist across user's gists
    const list = await ghApiFetch("https://api.github.com/gists?per_page=50", token);
    const found = Array.isArray(list) ? list.find((g) => g.files && g.files[GIST_FILENAME]) : null;
    if (found) {
      safeStorage.setItem(CLOUD_GIST_ID_KEY, found.id);
      return ghApiFetch(`https://api.github.com/gists/${found.id}`, token);
    }
    return null;
  }

  async function pushToCloudGist(silent = true) {
    const token = safeStorage.getItem(CLOUD_TOKEN_KEY);
    if (!token) return false;
    try {
      const bundle = buildCloudBundle();
      const content = JSON.stringify(bundle);
      let gistId = safeStorage.getItem(CLOUD_GIST_ID_KEY);
      if (!gistId) {
        const existing = await findOrCreateCloudGist(token);
        if (existing) gistId = existing.id;
      }
      if (gistId) {
        await ghApiFetch(`https://api.github.com/gists/${gistId}`, token, {
          method: "PATCH",
          body: JSON.stringify({ files: { [GIST_FILENAME]: { content } } })
        });
      } else {
        const created = await ghApiFetch("https://api.github.com/gists", token, {
          method: "POST",
          body: JSON.stringify({
            description: GIST_DESC,
            public: false,
            files: { [GIST_FILENAME]: { content } }
          })
        });
        safeStorage.setItem(CLOUD_GIST_ID_KEY, created.id);
      }
      const now = new Date();
      safeStorage.setItem(
        CLOUD_LAST_SYNC_KEY,
        `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`
      );
      updateCloudSyncUI();
      if (!silent) showToast("تم رفع ومزامنة بياناتك المشفّرة بنجاح");
      return true;
    } catch {
      if (!silent) showToast("تعذر المزامنة مع GitHub — تأكد من صحة الرمز وصلاحية gist");
      return false;
    }
  }

  async function pullFromCloudGist(tokenOverride = null, silent = true) {
    const token = tokenOverride || safeStorage.getItem(CLOUD_TOKEN_KEY);
    if (!token) return { ok: false, updated: false };
    try {
      const gist = await findOrCreateCloudGist(token);
      if (!gist || !gist.files || !gist.files[GIST_FILENAME]) {
        return { ok: true, found: false, updated: false };
      }
      let rawContent = gist.files[GIST_FILENAME].content;
      if (gist.files[GIST_FILENAME].truncated && gist.files[GIST_FILENAME].raw_url) {
        const r = await fetch(gist.files[GIST_FILENAME].raw_url);
        rawContent = await r.text();
      }
      const remote = JSON.parse(rawContent);
      if (!remote || !Array.isArray(remote.accounts)) {
        return { ok: false, updated: false };
      }
      const localUpdated = Number(safeStorage.getItem(CLOUD_UPDATED_KEY)) || 0;
      const localAccounts = getAccounts();
      const shouldApplyRemote = !localAccounts.length || (remote.updatedAt || 0) >= localUpdated;

      if (shouldApplyRemote) {
        // Merge accounts (prefer remote versions)
        const accMap = new Map();
        localAccounts.forEach((a) => accMap.set(a.id, a));
        remote.accounts.forEach((a) => accMap.set(a.id, a));
        saveAccounts(Array.from(accMap.values()));

        if (remote.vaults && typeof remote.vaults === "object") {
          Object.entries(remote.vaults).forEach(([accId, encStr]) => {
            if (encStr) safeStorage.setItem(VAULT_PREFIX + accId, encStr);
          });
        }
        safeStorage.setItem(CLOUD_UPDATED_KEY, String(remote.updatedAt || Date.now()));

        // Reload active unlocked account if open
        if (activeAccount && activePin) {
          const updatedAcc = getAccounts().find((a) => a.id === activeAccount.id);
          if (updatedAcc) {
            activeAccount = updatedAcc;
            const raw = safeStorage.getItem(VAULT_PREFIX + activeAccount.id);
            state = await decryptVault(raw, activePin, activeAccount.salt);
            renderAll();
          }
        }
      }

      const now = new Date();
      safeStorage.setItem(
        CLOUD_LAST_SYNC_KEY,
        `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`
      );
      updateCloudSyncUI();
      if (!silent) showToast("تمت مزامنة أحدث البيانات من GitHub");
      return { ok: true, found: true, updated: shouldApplyRemote, count: remote.accounts.length };
    } catch {
      if (!silent) showToast("تعذر الاتصال بـ GitHub — تحقق من الرمز والإنترنت");
      return { ok: false, updated: false };
    }
  }

  let lastAutoPullAt = 0;

  function scheduleCloudPush() {
    if (!safeStorage.getItem(CLOUD_TOKEN_KEY)) return;
    clearTimeout(cloudPushTimer);
    cloudPushTimer = setTimeout(() => {
      pushToCloudGist(true);
    }, 600);
  }

  function autoPullIfVisible() {
    if (!safeStorage.getItem(CLOUD_TOKEN_KEY)) return;
    if (document.visibilityState !== "visible") return;
    const now = Date.now();
    if (now - lastAutoPullAt < 5000) return;
    lastAutoPullAt = now;
    pullFromCloudGist(null, true);
  }

  function updateCloudSyncUI() {
    const token = safeStorage.getItem(CLOUD_TOKEN_KEY);
    const lastSync = safeStorage.getItem(CLOUD_LAST_SYNC_KEY);
    if ($("cloudSyncStatus")) {
      $("cloudSyncStatus").textContent = token
        ? (lastSync ? `متصل • ${lastSync}` : "متصل")
        : "غير مربوط";
    }
    if ($("cloudTokenInput") && document.activeElement !== $("cloudTokenInput")) {
      $("cloudTokenInput").value = token ? "••••••••••••••••" : "";
    }
    if ($("btnTopSync")) $("btnTopSync").classList.toggle("hidden", !token);
    if ($("btnSyncNow")) $("btnSyncNow").classList.toggle("hidden", !token);
    if ($("btnDisconnectCloud")) $("btnDisconnectCloud").classList.toggle("hidden", !token);
    if ($("btnSaveCloudSync")) {
      $("btnSaveCloudSync").textContent = token ? "تحديث الرمز" : "ربط ومزامنة الآن";
    }
  }

  function saveState(syncCloud = true) {
    if (!activeAccount || !activePin) return;
    const acc = activeAccount;
    const pin = activePin;
    encryptVault(state, pin, acc.salt)
      .then((enc) => {
        safeStorage.setItem(VAULT_PREFIX + acc.id, enc);
        if (syncCloud) {
          safeStorage.setItem(CLOUD_UPDATED_KEY, String(Date.now()));
          scheduleCloudPush();
        }
      })
      .catch(() => {
        showToast("تعذر حفظ البيانات المشفرة");
      });
  }

  /* ========================================================================
     Theme & Navigation
     ======================================================================== */
  function initTheme() {
    const saved = safeStorage.getItem(THEME_KEY) || "light";
    document.documentElement.setAttribute("data-theme", saved);
    $("btnThemeToggle").addEventListener("click", () => {
      const cur = document.documentElement.getAttribute("data-theme");
      const next = cur === "dark" ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", next);
      safeStorage.setItem(THEME_KEY, next);
    });
  }

  function switchTab(tabName) {
    ui.activeTab = tabName;
    document.querySelectorAll(".app-view").forEach((v) => {
      v.classList.toggle("active", v.id === "view-" + tabName);
    });
    document.querySelectorAll(".nav-tab, .bottom-nav-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === tabName);
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
    renderAll();
  }

  function openModal(id) {
    $(id).classList.remove("hidden");
  }

  function closeModal(id) {
    $(id).classList.add("hidden");
  }

  /* ========================================================================
     Mizan Multi-User Encrypted Accounts Flow
     ======================================================================== */
  function showAuthPanel(panel) {
    $("authSelectPanel").classList.toggle("hidden", panel !== "select");
    $("authUnlockPanel").classList.toggle("hidden", panel !== "unlock");
    $("authCreatePanel").classList.toggle("hidden", panel !== "create");
    if ($("authCloudImportPanel")) {
      $("authCloudImportPanel").classList.toggle("hidden", panel !== "cloud");
    }
  }

  function renderAuthAccountsList() {
    const list = getAccounts();
    const container = $("authAccountsList");
    if (!list.length) {
      container.innerHTML = `<div style="padding:14px;border-radius:14px;background:rgba(255,255,255,0.06);border:1px dashed rgba(255,255,255,0.22);text-align:center;font-size:0.84rem;color:rgba(255,255,255,0.8)">لا توجد حسابات بعد — أنشئ حسابك الشخصي الأول للبدء</div>`;
      return;
    }
    container.innerHTML = list
      .map(
        (acc) => `
        <button type="button" class="mizan-account-row" data-select-account="${acc.id}">
          <div class="mizan-account-left">
            <div class="mizan-avatar">${escapeHtml(getInitial(acc.name))}</div>
            <div>
              <div class="mizan-account-name">${escapeHtml(acc.name)}</div>
              <div class="mizan-account-meta">حساب خاص مشفّر • افتح بالرقم السري</div>
            </div>
          </div>
          <span class="mizan-account-chevron">‹</span>
        </button>`
      )
      .join("");
  }

  function lockToAccountSelector() {
    activeAccount = null;
    activePin = null;
    state = defaultState();
    renderAuthAccountsList();
    showAuthPanel("select");
    $("mizanAuthScreen").classList.remove("hidden");
  }

  function updateActiveUserUI() {
    if (!activeAccount) return;
    $("activeUserName").textContent = activeAccount.name;
    $("activeUserAvatar").textContent = getInitial(activeAccount.name);
    updateLockUI();
  }

  function initLock() {
    let pinBuffer = "";

    function getTargetPinLength() {
      return (pendingUnlockAccount && pendingUnlockAccount.pinLength) || 4;
    }

    function renderPinDotsDOM() {
      const len = getTargetPinLength();
      $("pinDots").innerHTML = Array.from({ length: len }, () => '<span class="pin-dot"></span>').join("");
    }

    function updatePinDots() {
      const dots = document.querySelectorAll("#pinDots .pin-dot");
      dots.forEach((d, idx) => d.classList.toggle("filled", idx < pinBuffer.length));
    }

    function resetPinPad(clearError = true) {
      pinBuffer = "";
      renderPinDotsDOM();
      updatePinDots();
      if (clearError) $("unlockError").classList.add("hidden");
    }

    async function verifyPinBuffer() {
      if (!pendingUnlockAccount) return;
      const entered = pinBuffer;
      const hash = await hashPin(entered, pendingUnlockAccount.salt);
      if (hash !== pendingUnlockAccount.passHash) {
        $("unlockError").classList.remove("hidden");
        const dotsEl = $("pinDots");
        dotsEl.classList.remove("shake");
        void dotsEl.offsetWidth;
        dotsEl.classList.add("shake");
        setTimeout(() => resetPinPad(false), 380);
        return;
      }
      try {
        const raw = safeStorage.getItem(VAULT_PREFIX + pendingUnlockAccount.id);
        state = await decryptVault(raw, entered, pendingUnlockAccount.salt);
        activeAccount = pendingUnlockAccount;
        activePin = entered;
        resetPinPad(true);
        $("mizanAuthScreen").classList.add("hidden");
        updateActiveUserUI();
        renderAll();
        showToast(`مرحبًا بعودتك، ${activeAccount.name}`);
        if (safeStorage.getItem(CLOUD_TOKEN_KEY)) {
          pullFromCloudGist(null, true).then((r) => {
            if (r && r.updated) showToast("تمت مزامنة أحدث البيانات من السحابة");
          });
        }
      } catch {
        $("unlockError").classList.remove("hidden");
        setTimeout(() => resetPinPad(false), 380);
      }
    }

    function pushPinDigit(digit) {
      const targetLen = getTargetPinLength();
      if (pinBuffer.length >= targetLen) return;
      $("unlockError").classList.add("hidden");
      pinBuffer += digit;
      updatePinDots();
      if (pinBuffer.length === targetLen) {
        setTimeout(verifyPinBuffer, 90);
      }
    }

    renderAuthAccountsList();
    showAuthPanel("select");
    $("mizanAuthScreen").classList.remove("hidden");

    // Auto-pull latest account list silently if token already saved
    if (safeStorage.getItem(CLOUD_TOKEN_KEY)) {
      pullFromCloudGist(null, true).then(() => renderAuthAccountsList());
    }

    if ($("btnShowCloudImport")) {
      $("btnShowCloudImport").addEventListener("click", () => {
        $("cloudImportForm").reset();
        $("cloudImportError").classList.add("hidden");
        showAuthPanel("cloud");
        setTimeout(() => $("cloudImportToken").focus(), 60);
      });
    }
    if ($("btnBackToAccountsFromCloud")) {
      $("btnBackToAccountsFromCloud").addEventListener("click", () => showAuthPanel("select"));
    }
    if ($("cloudImportForm")) {
      $("cloudImportForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const errEl = $("cloudImportError");
        errEl.classList.add("hidden");
        const token = $("cloudImportToken").value.trim();
        if (!token) {
          errEl.textContent = "يرجى إدخال رمز GitHub الشخصي";
          errEl.classList.remove("hidden");
          return;
        }
        const btn = $("btnSubmitCloudImport");
        btn.disabled = true;
        btn.textContent = "جاري جلب الحسابات...";
        const res = await pullFromCloudGist(token, true);
        btn.disabled = false;
        btn.textContent = "جلب الحسابات المشفّرة";

        if (!res.ok) {
          errEl.textContent = "تعذر الاتصال بـ GitHub — تأكد من صحة الرمز وصلاحية gist";
          errEl.classList.remove("hidden");
          return;
        }
        safeStorage.setItem(CLOUD_TOKEN_KEY, token);
        if (!res.found) {
          errEl.textContent = "تم التحقق من الرمز، لكن لا توجد نسخة محفوظة بعد. اربط المزامنة من جهازك الأول أولاً.";
          errEl.classList.remove("hidden");
          return;
        }
        renderAuthAccountsList();
        showAuthPanel("select");
        showToast(`تم جلب ${res.count} حساب مشفّر — اختر حسابك وأدخل الرقم السري`);
      });
    }

    $("authAccountsList").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-select-account]");
      if (!btn) return;
      const acc = getAccounts().find((a) => a.id === btn.dataset.selectAccount);
      if (!acc) return;
      pendingUnlockAccount = acc;
      $("unlockAccountName").textContent = acc.name;
      if ($("unlockAccountNameSub")) $("unlockAccountNameSub").textContent = acc.name;
      resetPinPad(true);
      showAuthPanel("unlock");
    });

    $("pinKeypad").addEventListener("click", (e) => {
      const digitBtn = e.target.closest("[data-pin-digit]");
      if (digitBtn) {
        pushPinDigit(digitBtn.dataset.pinDigit);
        return;
      }
      const actBtn = e.target.closest("[data-pin-action]");
      if (actBtn) {
        if (actBtn.dataset.pinAction === "clear") {
          resetPinPad(true);
        } else if (actBtn.dataset.pinAction === "backspace") {
          pinBuffer = pinBuffer.slice(0, -1);
          updatePinDots();
        }
      }
    });

    document.addEventListener("keydown", (e) => {
      if ($("mizanAuthScreen").classList.contains("hidden")) return;
      if ($("authUnlockPanel").classList.contains("hidden")) return;
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        pushPinDigit(e.key);
      } else if (e.key === "Backspace") {
        e.preventDefault();
        pinBuffer = pinBuffer.slice(0, -1);
        updatePinDots();
      } else if (e.key === "Escape") {
        pendingUnlockAccount = null;
        resetPinPad(true);
        showAuthPanel("select");
      }
    });

    $("btnShowCreateAccount").addEventListener("click", () => {
      $("createAccountForm").reset();
      $("createAccountError").classList.add("hidden");
      showAuthPanel("create");
      setTimeout(() => $("newAccountName").focus(), 60);
    });

    $("btnBackToAccountsFromUnlock").addEventListener("click", () => {
      pendingUnlockAccount = null;
      resetPinPad(true);
      showAuthPanel("select");
    });

    $("btnBackToAccountsFromCreate").addEventListener("click", () => {
      showAuthPanel("select");
    });

    $("createAccountForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const errEl = $("createAccountError");
      errEl.classList.add("hidden");
      const name = $("newAccountName").value.trim();
      const pin = $("newAccountPin").value.trim();
      const conf = $("newAccountPinConfirm").value.trim();

      if (!name) {
        errEl.textContent = "يرجى إدخال اسم الحساب";
        errEl.classList.remove("hidden");
        return;
      }
      if (!/^[0-9]{4,6}$/.test(pin)) {
        errEl.textContent = "يجب أن يتكون الرقم السري من 4 إلى 6 أرقام فقط";
        errEl.classList.remove("hidden");
        return;
      }
      if (pin !== conf) {
        errEl.textContent = "الرقمان السريان غير متطابقين";
        errEl.classList.remove("hidden");
        return;
      }

      const salt = uid() + "_" + uid();
      const passHash = await hashPin(pin, salt);
      const newAcc = { id: uid(), name, salt, passHash, pinLength: pin.length, createdAt: todayISO };
      const accounts = getAccounts();
      accounts.push(newAcc);
      saveAccounts(accounts);

      activeAccount = newAcc;
      activePin = pin;
      state = defaultState();
      const enc = await encryptVault(state, pin, salt);
      safeStorage.setItem(VAULT_PREFIX + newAcc.id, enc);
      safeStorage.setItem(CLOUD_UPDATED_KEY, String(Date.now()));
      scheduleCloudPush();

      $("mizanAuthScreen").classList.add("hidden");
      updateActiveUserUI();
      renderAll();
      showToast(`مرحبًا بك يا ${name} في مصاريف`);
    });

    $("btnLockNow").addEventListener("click", lockToAccountSelector);
    $("btnSwitchAccount").addEventListener("click", lockToAccountSelector);

    $("passwordForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!activeAccount) return;
      const errEl = $("passFormError");
      errEl.classList.add("hidden");
      const curVal = $("currentPassInput").value.trim();
      const newVal = $("newPassInput").value.trim();
      const confVal = $("confirmPassInput").value.trim();

      if ((await hashPin(curVal, activeAccount.salt)) !== activeAccount.passHash) {
        errEl.textContent = "الرقم السري الحالي غير صحيح";
        errEl.classList.remove("hidden");
        return;
      }
      if (!/^[0-9]{4,6}$/.test(newVal)) {
        errEl.textContent = "يجب أن يتكون الرقم السري الجديد من 4 إلى 6 أرقام فقط";
        errEl.classList.remove("hidden");
        return;
      }
      if (newVal !== confVal) {
        errEl.textContent = "الرقمان السريان غير متطابقين";
        errEl.classList.remove("hidden");
        return;
      }

      const newHash = await hashPin(newVal, activeAccount.salt);
      const accounts = getAccounts().map((a) =>
        a.id === activeAccount.id ? { ...a, passHash: newHash, pinLength: newVal.length } : a
      );
      saveAccounts(accounts);
      activeAccount.passHash = newHash;
      activeAccount.pinLength = newVal.length;
      activePin = newVal;
      const enc = await encryptVault(state, newVal, activeAccount.salt);
      safeStorage.setItem(VAULT_PREFIX + activeAccount.id, enc);
      safeStorage.setItem(CLOUD_UPDATED_KEY, String(Date.now()));
      scheduleCloudPush();
      $("passwordForm").reset();
      updateLockUI();
      showToast("تم تغيير الرقم السري وإعادة تشفير بيانات حسابك");
    });

    $("btnRemovePass").addEventListener("click", () => {
      if (!activeAccount) return;
      if (!confirm(`هل أنت متأكد من حذف حساب «${activeAccount.name}» وجميع بياناته المشفرة من هذا الجهاز؟`)) return;
      safeStorage.removeItem(VAULT_PREFIX + activeAccount.id);
      const rest = getAccounts().filter((a) => a.id !== activeAccount.id);
      saveAccounts(rest);
      closeModal("settingsModal");
      lockToAccountSelector();
      showToast("تم حذف الحساب من الجهاز");
    });
  }

  function updateLockUI() {
    $("passStatusBadge").textContent = activeAccount ? `مشفّر (${activeAccount.name})` : "مشفّر";
    $("currentPassWrap").classList.remove("hidden");
    $("btnRemovePass").classList.remove("hidden");
    $("btnRemovePass").textContent = "حذف هذا الحساب";
    $("btnSavePass").textContent = "تغيير الرقم السري";
  }

  /* ========================================================================
     Calculations — Banks & Expenses
     ======================================================================== */
  function getBankById(id) {
    return state.banks.find((b) => b.id === id) || state.banks[0];
  }

  function getCategoryById(id) {
    return EXPENSE_CATEGORIES.find((c) => c.id === id) || EXPENSE_CATEGORIES[EXPENSE_CATEGORIES.length - 1];
  }

  function getBankCurrentBalance(bankId) {
    const bank = getBankById(bankId);
    let bal = Number(bank.opening) || 0;
    state.deposits.forEach((d) => {
      if (d.bankId === bankId) bal += Number(d.amount) || 0;
    });
    state.expenses.forEach((ex) => {
      if (ex.bankId === bankId) bal -= Number(ex.amount) || 0;
    });
    state.loans.forEach((ln) => {
      if (ln.bankId === bankId && !ln.settled) {
        const amt = Number(ln.amount) || 0;
        if (ln.type === "lent") bal -= amt;
        else bal += amt;
      }
    });
    return bal;
  }

  function getExpensesForMonth(year, month) {
    const prefix = `${year}-${String(month + 1).padStart(2, "0")}`;
    return state.expenses.filter((e) => (e.date || "").startsWith(prefix));
  }

  function getDepositsForMonth(year, month) {
    const prefix = `${year}-${String(month + 1).padStart(2, "0")}`;
    return state.deposits.filter((d) => (d.date || "").startsWith(prefix));
  }

  /* ========================================================================
     Calculations — Gold
     ======================================================================== */
  function getGoldPrices() {
    const ounce = Number(state.gold.ounceUsd) || 0;
    const usdEgp = Number(state.gold.usdEgp) || 0;
    const usdSar = Number(state.gold.usdSar) || 0;
    const g24Usd = ounce / 31.1034768;
    return {
      24: { usd: g24Usd, egp: g24Usd * usdEgp, sar: g24Usd * usdSar },
      21: { usd: g24Usd * (21 / 24), egp: g24Usd * (21 / 24) * usdEgp, sar: g24Usd * (21 / 24) * usdSar },
      18: { usd: g24Usd * (18 / 24), egp: g24Usd * (18 / 24) * usdEgp, sar: g24Usd * (18 / 24) * usdSar }
    };
  }

  function getGoldSummary() {
    const prices = getGoldPrices();
    const usdEgp = Number(state.gold.usdEgp) || 0;
    const usdSar = Number(state.gold.usdSar) || 3.75;
    let totalEgp = 0, totalSar = 0, totalUsd = 0, totalGrams = 0;
    let g24 = 0, g21 = 0, g18 = 0;
    let totalProfitEgp = 0, totalProfitSar = 0, totalLossEgp = 0, totalLossSar = 0;
    let zakatEligible24Grams = 0, zakatDueEgp = 0, zakatDueSar = 0, zakatCount = 0;
    const nowMs = Date.now();

    state.gold.entries.forEach((item) => {
      const k = Number(item.karat) || 21;
      const grams = Number(item.grams) || 0;
      const p = prices[k] || prices[21];
      const valEgp = grams * p.egp;
      const valSar = grams * p.sar;
      const valUsd = grams * p.usd;

      totalEgp += valEgp;
      totalSar += valSar;
      totalUsd += valUsd;
      totalGrams += grams;
      if (k === 24) g24 += grams;
      else if (k === 21) g21 += grams;
      else g18 += grams;

      if (item.paidAmount > 0) {
        let paidEgp = 0, paidSar = 0;
        if (item.paidCurrency === "SAR") {
          paidSar = Number(item.paidAmount) || 0;
          paidEgp = usdSar > 0 ? paidSar * (usdEgp / usdSar) : 0;
        } else {
          paidEgp = Number(item.paidAmount) || 0;
          paidSar = usdEgp > 0 ? paidEgp * (usdSar / usdEgp) : 0;
        }
        const diffEgp = valEgp - paidEgp;
        const diffSar = valSar - paidSar;
        const isProfit = item.paidCurrency === "SAR" ? diffSar >= 0 : diffEgp >= 0;
        if (isProfit) {
          totalProfitEgp += Math.max(0, diffEgp);
          totalProfitSar += Math.max(0, diffSar);
        } else {
          totalLossEgp += Math.abs(diffEgp);
          totalLossSar += Math.abs(diffSar);
        }
      }

      if (item.buyDate) {
        const diffDays = (nowMs - new Date(item.buyDate).getTime()) / (1000 * 60 * 60 * 24);
        if (diffDays >= 354) {
          zakatCount++;
          zakatEligible24Grams += grams * (k / 24);
          zakatDueEgp += valEgp * 0.025;
          zakatDueSar += valSar * 0.025;
        }
      }
    });

    return {
      prices, totalEgp, totalSar, totalUsd, totalGrams,
      g24, g21, g18,
      totalProfitEgp, totalProfitSar, totalLossEgp, totalLossSar,
      zakatCount, zakatEligible24Grams,
      nisabReached: zakatEligible24Grams >= 85,
      zakatDueEgp, zakatDueSar
    };
  }

  /* ========================================================================
     Calculations — Zakat
     ======================================================================== */
  function getZakatSummary() {
    const allTotal = state.zakat.expenses.reduce((s, e) => s + (Number(e.amount) || 0), 0);
    const target = Number(state.zakat.annualTarget) || 0;
    const remaining = Math.max(0, target - allTotal);
    const pct = target > 0 ? Math.min(100, Math.round((allTotal / target) * 100)) : 0;
    const prefix = `${ui.zakYear}-${String(ui.zakMonth + 1).padStart(2, "0")}`;
    const monthItems = state.zakat.expenses.filter((e) => (e.date || "").startsWith(prefix));
    const monthTotal = monthItems.reduce((s, e) => s + (Number(e.amount) || 0), 0);
    return { allTotal, target, remaining, pct, monthItems, monthTotal };
  }

  /* ========================================================================
     Render: Home Overview
     ======================================================================== */
  function renderHome() {
    $("homeDateBadge").textContent = `${today.getDate()} ${ARABIC_MONTHS[today.getMonth()]} ${today.getFullYear()}`;

    let bankSar = 0, bankEgp = 0;
    state.banks.forEach((b) => {
      const bal = getBankCurrentBalance(b.id);
      if (b.currency === "SAR") bankSar += bal;
      else bankEgp += bal;
    });

    const monthExps = getExpensesForMonth(ui.expYear, ui.expMonth);
    let expSar = 0, expEgp = 0;
    monthExps.forEach((e) => {
      const b = getBankById(e.bankId);
      if (b.currency === "SAR") expSar += Number(e.amount) || 0;
      else expEgp += Number(e.amount) || 0;
    });

    const gold = getGoldSummary();
    const zak = getZakatSummary();
    const activeLoansCount = state.loans.filter((l) => !l.settled).length;

    $("homeNetSar").textContent = fmtNum(bankSar + gold.totalSar);
    $("homeNetEgp").textContent = fmtNum(bankEgp + gold.totalEgp);
    $("homeGoldGrams").textContent = fmtNum(gold.totalGrams, 2);
    $("homeZakatRem").textContent = fmtInt(zak.remaining);
    $("homeActiveLoans").textContent = activeLoansCount;

    $("ovBankSar").textContent = `${fmtNum(bankSar)} ر.س`;
    $("ovBankEgp").textContent = `${fmtNum(bankEgp)} ج.م`;
    $("ovExpSar").textContent = `${fmtNum(expSar)} ر.س`;
    $("ovExpEgp").textContent = `${fmtNum(expEgp)} ج.م`;

    $("ovGoldEgp").textContent = `${fmtNum(gold.totalEgp)} ج.م`;
    $("ovGoldSar").textContent = `${fmtNum(gold.totalSar)} ر.س`;
    $("ovGold21").textContent = `${fmtNum(gold.prices[21].egp)} ج.م`;
    $("ovGoldWeight").textContent = `${fmtNum(gold.totalGrams, 2)} جم`;

    $("ovZakatTarget").textContent = `${fmtInt(zak.target)} ج.م`;
    $("ovZakatSpent").textContent = `${fmtInt(zak.allTotal)} ج.م`;
    $("ovZakatRem").textContent = `${fmtInt(zak.remaining)} ج.م`;
    $("ovZakatPct").textContent = `${zak.pct}%`;

    // Live FX Rates (EGP vs SAR & USD)
    const usdEgp = Number(state.gold.usdEgp) || 0;
    const usdSar = Number(state.gold.usdSar) || 3.75;
    const sarEgp = usdSar > 0 ? usdEgp / usdSar : 0;
    if ($("homeRateUsdEgp")) $("homeRateUsdEgp").textContent = fmtNum(usdEgp, 2);
    if ($("homeRateSarEgp")) $("homeRateSarEgp").textContent = fmtNum(sarEgp, 2);
    if ($("homeFxTime")) {
      $("homeFxTime").textContent = state.gold.lastUpdated ? `تحديث: ${state.gold.lastUpdated}` : "تحديث تلقائي";
    }

    // Unified alerts (Gold Zakat only)
    const alerts = [];
    if (gold.zakatCount > 0) {
      alerts.push({
        cls: "gold-alert",
        title: `زكاة الذهب مستحقة على ${gold.zakatCount} قطعة`,
        msg: `القيمة التقديرية (2.5%): ${fmtNum(gold.zakatDueEgp)} ج.م (${fmtNum(gold.zakatDueSar)} ر.س)`,
        tab: "gold"
      });
    }
    const homeAlertsEl = $("homeAlertsContainer");
    if (alerts.length) {
      homeAlertsEl.classList.remove("hidden");
      homeAlertsEl.innerHTML = alerts
        .map(
          (a) => `
          <div class="alert-banner ${a.cls}">
            <div class="alert-body">
              <strong>${escapeHtml(a.title)}</strong>
              <p>${escapeHtml(a.msg)}</p>
            </div>
            <button type="button" class="btn btn-secondary btn-sm" data-jump-tab="${a.tab}">عرض التفاصيل</button>
          </div>`
        )
        .join("");
    } else {
      homeAlertsEl.classList.add("hidden");
      homeAlertsEl.innerHTML = "";
    }
  }

  /* ========================================================================
     Render: Expenses (مصاريفي)
     ======================================================================== */
  function renderExpenses() {
    $("expMonthLabel").textContent = `${ARABIC_MONTHS[ui.expMonth]} ${ui.expYear}`;

    const monthExps = getExpensesForMonth(ui.expYear, ui.expMonth);
    const monthDeps = getDepositsForMonth(ui.expYear, ui.expMonth);

    // Bank Cards (Clean & Simple — No Budgets)
    $("banksGrid").innerHTML = state.banks
      .map((b) => {
        const bal = getBankCurrentBalance(b.id);
        const spent = monthExps.filter((e) => e.bankId === b.id).reduce((s, e) => s + (Number(e.amount) || 0), 0);
        return `
          <article class="bank-card">
            <div class="bank-card-top">
              <span class="bank-name"><i class="bank-dot" style="background:${b.color}"></i>${escapeHtml(b.name)}</span>
              <span class="bank-currency-pill">${b.unit}</span>
            </div>
            <div class="bank-balance">${fmtNum(bal)} <small>${b.unit}</small></div>
            <div class="bank-meta">
              <span>صُرف هذا الشهر: ${fmtNum(spent)} ${b.unit}</span>
            </div>
          </article>`;
      })
      .join("");

    const expAlertsEl = $("expAlertsContainer");
    if (expAlertsEl) {
      expAlertsEl.classList.add("hidden");
      expAlertsEl.innerHTML = "";
    }

    // Bank Picker & Category Picker in Quick Form
    $("expBankPicker").innerHTML = state.banks
      .map(
        (b) => `<button type="button" class="chip-btn ${ui.expSelectedBank === b.id ? "active" : ""}" data-exp-bank="${b.id}">${escapeHtml(b.name)}</button>`
      )
      .join("");
    $("expCurrencySuffix").textContent = getBankById(ui.expSelectedBank).unit;

    $("expCatPicker").innerHTML = EXPENSE_CATEGORIES.map(
      (c) => `<button type="button" class="chip-btn ${ui.expSelectedCat === c.id ? "active" : ""}" data-exp-cat="${c.id}">${escapeHtml(c.name)}</button>`
    ).join("");

    // Monthly Summary Totals
    const heroCatSel = $("expHeroCatFilter");
    if (heroCatSel) {
      const currentVal = heroCatSel.value || "all";
      const expectedCount = EXPENSE_CATEGORIES.length + 1;
      if (heroCatSel.options.length !== expectedCount) {
        heroCatSel.innerHTML =
          `<option value="all">كل الأقسام</option>` +
          EXPENSE_CATEGORIES.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join("");
        heroCatSel.value = currentVal;
      }
    }
    const selectedHeroCat = heroCatSel ? heroCatSel.value : "all";
    const summaryExps = selectedHeroCat === "all"
      ? monthExps
      : monthExps.filter((e) => e.category === selectedHeroCat);

    let totalSar = 0, totalEgp = 0;
    const catCounts = {}, bankCounts = {};
    summaryExps.forEach((e) => {
      const b = getBankById(e.bankId);
      if (b.currency === "SAR") totalSar += Number(e.amount) || 0;
      else totalEgp += Number(e.amount) || 0;
    });
    monthExps.forEach((e) => {
      catCounts[e.category] = (catCounts[e.category] || 0) + 1;
      bankCounts[e.bankId] = (bankCounts[e.bankId] || 0) + 1;
    });

    $("expMonthCountBadge").textContent = `${summaryExps.length} مصروف`;
    $("expTotalSar").textContent = fmtNum(totalSar);
    $("expTotalEgp").textContent = fmtNum(totalEgp);

    const topCatId = Object.keys(catCounts).sort((a, b) => catCounts[b] - catCounts[a])[0];
    const topBankId = Object.keys(bankCounts).sort((a, b) => bankCounts[b] - bankCounts[a])[0];
    $("expTopCat").textContent = topCatId ? getCategoryById(topCatId).name : "—";
    $("expTopBank").textContent = topBankId ? getBankById(topBankId).name : "—";

    // Loans List
    if (!state.loans.length) {
      $("loansList").innerHTML = `<div class="empty-state">لا توجد سلف مسجلة حاليًا.</div>`;
    } else {
      $("loansList").innerHTML = state.loans
        .map((ln) => {
          const b = getBankById(ln.bankId);
          const typeLabel = ln.type === "lent" ? "لك عند غيرك" : "عليك لغيرك";
          return `
            <div class="entry-item">
              <div class="entry-main">
                <div class="entry-badge-icon ${ln.settled ? "" : ln.type === "lent" ? "teal" : "danger"}">${ln.settled ? "✓" : "⇄"}</div>
                <div class="entry-info">
                  <div class="entry-title">
                    <span>${escapeHtml(ln.note)}</span>
                    <span class="mini-pill ${ln.settled ? "profit" : ""}">${ln.settled ? "تم السداد" : typeLabel}</span>
                  </div>
                  <div class="entry-meta">
                    <span>${escapeHtml(b.name)}</span>
                    <span>${formatDateTimeAr(ln.date, ln.time)}</span>
                  </div>
                </div>
              </div>
              <div class="entry-right">
                <span class="entry-amount">${fmtNum(ln.amount)} ${b.unit}</span>
                <div class="entry-actions">
                  <button type="button" class="text-link" data-toggle-loan="${ln.id}">${ln.settled ? "إعادة كقائمة" : "تم السداد"}</button>
                  <button type="button" class="text-link danger" data-del-loan="${ln.id}">حذف</button>
                </div>
              </div>
            </div>`;
        })
        .join("");
    }

    // Ledger Filters
    $("expBankFilters").innerHTML =
      `<button type="button" class="chip-btn ${ui.expFilterBank === "all" ? "active" : ""}" data-fbank="all">كل الحسابات</button>` +
      state.banks
        .map(
          (b) => `<button type="button" class="chip-btn ${ui.expFilterBank === b.id ? "active" : ""}" data-fbank="${b.id}">${escapeHtml(b.name)}</button>`
        )
        .join("");

    if (ui.expLedgerTab === "expenses") {
      $("expCatFilters").classList.remove("hidden");
      $("expCatFilters").innerHTML =
        `<button type="button" class="chip-btn ${ui.expFilterCat === "all" ? "active" : ""}" data-fcat="all">كل الفئات</button>` +
        EXPENSE_CATEGORIES.map(
          (c) => `<button type="button" class="chip-btn ${ui.expFilterCat === c.id ? "active" : ""}" data-fcat="${c.id}">${escapeHtml(c.name)}</button>`
        ).join("");
    } else {
      $("expCatFilters").classList.add("hidden");
    }

    // Ledger List
    const q = ($("expSearch").value || "").trim().toLowerCase();
    const sortVal = $("expSort").value;
    let items = ui.expLedgerTab === "expenses" ? [...monthExps] : [...monthDeps];

    if (ui.expFilterBank !== "all") items = items.filter((i) => i.bankId === ui.expFilterBank);
    if (ui.expLedgerTab === "expenses" && ui.expFilterCat !== "all") {
      items = items.filter((i) => i.category === ui.expFilterCat);
    }
    if (q) {
      items = items.filter((i) => (i.note || "").toLowerCase().includes(q) || (i.source || "").toLowerCase().includes(q));
    }

    items.sort((a, b) => {
      if (sortVal === "date-asc") return (a.date || "").localeCompare(b.date || "");
      if (sortVal === "amount-desc") return (b.amount || 0) - (a.amount || 0);
      if (sortVal === "amount-asc") return (a.amount || 0) - (b.amount || 0);
      return (b.date || "").localeCompare(a.date || "");
    });

    if (!items.length) {
      $("expLedgerList").innerHTML = `<div class="empty-state">لا توجد سجلات مطابقة في هذا الشهر.</div>`;
    } else if (ui.expLedgerTab === "expenses") {
      $("expLedgerList").innerHTML = items
        .map((ex) => {
          const b = getBankById(ex.bankId);
          const c = getCategoryById(ex.category);
          return `
            <div class="entry-item">
              <div class="entry-main">
                <div class="entry-badge-icon" style="background:${c.color}20;color:${c.color}">●</div>
                <div class="entry-info">
                  <div class="entry-title">
                    <span>${escapeHtml(ex.note || c.name)}</span>
                    <span class="mini-pill">${escapeHtml(c.name)}</span>
                  </div>
                  <div class="entry-meta">
                    <span>${escapeHtml(b.name)}</span>
                    <span>${formatDateTimeAr(ex.date, ex.time)}</span>
                  </div>
                </div>
              </div>
              <div class="entry-right">
                <span class="entry-amount negative">- ${fmtNum(ex.amount)} ${b.unit}</span>
                <div class="entry-actions">
                  <button type="button" class="text-link" data-edit-exp="${ex.id}">تعديل</button>
                  <button type="button" class="text-link danger" data-del-exp="${ex.id}">حذف</button>
                </div>
              </div>
            </div>`;
        })
        .join("");
    } else {
      $("expLedgerList").innerHTML = items
        .map((dp) => {
          const b = getBankById(dp.bankId);
          return `
            <div class="entry-item">
              <div class="entry-main">
                <div class="entry-badge-icon teal">+</div>
                <div class="entry-info">
                  <div class="entry-title">
                    <span>${escapeHtml(dp.note || dp.source)}</span>
                    <span class="mini-pill">${escapeHtml(dp.source)}</span>
                  </div>
                  <div class="entry-meta">
                    <span>${escapeHtml(b.name)}</span>
                    <span>${formatDateTimeAr(dp.date, dp.time)}</span>
                  </div>
                </div>
              </div>
              <div class="entry-right">
                <span class="entry-amount positive">+ ${fmtNum(dp.amount)} ${b.unit}</span>
                <div class="entry-actions">
                  <button type="button" class="text-link danger" data-del-dep="${dp.id}">حذف</button>
                </div>
              </div>
            </div>`;
        })
        .join("");
    }
  }

  /* ========================================================================
     Render: Gold (الذهب)
     ======================================================================== */
  function renderGold() {
    const g = getGoldSummary();

    $("inputOunceUsd").value = state.gold.ounceUsd;
    $("goldUpdatedBadge").textContent = state.gold.lastUpdated ? `آخر تحديث: ${state.gold.lastUpdated}` : "أسعار قابلة للتعديل المباشر";

    if ($("goldTotalProfitEgp")) $("goldTotalProfitEgp").textContent = `${g.totalProfitEgp > 0 ? "+" : ""}${fmtNum(g.totalProfitEgp)} ج.م`;
    if ($("goldTotalProfitSar")) $("goldTotalProfitSar").textContent = `${g.totalProfitSar > 0 ? "+" : ""}${fmtNum(g.totalProfitSar)} ر.س`;
    if ($("goldTotalLossEgp")) $("goldTotalLossEgp").textContent = `${g.totalLossEgp > 0 ? "-" : ""}${fmtNum(g.totalLossEgp)} ج.م`;
    if ($("goldTotalLossSar")) $("goldTotalLossSar").textContent = `${g.totalLossSar > 0 ? "-" : ""}${fmtNum(g.totalLossSar)} ر.س`;

    $("goldTotalEgp").textContent = fmtNum(g.totalEgp);
    $("goldTotalSar").textContent = fmtNum(g.totalSar);
    $("goldTotalUsd").textContent = `$${fmtNum(g.totalUsd)}`;
    $("goldTotalGrams").textContent = fmtNum(g.totalGrams, 2);
    $("goldTotalCount").textContent = state.gold.entries.length;

    $("goldG24").textContent = fmtNum(g.g24, 1);
    $("goldG21").textContent = fmtNum(g.g21, 1);
    $("goldG18").textContent = fmtNum(g.g18, 1);
    const tg = g.totalGrams || 1;
    $("goldBar24").style.width = `${(g.g24 / tg) * 100}%`;
    $("goldBar21").style.width = `${(g.g21 / tg) * 100}%`;
    $("goldBar18").style.width = `${(g.g18 / tg) * 100}%`;

    // Karat Cards
    [24, 21, 18].forEach((k) => {
      $(`price${k}Egp`).textContent = fmtNum(g.prices[k].egp);
      $(`price${k}Sar`).textContent = fmtNum(g.prices[k].sar);
    });

    // Zakat Banner
    const zb = $("goldZakatBanner");
    if (g.zakatCount > 0) {
      zb.classList.remove("hidden");
      $("goldZakatSummary").textContent = `${g.zakatCount} قطعة مرّ عليها حول كامل`;
      $("goldZakatNisab").textContent = g.nisabReached
        ? `الوزن المكافئ لعيار 24 هو ${fmtNum(g.zakatEligible24Grams, 1)} جم (بلغ النصاب 85 جم).`
        : `الوزن المكافئ لعيار 24 هو ${fmtNum(g.zakatEligible24Grams, 1)} جم (أقل من نصاب 85 جم منفردًا، تُضم لبقية أموالك).`;
      $("goldZakatAmounts").textContent = `${fmtNum(g.zakatDueEgp)} ج.م • ${fmtNum(g.zakatDueSar)} ر.س`;
    } else {
      zb.classList.add("hidden");
    }

    updateGoldPreview();

    // Holdings List
    let entries = [...state.gold.entries];
    if (ui.goldFilter !== "all") {
      entries = entries.filter((e) => String(e.karat) === String(ui.goldFilter));
    }

    if (!entries.length) {
      $("goldEntriesList").innerHTML = `<div class="empty-state">لا توجد قطع ذهب مسجلة بعد. أضف أول قطعة من النموذج.</div>`;
    } else {
      const nowMs = Date.now();
      $("goldEntriesList").innerHTML = entries
        .map((item) => {
          const p = g.prices[item.karat] || g.prices[21];
          const curEgp = item.grams * p.egp;
          const curSar = item.grams * p.sar;

          let profitHtml = "";
          if (item.paidAmount > 0) {
            const curInPaid = item.paidCurrency === "SAR" ? curSar : curEgp;
            const diff = curInPaid - item.paidAmount;
            const pct = ((diff / item.paidAmount) * 100).toFixed(1);
            const u = item.paidCurrency === "SAR" ? "ر.س" : "ج.م";
            profitHtml = `<span class="mini-pill ${diff >= 0 ? "profit" : "loss"}">${diff >= 0 ? "+" : ""}${fmtNum(diff)} ${u} (${pct}%)</span>`;
          }

          let zakatHtml = "";
          if (item.buyDate) {
            const days = (nowMs - new Date(item.buyDate).getTime()) / (1000 * 60 * 60 * 24);
            if (days >= 354) zakatHtml = `<span class="mini-pill zakat">حال عليها الحول</span>`;
          }

          return `
            <div class="entry-item">
              <div class="entry-main">
                <div class="entry-badge-icon gold">${item.karat}K</div>
                <div class="entry-info">
                  <div class="entry-title">
                    <span>${escapeHtml(item.work || "ذهب")} — ${fmtNum(item.grams, 2)} جم</span>
                    ${profitHtml}
                    ${zakatHtml}
                  </div>
                  <div class="entry-meta">
                    <span>${item.buyDate ? "شراء: " + formatDateTimeAr(item.buyDate, item.time) : (item.time ? "الوقت: " + item.time : "بدون تاريخ شراء")}</span>
                    ${item.note ? `<span>• ${escapeHtml(item.note)}</span>` : ""}
                  </div>
                </div>
              </div>
              <div class="entry-right">
                <div style="text-align:left">
                  <div class="entry-amount">${fmtNum(curEgp)} ج.م</div>
                  <div style="font-size:0.78rem;color:var(--text-muted)">${fmtNum(curSar)} ر.س</div>
                </div>
                <div class="entry-actions">
                  <button type="button" class="text-link gold" data-edit-gold="${item.id}">تعديل</button>
                  <button type="button" class="text-link danger" data-del-gold="${item.id}">حذف</button>
                </div>
              </div>
            </div>`;
        })
        .join("");
    }
  }

  function updateGoldPreview() {
    const grams = parseFloat($("goldGrams").value) || 0;
    const p = getGoldPrices()[ui.goldSelectedKarat] || getGoldPrices()[21];
    $("goldPrevEgp").textContent = `${fmtNum(grams * p.egp)} ج.م`;
    $("goldPrevSar").textContent = `${fmtNum(grams * p.sar)} ر.س`;
  }

  async function refreshLiveGoldPrices() {
    const btn = $("btnRefreshGold");
    btn.disabled = true;
    btn.textContent = "جاري التحديث...";
    try {
      const [goldRes, fxRes] = await Promise.all([
        fetch("https://api.gold-api.com/price/XAU"),
        fetch("https://open.er-api.com/v6/latest/USD")
      ]);
      if (goldRes.ok) {
        const gd = await goldRes.json();
        if (gd && gd.price) state.gold.ounceUsd = Number(gd.price.toFixed(2));
      }
      if (fxRes.ok) {
        const fx = await fxRes.json();
        if (fx && fx.rates) {
          if (fx.rates.EGP) state.gold.usdEgp = Number(fx.rates.EGP.toFixed(2));
          if (fx.rates.SAR) state.gold.usdSar = Number(fx.rates.SAR.toFixed(2));
        }
      }
      const now = new Date();
      state.gold.lastUpdated = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
      saveState();
      renderAll();
      showToast("تم تحديث أسعار الذهب والصرف بنجاح");
    } catch {
      showToast("تعذر الاتصال بالإنترنت — يمكنك تعديل الأسعار يدويًا مباشرة");
    } finally {
      btn.disabled = false;
      btn.textContent = "تحديث الأسعار المباشرة";
    }
  }

  /* ========================================================================
     Render: Zakat (زكاتي)
     ======================================================================== */
  function renderZakat() {
    $("zakMonthLabel").textContent = `${ARABIC_MONTHS[ui.zakMonth]} ${ui.zakYear}`;

    const z = getZakatSummary();

    $("zakMonthTotal").textContent = fmtInt(z.monthTotal);
    $("zakMonthCount").textContent = `${z.monthItems.length} مصروف`;
    $("zakMonthSub").textContent = z.monthItems.length ? `مصاريف ${ARABIC_MONTHS[ui.zakMonth]} ${ui.zakYear}` : "لم يُسجل أي مصروف هذا الشهر بعد";

    $("zakAllTotal").textContent = fmtInt(z.allTotal);
    $("zakAllCount").textContent = `${state.zakat.expenses.length} مصروف`;

    $("zakAnnualTarget").textContent = fmtInt(z.target);
    $("zakRemaining").textContent = fmtInt(z.remaining);
    $("zakRemDetail").textContent = `تم صرف ${fmtInt(z.allTotal)} ج.م حتى الآن`;
    $("zakProgressText").textContent = `تم إخراج ${z.pct}%`;

    const pFill = $("zakProgressFill");
    pFill.style.width = `${z.pct}%`;
    pFill.className = "progress-fill " + (z.pct >= 100 ? "" : z.pct >= state.zakat.threshold ? "warn" : "");

    // Zakat Alert Banner
    const banner = $("zakatAlertBanner");
    if (z.target > 0 && z.pct >= 100) {
      banner.className = "alert-banner success";
      $("zakatAlertTitle").textContent = "اكتمل إخراج مبلغ الزكاة السنوي";
      $("zakatAlertMsg").textContent = `تقبل الله منك! تم إخراج ${fmtInt(z.allTotal)} ج.م من أصل ${fmtInt(z.target)} ج.م.`;
    } else if (z.target > 0 && z.pct >= state.zakat.threshold) {
      banner.className = "alert-banner";
      $("zakatAlertTitle").textContent = `اقتربت من إتمام الزكاة السنوية (${z.pct}%)`;
      $("zakatAlertMsg").textContent = `المتبقي حاليًا ${fmtInt(z.remaining)} ج.م لإتمام مبلغ العام.`;
    } else {
      banner.className = "alert-banner hidden";
    }

    // Zakat Ledger
    const q = ($("zakSearch").value || "").trim().toLowerCase();
    let list = [...z.monthItems];
    if (ui.zakFilter !== "all") list = list.filter((e) => e.category === ui.zakFilter);
    if (q) list = list.filter((e) => (e.note || "").toLowerCase().includes(q));
    list.sort((a, b) => (b.date || "").localeCompare(a.date || ""));

    if (!list.length) {
      $("zakatLedgerList").innerHTML = `<div class="empty-state">لا توجد مصاريف زكاة مسجلة في هذا الشهر.</div>`;
    } else {
      $("zakatLedgerList").innerHTML = list
        .map((item) => {
          const isPeople = item.category === "people";
          return `
            <div class="entry-item">
              <div class="entry-main">
                <div class="entry-badge-icon ${isPeople ? "" : "gold"}">${isPeople ? "ش" : "م"}</div>
                <div class="entry-info">
                  <div class="entry-title">
                    <span>${escapeHtml(item.note || (isPeople ? "مساعدة أشخاص" : "تبرع لمؤسسة"))}</span>
                    <span class="mini-pill">${isPeople ? "أشخاص" : "مؤسسة"}</span>
                  </div>
                  <div class="entry-meta"><span>${formatDateTimeAr(item.date, item.time)}</span></div>
                </div>
              </div>
              <div class="entry-right">
                <span class="entry-amount">${fmtInt(item.amount)} ج.م</span>
                <div class="entry-actions">
                  <button type="button" class="text-link" data-edit-zak="${item.id}">تعديل</button>
                  <button type="button" class="text-link danger" data-del-zak="${item.id}">حذف</button>
                </div>
              </div>
            </div>`;
        })
        .join("");
    }
  }

  /* ========================================================================
     Render: Settings & Modals Pickers
     ======================================================================== */
  function renderSettingsModal() {
    $("bankSettingsFields").innerHTML = state.banks
      .map(
        (b) => `
        <div style="padding:10px;border:1px solid var(--border);border-radius:10px;background:var(--surface-muted);display:flex;align-items:center;justify-content:space-between;gap:10px">
          <label style="font-weight:700;font-size:0.86rem;white-space:nowrap">${escapeHtml(b.name)} (${b.unit})</label>
          <input type="number" step="any" data-bank-opening="${b.id}" value="${b.opening}" style="max-width:160px" />
        </div>`
      )
      .join("");
    updateLockUI();
  }

  function renderDepositAndLoanPickers() {
    $("depBankPicker").innerHTML = state.banks
      .map((b) => `<button type="button" class="chip-btn ${ui.depSelectedBank === b.id ? "active" : ""}" data-dep-bank="${b.id}">${escapeHtml(b.name)}</button>`)
      .join("");
    $("depCurrencySuffix").textContent = getBankById(ui.depSelectedBank).unit;

    $("loanBankPicker").innerHTML = state.banks
      .map((b) => `<button type="button" class="chip-btn ${ui.loanSelectedBank === b.id ? "active" : ""}" data-loan-bank="${b.id}">${escapeHtml(b.name)}</button>`)
      .join("");
    $("loanCurrencySuffix").textContent = getBankById(ui.loanSelectedBank).unit;
  }

  function renderAll() {
    renderHome();
    renderExpenses();
    renderGold();
    renderZakat();
  }

  /* ========================================================================
     Event Wiring
     ======================================================================== */
  function bindEvents() {
    // Tab switching
    document.addEventListener("click", (e) => {
      const tabBtn = e.target.closest("[data-tab]");
      if (tabBtn) switchTab(tabBtn.dataset.tab);

      const jumpBtn = e.target.closest("[data-jump-tab]");
      if (jumpBtn) switchTab(jumpBtn.dataset.jumpTab);

      const closeBtn = e.target.closest("[data-close-modal]");
      if (closeBtn) closeModal(closeBtn.dataset.closeModal);

      if (e.target.classList.contains("modal-backdrop")) {
        e.target.classList.add("hidden");
      }

      // Quick actions on Home
      const qa = e.target.closest("[data-quick-action]");
      if (qa) {
        const act = qa.dataset.quickAction;
        if (act === "add-expense") {
          switchTab("expenses");
          setTimeout(() => $("expAmount").focus(), 120);
        } else if (act === "add-deposit") {
          renderDepositAndLoanPickers();
          $("depDate").value = todayISO;
          openModal("depositModal");
        } else if (act === "add-gold") {
          switchTab("gold");
          setTimeout(() => $("goldGrams").focus(), 120);
        } else if (act === "add-zakat") {
          switchTab("zakat");
          setTimeout(() => $("zakAmount").focus(), 120);
        }
      }

      // Expenses pickers & actions
      const expBank = e.target.closest("[data-exp-bank]");
      if (expBank) {
        ui.expSelectedBank = expBank.dataset.expBank;
        renderExpenses();
      }
      const expCat = e.target.closest("[data-exp-cat]");
      if (expCat) {
        ui.expSelectedCat = expCat.dataset.expCat;
        renderExpenses();
      }
      const expQuick = e.target.closest("[data-add]");
      if (expQuick) {
        const cur = parseFloat($("expAmount").value) || 0;
        $("expAmount").value = cur + Number(expQuick.dataset.add);
      }
      const ledgerTab = e.target.closest("[data-exp-ledger]");
      if (ledgerTab) {
        ui.expLedgerTab = ledgerTab.dataset.expLedger;
        document.querySelectorAll("[data-exp-ledger]").forEach((b) => b.classList.toggle("active", b === ledgerTab));
        renderExpenses();
      }
      const fbank = e.target.closest("[data-fbank]");
      if (fbank) {
        ui.expFilterBank = fbank.dataset.fbank;
        renderExpenses();
      }
      const fcat = e.target.closest("[data-fcat]");
      if (fcat) {
        ui.expFilterCat = fcat.dataset.fcat;
        renderExpenses();
      }
      const chartFilter = e.target.closest("[data-chart-filter-bank]");
      if (chartFilter) {
        ui.expLedgerTab = "expenses";
        ui.expFilterBank = chartFilter.dataset.chartFilterBank;
        ui.expFilterCat = chartFilter.dataset.chartFilterCat;
        renderExpenses();
        showToast("تمت تصفية السجل حسب الحساب والفئة");
      }

      // Edit / Delete Expense
      const editExp = e.target.closest("[data-edit-exp]");
      if (editExp) {
        const item = state.expenses.find((x) => x.id === editExp.dataset.editExp);
        if (item) {
          $("editingExpId").value = item.id;
          ui.expSelectedBank = item.bankId;
          ui.expSelectedCat = item.category;
          $("expAmount").value = item.amount;
          $("expNote").value = item.note || "";
          $("expDate").value = item.date;
          $("expFormTitle").textContent = "تعديل مصروف";
          $("btnSubmitExp").textContent = "حفظ التعديلات";
          $("btnCancelExpEdit").classList.remove("hidden");
          renderExpenses();
          $("expAmount").focus();
        }
      }
      const delExp = e.target.closest("[data-del-exp]");
      if (delExp) {
        const delId = delExp.dataset.delExp;
        state.expenses = state.expenses.filter((x) => x.id !== delId);
        state.zakat.expenses = state.zakat.expenses.filter((z) => z.linkedExpId !== delId);
        saveState();
        renderAll();
        showToast("تم حذف المصروف");
      }
      const delDep = e.target.closest("[data-del-dep]");
      if (delDep) {
        state.deposits = state.deposits.filter((x) => x.id !== delDep.dataset.delDep);
        saveState();
        renderAll();
        showToast("تم حذف الإيداع");
      }

      // Deposit & Loan modal pickers
      const depBank = e.target.closest("[data-dep-bank]");
      if (depBank) {
        ui.depSelectedBank = depBank.dataset.depBank;
        renderDepositAndLoanPickers();
      }
      const depSrc = e.target.closest("[data-source]");
      if (depSrc) {
        ui.depSelectedSource = depSrc.dataset.source;
        document.querySelectorAll("[data-source]").forEach((b) => b.classList.toggle("active", b === depSrc));
      }
      const loanType = e.target.closest("[data-ltype]");
      if (loanType) {
        ui.loanSelectedType = loanType.dataset.ltype;
        document.querySelectorAll("[data-ltype]").forEach((b) => b.classList.toggle("active", b === loanType));
      }
      const loanBank = e.target.closest("[data-loan-bank]");
      if (loanBank) {
        ui.loanSelectedBank = loanBank.dataset.loanBank;
        renderDepositAndLoanPickers();
      }
      const toggleLoan = e.target.closest("[data-toggle-loan]");
      if (toggleLoan) {
        const ln = state.loans.find((x) => x.id === toggleLoan.dataset.toggleLoan);
        if (ln) {
          ln.settled = !ln.settled;
          saveState();
          renderAll();
          showToast(ln.settled ? "تم تحديد السلفة كمسددة" : "تمت إعادة السلفة كقائمة");
        }
      }
      const delLoan = e.target.closest("[data-del-loan]");
      if (delLoan) {
        state.loans = state.loans.filter((x) => x.id !== delLoan.dataset.delLoan);
        saveState();
        renderAll();
        showToast("تم حذف السلفة");
      }

      // Gold controls
      const karatBtn = e.target.closest("[data-karat], [data-select-karat]");
      if (karatBtn) {
        ui.goldSelectedKarat = Number(karatBtn.dataset.karat || karatBtn.dataset.selectKarat);
        document.querySelectorAll("#goldKaratSeg .seg-btn").forEach((b) => {
          b.classList.toggle("active", Number(b.dataset.karat) === ui.goldSelectedKarat);
        });
        updateGoldPreview();
      }
      const workChip = e.target.closest("[data-work]");
      if (workChip) {
        $("goldWork").value = workChip.dataset.work;
        document.querySelectorAll("[data-work]").forEach((b) => b.classList.toggle("active", b === workChip));
      }
      const gfilter = e.target.closest("[data-gfilter]");
      if (gfilter) {
        ui.goldFilter = gfilter.dataset.gfilter;
        document.querySelectorAll("[data-gfilter]").forEach((b) => b.classList.toggle("active", b === gfilter));
        renderGold();
      }
      const editGold = e.target.closest("[data-edit-gold]");
      if (editGold) {
        const item = state.gold.entries.find((x) => x.id === editGold.dataset.editGold);
        if (item) {
          $("editingGoldId").value = item.id;
          ui.goldSelectedKarat = Number(item.karat);
          document.querySelectorAll("#goldKaratSeg .seg-btn").forEach((b) => {
            b.classList.toggle("active", Number(b.dataset.karat) === ui.goldSelectedKarat);
          });
          $("goldGrams").value = item.grams;
          $("goldWork").value = item.work || "";
          $("goldPaid").value = item.paidAmount || "";
          $("goldPaidCurrency").value = item.paidCurrency || "EGP";
          $("goldNoDate").checked = !item.buyDate;
          $("goldBuyDate").value = item.buyDate || "";
          $("goldBuyDate").disabled = !item.buyDate;
          $("goldNote").value = item.note || "";
          $("goldFormTitle").textContent = "تعديل قطعة ذهب";
          $("btnSubmitGold").textContent = "حفظ التعديلات";
          $("btnCancelGoldEdit").classList.remove("hidden");
          updateGoldPreview();
          $("goldGrams").focus();
        }
      }
      const delGold = e.target.closest("[data-del-gold]");
      if (delGold) {
        state.gold.entries = state.gold.entries.filter((x) => x.id !== delGold.dataset.delGold);
        saveState();
        renderAll();
        showToast("تم حذف القطعة من محفظة الذهب");
      }

      // Zakat controls
      const zadd = e.target.closest("[data-zadd]");
      if (zadd) {
        const cur = parseFloat($("zakAmount").value) || 0;
        $("zakAmount").value = cur + Number(zadd.dataset.zadd);
      }
      const zcat = e.target.closest("[data-zcat]");
      if (zcat) {
        ui.zakSelectedCat = zcat.dataset.zcat;
        document.querySelectorAll("[data-zcat]").forEach((b) => b.classList.toggle("active", b === zcat));
      }
      const zfilter = e.target.closest("[data-zfilter]");
      if (zfilter) {
        ui.zakFilter = zfilter.dataset.zfilter;
        document.querySelectorAll("[data-zfilter]").forEach((b) => b.classList.toggle("active", b === zfilter));
        renderZakat();
      }
      const zfilterClick = e.target.closest("[data-zfilter-click]");
      if (zfilterClick) {
        ui.zakFilter = zfilterClick.dataset.zfilterClick;
        document.querySelectorAll("[data-zfilter]").forEach((b) => b.classList.toggle("active", b.dataset.zfilter === ui.zakFilter));
        renderZakat();
      }
      const zMonthBar = e.target.closest("[data-zak-month]");
      if (zMonthBar) {
        ui.zakMonth = Number(zMonthBar.dataset.zakMonth);
        renderZakat();
      }
      const editZak = e.target.closest("[data-edit-zak]");
      if (editZak) {
        const item = state.zakat.expenses.find((x) => x.id === editZak.dataset.editZak);
        if (item) {
          $("editZakId").value = item.id;
          $("editZakAmount").value = item.amount;
          $("editZakCat").value = item.category;
          $("editZakNote").value = item.note || "";
          $("editZakDate").value = item.date;
          openModal("editZakatModal");
        }
      }
      const delZak = e.target.closest("[data-del-zak]");
      if (delZak) {
        state.zakat.expenses = state.zakat.expenses.filter((x) => x.id !== delZak.dataset.delZak);
        saveState();
        renderAll();
        showToast("تم حذف مصروف الزكاة");
      }
    });

    // Month switchers
    $("expPrevMonth").addEventListener("click", () => {
      ui.expMonth--;
      if (ui.expMonth < 0) { ui.expMonth = 11; ui.expYear--; }
      renderExpenses();
    });
    $("expNextMonth").addEventListener("click", () => {
      ui.expMonth++;
      if (ui.expMonth > 11) { ui.expMonth = 0; ui.expYear++; }
      renderExpenses();
    });
    $("expMonthLabel").addEventListener("click", () => {
      ui.expYear = today.getFullYear();
      ui.expMonth = today.getMonth();
      renderExpenses();
    });

    $("zakPrevMonth").addEventListener("click", () => {
      ui.zakMonth--;
      if (ui.zakMonth < 0) { ui.zakMonth = 11; ui.zakYear--; }
      renderZakat();
    });
    $("zakNextMonth").addEventListener("click", () => {
      ui.zakMonth++;
      if (ui.zakMonth > 11) { ui.zakMonth = 0; ui.zakYear++; }
      renderZakat();
    });
    $("zakMonthLabel").addEventListener("click", () => {
      ui.zakYear = today.getFullYear();
      ui.zakMonth = today.getMonth();
      renderZakat();
    });

    function syncLinkedZakatFromExpense(exp) {
      const existingIdx = state.zakat.expenses.findIndex((z) => z.linkedExpId === exp.id);
      if (exp.category !== "zakat") {
        if (existingIdx !== -1) state.zakat.expenses.splice(existingIdx, 1);
        return false;
      }
      const bank = getBankById(exp.bankId);
      const usdEgp = Number(state.gold.usdEgp) || 50;
      const usdSar = Number(state.gold.usdSar) || 3.75;
      const sarToEgp = usdSar > 0 ? usdEgp / usdSar : 13.33;
      const isSar = bank && bank.currency === "SAR";
      const amountEgp = isSar ? Math.round((Number(exp.amount) || 0) * sarToEgp) : (Number(exp.amount) || 0);
      const baseNote = exp.note || `زكاة من ${bank ? bank.name : "مصاريفي"}`;
      const note = isSar ? `${baseNote} (${fmtNum(exp.amount)} ر.س)` : baseNote;

      if (existingIdx !== -1) {
        state.zakat.expenses[existingIdx] = {
          ...state.zakat.expenses[existingIdx],
          amount: amountEgp,
          note,
          date: exp.date,
          time: exp.time || state.zakat.expenses[existingIdx].time || ""
        };
      } else {
        state.zakat.expenses.unshift({
          id: uid(),
          linkedExpId: exp.id,
          amount: amountEgp,
          category: "people",
          note,
          date: exp.date,
          time: exp.time || nowTimeStr()
        });
      }
      return true;
    }

    // Expense Form Submit
    $("expenseForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const amt = parseFloat($("expAmount").value);
      if (!amt || amt <= 0) return showToast("أدخل مبلغًا صحيحًا");
      const editId = $("editingExpId").value;
      const existingExp = editId ? state.expenses.find((x) => x.id === editId) : null;
      const payload = {
        id: editId || uid(),
        bankId: ui.expSelectedBank,
        category: ui.expSelectedCat,
        amount: amt,
        note: $("expNote").value.trim(),
        date: $("expDate").value || todayISO,
        time: existingExp ? (existingExp.time || "") : nowTimeStr()
      };
      const syncedZakat = syncLinkedZakatFromExpense(payload);
      if (editId) {
        const idx = state.expenses.findIndex((x) => x.id === editId);
        if (idx !== -1) state.expenses[idx] = payload;
        resetExpenseForm();
        showToast(syncedZakat ? "تم تحديث المصروف وتحديث «زكاتي»" : "تم تحديث المصروف");
      } else {
        state.expenses.unshift(payload);
        $("expAmount").value = "";
        $("expNote").value = "";
        showToast(syncedZakat ? "تم خصم المبلغ من الرصيد وإضافته وخصمه من «زكاتي»" : "تمت إضافة المصروف وخصمه من الرصيد");
      }
      saveState();
      renderAll();
    });

    $("btnCancelExpEdit").addEventListener("click", resetExpenseForm);
    $("expSearch").addEventListener("input", renderExpenses);
    $("expSort").addEventListener("change", renderExpenses);
    if ($("expHeroCatFilter")) $("expHeroCatFilter").addEventListener("change", renderExpenses);

    // Deposit & Loan Modals
    $("btnOpenDeposit").addEventListener("click", () => {
      renderDepositAndLoanPickers();
      $("depDate").value = todayISO;
      openModal("depositModal");
    });
    $("depositForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const amt = parseFloat($("depAmount").value);
      if (!amt || amt <= 0) return showToast("أدخل مبلغًا صحيحًا");
      state.deposits.unshift({
        id: uid(),
        bankId: ui.depSelectedBank,
        amount: amt,
        source: ui.depSelectedSource,
        note: $("depNote").value.trim(),
        date: $("depDate").value || todayISO,
        time: nowTimeStr()
      });
      saveState();
      $("depositForm").reset();
      closeModal("depositModal");
      renderAll();
      showToast("تمت إضافة المبلغ إلى الرصيد");
    });

    const openLoan = () => {
      renderDepositAndLoanPickers();
      $("loanDate").value = todayISO;
      openModal("loanModal");
    };
    $("btnOpenLoan").addEventListener("click", openLoan);
    $("btnAddLoanInline").addEventListener("click", openLoan);

    $("loanForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const amt = parseFloat($("loanAmount").value);
      const note = $("loanNote").value.trim();
      if (!amt || amt <= 0 || !note) return showToast("أدخل المبلغ والبيان");
      state.loans.unshift({
        id: uid(),
        type: ui.loanSelectedType,
        bankId: ui.loanSelectedBank,
        amount: amt,
        note,
        date: $("loanDate").value || todayISO,
        time: nowTimeStr(),
        settled: false
      });
      saveState();
      $("loanForm").reset();
      closeModal("loanModal");
      renderAll();
      showToast("تم تسجيل السلفة بنجاح");
    });

    // Gold Ounce Input
    $("inputOunceUsd").addEventListener("input", () => {
      state.gold.ounceUsd = parseFloat($("inputOunceUsd").value) || 0;
      saveState();
      renderHome();
      renderGold();
    });

    $("goldGrams").addEventListener("input", updateGoldPreview);
    $("goldNoDate").addEventListener("change", () => {
      $("goldBuyDate").disabled = $("goldNoDate").checked;
      if ($("goldNoDate").checked) $("goldBuyDate").value = "";
    });
    $("btnRefreshGold").addEventListener("click", refreshLiveGoldPrices);

    $("btnSyncGoldZakat").addEventListener("click", () => {
      const g = getGoldSummary();
      const addVal = Math.round(g.zakatDueEgp);
      if (addVal <= 0) return;
      state.zakat.annualTarget = (Number(state.zakat.annualTarget) || 0) + addVal;
      saveState();
      renderAll();
      showToast(`تمت إضافة ${fmtInt(addVal)} ج.م إلى مبلغ الزكاة السنوي في «زكاتي»`);
    });

    $("goldForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const grams = parseFloat($("goldGrams").value);
      if (!grams || grams <= 0) return showToast("أدخل الوزن بالجرام بشكل صحيح");
      const editId = $("editingGoldId").value;
      const existingGold = editId ? state.gold.entries.find((x) => x.id === editId) : null;
      const payload = {
        id: editId || uid(),
        karat: ui.goldSelectedKarat,
        grams,
        work: $("goldWork").value.trim() || "ذهب",
        paidAmount: parseFloat($("goldPaid").value) || 0,
        paidCurrency: $("goldPaidCurrency").value,
        buyDate: $("goldNoDate").checked ? "" : $("goldBuyDate").value,
        time: existingGold ? (existingGold.time || "") : nowTimeStr(),
        note: $("goldNote").value.trim()
      };
      if (editId) {
        const idx = state.gold.entries.findIndex((x) => x.id === editId);
        if (idx !== -1) state.gold.entries[idx] = payload;
        resetGoldForm();
        showToast("تم تحديث قطعة الذهب");
      } else {
        state.gold.entries.unshift(payload);
        $("goldGrams").value = "";
        $("goldPaid").value = "";
        $("goldNote").value = "";
        showToast("تمت إضافة القطعة إلى محفظة الذهب");
      }
      saveState();
      renderAll();
    });
    $("btnCancelGoldEdit").addEventListener("click", resetGoldForm);

    // Zakat Forms & Modals
    $("zakatForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const amt = parseFloat($("zakAmount").value);
      if (!amt || amt <= 0) return showToast("أدخل مبلغًا صحيحًا");
      state.zakat.expenses.unshift({
        id: uid(),
        amount: amt,
        category: ui.zakSelectedCat,
        note: $("zakNote").value.trim(),
        date: $("zakDate").value || todayISO,
        time: nowTimeStr()
      });
      saveState();
      $("zakAmount").value = "";
      $("zakNote").value = "";
      renderAll();
      showToast("تم تسجيل مصروف الزكاة");
    });

    $("zakSearch").addEventListener("input", renderZakat);

    const openZakBudget = () => {
      $("zakBudgetInput").value = state.zakat.annualTarget;
      $("zakThresholdRange").value = state.zakat.threshold;
      $("zakThresholdVal").textContent = `${state.zakat.threshold}%`;
      openModal("zakatBudgetModal");
    };
    $("btnOpenZakatBudget").addEventListener("click", openZakBudget);
    $("btnEditZakatInline").addEventListener("click", openZakBudget);
    $("btnAdjustZakatFromAlert").addEventListener("click", openZakBudget);

    $("zakThresholdRange").addEventListener("input", () => {
      $("zakThresholdVal").textContent = `${$("zakThresholdRange").value}%`;
    });

    $("zakatBudgetForm").addEventListener("submit", (e) => {
      e.preventDefault();
      state.zakat.annualTarget = parseFloat($("zakBudgetInput").value) || 0;
      state.zakat.threshold = Number($("zakThresholdRange").value) || 80;
      saveState();
      closeModal("zakatBudgetModal");
      renderAll();
      showToast("تم تحديث مبلغ الزكاة السنوي");
    });

    $("btnOpenAddZakat").addEventListener("click", () => {
      $("addZakatAmount").value = "";
      openModal("addZakatModal");
    });
    $("addZakatForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const add = parseFloat($("addZakatAmount").value) || 0;
      if (add <= 0) return;
      state.zakat.annualTarget = (Number(state.zakat.annualTarget) || 0) + add;
      saveState();
      closeModal("addZakatModal");
      renderAll();
      showToast(`تمت إضافة ${fmtInt(add)} ج.م إلى الزكاة السنوية`);
    });

    $("editZakatForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const id = $("editZakId").value;
      const item = state.zakat.expenses.find((x) => x.id === id);
      if (!item) return;
      item.amount = parseFloat($("editZakAmount").value) || item.amount;
      item.category = $("editZakCat").value;
      item.note = $("editZakNote").value.trim();
      item.date = $("editZakDate").value || item.date;
      saveState();
      closeModal("editZakatModal");
      renderAll();
      showToast("تم حفظ التعديلات");
    });

    // Global Settings Modal
    $("btnOpenSettings").addEventListener("click", () => {
      renderSettingsModal();
      updateCloudSyncUI();
      openModal("settingsModal");
    });

    if ($("cloudSyncForm")) {
      $("cloudSyncForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const rawTok = $("cloudTokenInput").value.trim();
        const existingTok = safeStorage.getItem(CLOUD_TOKEN_KEY);
        const token = rawTok && !rawTok.startsWith("••") ? rawTok : existingTok;
        if (!token) {
          showToast("أدخل رمز GitHub الشخصي (بصلاحية gist) أولاً");
          return;
        }
        const btn = $("btnSaveCloudSync");
        btn.disabled = true;
        btn.textContent = "جاري الربط...";
        safeStorage.setItem(CLOUD_TOKEN_KEY, token);
        const pullRes = await pullFromCloudGist(token, true);
        if (!pullRes.ok) {
          if (!existingTok) safeStorage.removeItem(CLOUD_TOKEN_KEY);
          btn.disabled = false;
          updateCloudSyncUI();
          showToast("الرمز غير صالح أو لا يملك صلاحية gist");
          return;
        }
        const pushed = await pushToCloudGist(false);
        btn.disabled = false;
        updateCloudSyncUI();
        if (pushed) renderAll();
      });
    }

    if ($("btnSyncNow")) {
      $("btnSyncNow").addEventListener("click", async () => {
        const btn = $("btnSyncNow");
        btn.disabled = true;
        btn.textContent = "جاري المزامنة...";
        const pullRes = await pullFromCloudGist(null, true);
        if (pullRes.ok) {
          await pushToCloudGist(false);
          renderAll();
        } else {
          showToast("تعذر المزامنة — تحقق من الاتصال والرمز");
        }
        btn.disabled = false;
        btn.textContent = "مزامنة الآن";
      });
    }

    if ($("btnDisconnectCloud")) {
      $("btnDisconnectCloud").addEventListener("click", () => {
        if (!confirm("هل تريد فصل المزامنة السحابية على هذا الجهاز؟ (لن تُحذف بياناتك المحلية)")) return;
        safeStorage.removeItem(CLOUD_TOKEN_KEY);
        safeStorage.removeItem(CLOUD_GIST_ID_KEY);
        safeStorage.removeItem(CLOUD_LAST_SYNC_KEY);
        $("cloudTokenInput").value = "";
        updateCloudSyncUI();
        showToast("تم فصل المزامنة السحابية على هذا الجهاز");
      });
    }

    $("bankSettingsForm").addEventListener("submit", (e) => {
      e.preventDefault();
      state.banks.forEach((b) => {
        const op = document.querySelector(`[data-bank-opening="${b.id}"]`);
        if (op) b.opening = parseFloat(op.value) || 0;
      });
      saveState();
      closeModal("settingsModal");
      renderAll();
      showToast("تم حفظ الأرصدة الافتتاحية للبنوك");
    });

    // Unified Export / Import / Demo / Clear
    $("btnExportAll").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `mahfazaty-backup-${todayISO}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast("تم تصدير النسخة الاحتياطية الموحدة");
    });

    $("inputImportAll").addEventListener("change", (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const imported = JSON.parse(reader.result);
          if (!imported || typeof imported !== "object") throw new Error();
          state = { ...defaultState(), ...imported };
          saveState();
          renderAll();
          closeModal("settingsModal");
          showToast("تم استيراد البيانات بنجاح");
        } catch {
          showToast("ملف النسخة الاحتياطية غير صالح");
        }
      };
      reader.readAsText(file);
      e.target.value = "";
    });

    $("btnLoadDemo").addEventListener("click", () => {
      loadDemoData();
      closeModal("settingsModal");
      renderAll();
      showToast("تم تحميل بيانات تجريبية للمعاينة");
    });

    $("btnClearAll").addEventListener("click", () => {
      if (!confirm("هل أنت متأكد من مسح جميع بيانات مصاريفي والذهب وزكاتي؟")) return;
      state = defaultState();
      saveState();
      closeModal("settingsModal");
      renderAll();
      showToast("تم مسح جميع البيانات");
    });
  }

  function resetExpenseForm() {
    $("editingExpId").value = "";
    $("expAmount").value = "";
    $("expNote").value = "";
    $("expDate").value = todayISO;
    $("expFormTitle").textContent = "تسجيل مصروف سريع";
    $("btnSubmitExp").textContent = "إضافة المصروف";
    $("btnCancelExpEdit").classList.add("hidden");
  }

  function resetGoldForm() {
    $("editingGoldId").value = "";
    $("goldGrams").value = "";
    $("goldPaid").value = "";
    $("goldPaidCurrency").value = "SAR";
    $("goldNote").value = "";
    $("goldNoDate").checked = false;
    $("goldBuyDate").disabled = false;
    $("goldBuyDate").value = todayISO;
    $("goldFormTitle").textContent = "إضافة ذهب جديد";
    $("btnSubmitGold").textContent = "إضافة إلى المحفظة";
    $("btnCancelGoldEdit").classList.add("hidden");
    updateGoldPreview();
  }

  function loadDemoData() {
    const y = today.getFullYear();
    const m = String(today.getMonth() + 1).padStart(2, "0");
    const lastYear = `${y - 1}-${m}-05`;

    state = defaultState();
    state.banks[0].opening = 14500;
    state.banks[1].opening = 8200;
    state.banks[2].opening = 1800;
    state.banks[3].opening = 45000;
    state.banks[4].opening = 6500;

    state.expenses = [
      { id: uid(), bankId: "rajhi", category: "groceries", amount: 640, note: "مقاضي الأسبوع", date: `${y}-${m}-02` },
      { id: uid(), bankId: "rajhi", category: "bills", amount: 320, note: "فاتورة الكهرباء", date: `${y}-${m}-05` },
      { id: uid(), bankId: "snb", category: "transport", amount: 185, note: "بنزين السيارة", date: `${y}-${m}-07` },
      { id: uid(), bankId: "nbe", category: "health", amount: 1200, note: "صيدلية وكشف", date: `${y}-${m}-08` },
      { id: uid(), bankId: "cash_egp", category: "groceries", amount: 950, note: "خضار وفاكهة", date: `${y}-${m}-09` }
    ];
    state.deposits = [
      { id: uid(), bankId: "rajhi", amount: 12000, source: "راتب", note: "راتب الشهر", date: `${y}-${m}-01` }
    ];
    state.loans = [
      { id: uid(), type: "lent", bankId: "rajhi", amount: 1000, note: "سلفة لأحمد", date: `${y}-${m}-03`, settled: false }
    ];
    state.gold.entries = [
      { id: uid(), karat: 24, grams: 20, work: "سبيكة", paidAmount: 78000, paidCurrency: "EGP", buyDate: lastYear, note: "سبيكة BTC" },
      { id: uid(), karat: 21, grams: 16, work: "جنيه ذهب", paidAmount: 52000, paidCurrency: "EGP", buyDate: `${y}-${m}-01`, note: "2 جنيه ذهب" }
    ];
    state.zakat.annualTarget = 25000;
    state.zakat.expenses = [
      { id: uid(), amount: 3500, category: "people", note: "كفالة أسرة شهرية", date: `${y}-${m}-04` },
      { id: uid(), amount: 2500, category: "organization", note: "تبرع مستشفى خيري", date: `${y}-${m}-06` }
    ];
    saveState();
  }

  async function refreshLiveFx(silent = false) {
    const btn = $("btnRefreshFx");
    if (btn && !silent) btn.textContent = "جاري التحديث...";
    try {
      let egp = 0, sar = 0;
      try {
        const res = await fetch("https://open.er-api.com/v6/latest/USD");
        if (res.ok) {
          const data = await res.json();
          if (data && data.rates) {
            egp = Number(data.rates.EGP) || 0;
            sar = Number(data.rates.SAR) || 0;
          }
        }
      } catch {}
      if (!egp) {
        const res2 = await fetch("https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json");
        if (res2.ok) {
          const d2 = await res2.json();
          if (d2 && d2.usd) {
            egp = Number(d2.usd.egp) || 0;
            sar = Number(d2.usd.sar) || 0;
          }
        }
      }
      if (egp > 0) state.gold.usdEgp = Number(egp.toFixed(2));
      if (sar > 0) state.gold.usdSar = Number(sar.toFixed(2));
      const now = new Date();
      state.gold.lastUpdated = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
      saveState(false);
      renderAll();
      if (!silent) showToast("تم تحديث أسعار الصرف المباشرة");
    } catch {
      if (!silent) showToast("تعذر جلب السعر المباشر — يتم عرض آخر سعر محفوظ");
    } finally {
      if (btn) btn.textContent = "تحديث الآن";
    }
  }

  function formatIsoToDMYDisplay(iso) {
    if (!iso) return "";
    const parts = String(iso).split("-");
    if (parts.length !== 3) return iso;
    return `${parts[0]} - ${parts[1]} - ${parts[2]}`;
  }

  function initDateInputsDMY() {
    const valDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
    const disDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "disabled");
    document.querySelectorAll('input[type="date"]').forEach((input) => {
      if (input.dataset.dmyReady) return;
      input.dataset.dmyReady = "1";

      const wrap = document.createElement("div");
      wrap.className = "date-dmy-wrap";

      const display = document.createElement("span");
      display.className = "date-dmy-display";
      display.setAttribute("dir", "ltr");

      const icon = document.createElement("span");
      icon.className = "date-dmy-icon";
      icon.setAttribute("aria-hidden", "true");
      icon.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`;

      input.parentNode.insertBefore(wrap, input);
      wrap.appendChild(display);
      wrap.appendChild(icon);
      wrap.appendChild(input);

      const syncDisplay = () => {
        const v = valDesc ? valDesc.get.call(input) : input.value;
        if (v) {
          display.textContent = formatIsoToDMYDisplay(v);
          display.classList.remove("is-placeholder");
        } else {
          display.textContent = "يوم - شهر - سنة";
          display.classList.add("is-placeholder");
        }
        wrap.classList.toggle("is-disabled", !!input.disabled);
      };

      if (valDesc && valDesc.configurable) {
        Object.defineProperty(input, "value", {
          get() { return valDesc.get.call(this); },
          set(v) { valDesc.set.call(this, v); syncDisplay(); }
        });
      }
      if (disDesc && disDesc.configurable) {
        Object.defineProperty(input, "disabled", {
          get() { return disDesc.get.call(this); },
          set(v) { disDesc.set.call(this, v); syncDisplay(); }
        });
      }

      input.addEventListener("input", syncDisplay);
      input.addEventListener("change", syncDisplay);
      input.addEventListener("click", () => {
        if (!input.disabled && typeof input.showPicker === "function") {
          try { input.showPicker(); } catch {}
        }
      });

      syncDisplay();
    });
  }

  /* ========================================================================
     Init
     ======================================================================== */
  function init() {
    initTheme();
    initDateInputsDMY();
    initLock();
    $("expDate").value = todayISO;
    $("goldBuyDate").value = todayISO;
    $("zakDate").value = todayISO;
    bindEvents();
    if ($("btnRefreshFx")) {
      $("btnRefreshFx").addEventListener("click", () => refreshLiveFx(false));
    }
    if ($("btnTopSync")) {
      $("btnTopSync").addEventListener("click", async () => {
        const btn = $("btnTopSync");
        btn.style.opacity = "0.5";
        try {
          const pullRes = await pullFromCloudGist(null, true);
          if (pullRes.ok && pullRes.updated) {
            showToast("تم جلب أحدث البيانات من السحابة");
          } else {
            await pushToCloudGist(false);
          }
        } finally {
          btn.style.opacity = "";
        }
      });
    }
    renderAll();

    // Auto-pull latest cloud data when returning to app or every 25s while open
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") autoPullIfVisible();
    });
    window.addEventListener("focus", autoPullIfVisible);
    setInterval(autoPullIfVisible, 25 * 1000);

    // Auto-fetch live exchange rates on load and every 5 minutes
    refreshLiveFx(true);
    setInterval(() => refreshLiveFx(true), 5 * 60 * 1000);

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
