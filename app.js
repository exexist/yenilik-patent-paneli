/* ==========================================================================
   YENİLİK PATENT — YÖNETİM PANELİ  |  UYGULAMA MANTIĞI (app.js)
   Tüm veriler tarayıcının localStorage alanında kalıcı olarak saklanır.
   ========================================================================== */

(() => {
  'use strict';

  /* ---------- 1. SABİTLER & YARDIMCILAR ---------- */
  const STORAGE_KEY = 'yenilik_patent_sozlesmeler_v1';
  const SETTINGS_KEY = 'yenilik_patent_ayarlar_v1';
  const USERS_KEY = 'yenilik_patent_kullanicilar_v2';
  const SESSION_KEY = 'yenilik_patent_oturum_v2';
  const PERSIST_KEY = 'yenilik_patent_oturum_kalici_v1';
  const DRAFT_KEY = 'yenilik_patent_form_taslak_v1';
  const ROLE_NAMES = { admin: 'Yönetici Hesabı', editor: 'Düzenleyici Hesabı', viewer: 'Görüntüleyici Hesabı' };
  const ROLE_BADGES = { admin: 'badge--blue', editor: 'badge--purple', viewer: 'badge--gray' };
  const $ = (sel, ctx = document) => ctx.querySelector(sel);
  const $$ = (sel, ctx = document) => Array.from(ctx.querySelectorAll(sel));

  /* Firebase (opsiyonel) — yapılandırma boşsa yerel mod sürer */
  const FB_CONFIG = window.YP_FIREBASE_CONFIG || { enabled: false };
  const cloud = { ready: false, app: null, auth: null, db: null, unsub: null, cache: {}, writing: false };

  const STATUS_MAP = {
    'Başvuruda': 'badge--orange',
    'Tamamlanan': 'badge--green',
    'Kontrolde': 'badge--purple'
  };
  const PAYMENT_MAP = { 'Alındı': 'badge--green', 'Alınmadı': 'badge--red' };
  const DEBT_MAP = { 'Borçlu': 'badge--red', 'Borçlu Değil': 'badge--blue' };
  const HARC_MAP = { 'Ödendi': 'badge--green', 'Ödenmedi': 'badge--red' };

  const VIEW_TITLES = {
    dashboard: ['Genel Bakış', 'Sözleşmelerinizin güncel durumu'],
    contracts: ['Sözleşmeler', 'Tüm sözleşme kayıtlarını yönetin'],
    reports: ['Raporlar', 'Sözleşmelerinizi analiz edin'],
    finance: ['Gelir & Ödeme', 'Tahsilat ve borç takibi'],
    harc: ['Harç Takibi', 'Harç ödeme ve durum yönetimi'],
    quote: ['Fiyat Teklifi', 'Müşteriye gönderilecek teklifi hazırlayın'],
    guide: ['Kullanım Kılavuzu', 'Paneli nasıl kullanacağınızı öğrenin'],
    settings: ['Ayarlar', 'Panel tercihleri ve veri yönetimi']
  };

  const dateISO = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const todayISO = () => dateISO(new Date());

  const fmtDate = (iso) => {
    if (!iso) return '—';
    const d = new Date(iso + 'T00:00:00');
    return isNaN(d) ? iso : d.toLocaleDateString('tr-TR', { day: '2-digit', month: 'short', year: 'numeric' });
  };
  const fmtMoney = (v) => v ? Number(v).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ₺' : '—';
  const uid = () => 'yp_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  const escapeHTML = (s = '') => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hash = (s) => { let h = 5381; for (let i = 0; i < String(s).length; i++) h = ((h << 5) + h) ^ s.charCodeAt(i); return 'h_' + (h >>> 0).toString(36); };
  const amount = (c) => { const n = Number(c.tutar); return isFinite(n) && n > 0 ? n : 0; };
  const money = (v) => Number(v || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ₺';
  const harcOf = (c) => c.harc || 'Ödenmedi';
  const harcDateOf = (c) => c.harcSonOdeme || '';
  const tescilOf = (c) => c.tescilTuru || 'Marka Tescili';
  const sinifOf = (c) => {
    const raw = c.siniflar;
    if (Array.isArray(raw)) return raw.map(Number).filter(n => n >= 1 && n <= 45).sort((a, b) => a - b);
    if (typeof raw === 'string') return raw.split(/[^\d]+/).map(Number).filter(n => n >= 1 && n <= 45).sort((a, b) => a - b);
    return [];
  };
  const sinifText = (c) => sinifOf(c).join(', ') || '—';

  /* Sözleşme bitiş tarihine göre kalan gün ve uyarı seviyesi */
  function getExpiryInfo(c) {
    if (!c.bitisTarihi) return { days: null, level: 'none', text: 'Tarih yok', short: '—' };
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const end = new Date(c.bitisTarihi + 'T00:00:00');
    if (isNaN(end)) return { days: null, level: 'none', text: 'Geçersiz tarih', short: '—' };
    const days = Math.ceil((end - today) / 86400000);
    if (days < 0) return { days, level: 'expired', text: `Süresi ${Math.abs(days)} gün önce doldu`, short: `${Math.abs(days)} gün gecikti` };
    if (days === 0) return { days, level: 'soon', text: 'Süre bugün doluyor', short: 'Bugün doluyor' };
    if (days <= 30) return { days, level: 'soon', text: `Bitmesine ${days} gün kaldı`, short: `${days} gün kaldı` };
    if (days <= 60) return { days, level: 'renew', text: `Yenilemeye ${days} gün kaldı`, short: `${days} gün kaldı` };
    return { days, level: 'ok', text: `Süresine ${days} gün kaldı`, short: fmtDate(c.bitisTarihi) };
  }

  /* Uyarı veren sözleşmeler (dolan + 60 gün içinde biten) */
  function getAlerts() {
    return state.contracts
      .map(c => ({ contract: c, info: getExpiryInfo(c) }))
      .filter(x => ['expired', 'soon', 'renew'].includes(x.info.level))
      .sort((a, b) => (a.info.days ?? 9999) - (b.info.days ?? 9999));
  }
  const isUrgent = (level) => level === 'expired' || level === 'soon';

  /* ---------- 2. UYGULAMA DURUMU ---------- */
  const state = {
    contracts: [],
    users: [],
    currentUser: null,
    settings: { theme: 'light', animations: true, readAlerts: [], desktopNotif: false, harcRemindDays: 7, contractRemindDays: 180, lastNotified: {}, importUpdate: true, rememberMe: false, cloudMigrated: false },
    filters: { durum: '', odeme: '', borc: '', sure: '', tescil: '', search: '' },
    harcFilter: '',
    sort: { key: 'createdAt', dir: 'desc' },
    currentView: 'dashboard',
    editId: null,
    viewId: null,
    waId: null,
    waIds: null,
    confirmAction: null
  };

  /* ---------- 3. KALICI DEPOLAMA ---------- */
  function loadData() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      state.contracts = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(state.contracts)) state.contracts = [];
    } catch (e) {
      console.warn('Veri okunamadı:', e);
      state.contracts = [];
    }
    try {
      const s = localStorage.getItem(SETTINGS_KEY);
      if (s) Object.assign(state.settings, JSON.parse(s));
    } catch (e) { /* varsayılan ayarlar kullanılır */ }
  }

  function saveContracts() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.contracts));
      updateStorageBadge();
    } catch (e) {
      toast('error', 'Kayıt başarısız', 'Depolama alanı dolu olabilir.');
    }
    if (cloud.ready && cloud.auth.currentUser) cloudPersist();
  }
  function saveSettings() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings)); } catch (e) { /* yoksay */ }
  }
  function updateStorageBadge() {
    const badge = $('#storageBadge');
    if (badge) { badge.textContent = state.contracts.length + ' kayıt'; badge.className = 'badge badge--green'; }
  }

  /* ---------- 3a. FIREBASE BULUT MODU ---------- */
  function initCloud() {
    if (!FB_CONFIG.enabled || typeof firebase === 'undefined') return false;
    try {
      const cfg = {
        apiKey: FB_CONFIG.apiKey, authDomain: FB_CONFIG.authDomain,
        projectId: FB_CONFIG.projectId, storageBucket: FB_CONFIG.storageBucket,
        messagingSenderId: FB_CONFIG.messagingSenderId, appId: FB_CONFIG.appId
      };
      if (!cfg.apiKey || !cfg.projectId || !cfg.appId) return false;
      cloud.app = firebase.initializeApp(cfg);
      cloud.auth = cloud.app.auth();
      cloud.db = cloud.app.firestore();
      cloud.ready = true;
      return true;
    } catch (e) {
      console.warn('Firebase başlatılamadı, yerel mod kullanılacak:', e);
      return false;
    }
  }
  function cloudEmail(username) {
    return `${String(username).toLocaleLowerCase('tr-TR')}@yenilikpatent.app`;
  }
  function cloudName(username) {
    const u = String(username).toLocaleLowerCase('tr-TR');
    return u === 'onur' ? 'Onur' : u === 'dilek' ? 'Dilek' : username;
  }
  async function cloudSignIn(username, password, create = false) {
    const email = cloudEmail(username);
    return create
      ? cloud.auth.createUserWithEmailAndPassword(email, password)
      : cloud.auth.signInWithEmailAndPassword(email, password);
  }
  function subscribeCloud() {
    if (!cloud.ready || cloud.unsub) return;
    cloud.unsub = cloud.db.collection('sozlesmeler').onSnapshot(snapshot => {
      const docs = {};
      snapshot.forEach(d => { docs[d.id] = { id: d.id, ...d.data() }; });
      cloud.cache = docs;
      if (cloud.writing) return;
      if (!Object.keys(docs).length && state.contracts.length && !state.settings.cloudMigrated) {
        state.settings.cloudMigrated = true;
        saveSettings();
        cloudPersist();
        return;
      }
      state.contracts = Object.values(docs).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      renderAll();
    }, err => toast('error', 'Bulut okunamadı', err.message));
  }
  function stableValue(v) {
    if (Array.isArray(v)) return v.map(stableValue);
    if (v && typeof v === 'object') {
      const out = {};
      Object.keys(v).sort().forEach(k => { out[k] = stableValue(v[k]); });
      return out;
    }
    return v;
  }
  async function cloudPersist() {
    if (!cloud.ready || !cloud.auth.currentUser || cloud.writing) return;
    cloud.writing = true;
    try {
      const changes = state.contracts.filter(c => !cloud.cache[c.id] ||
        JSON.stringify(stableValue(cloud.cache[c.id])) !== JSON.stringify(stableValue(c)));
      const ids = new Set(state.contracts.map(c => c.id));
      const removed = Object.keys(cloud.cache).filter(id => !ids.has(id));
      if (!changes.length && !removed.length) return;
      const batch = cloud.db.batch();
      const col = cloud.db.collection('sozlesmeler');
      changes.forEach(c => {
        const { id, ...data } = c;
        batch.set(col.doc(id), data, { merge: true });
      });
      removed.forEach(id => batch.delete(col.doc(id)));
      await batch.commit();
    } catch (e) {
      toast('error', 'Bulut kaydedilemedi', e.message);
    } finally {
      cloud.writing = false;
    }
  }
  function updateCloudStatus() {
    const badge = $('#cloudBadge');
    const text = $('#cloudStatusText');
    if (!badge || !text) return;
    if (cloud.ready && cloud.auth.currentUser) {
      badge.textContent = 'Bağlı';
      badge.className = 'badge badge--green';
      text.textContent = `Firebase · ${cloud.auth.currentUser.email} · tüm cihazlarda ortak veri`;
    } else if (cloud.ready) {
      badge.textContent = 'Bulut hazır';
      badge.className = 'badge badge--orange';
      text.textContent = 'Giriş yapıldığında sözleşmeler buluttan yüklenecek.';
    } else {
      badge.textContent = 'Yerel';
      badge.className = 'badge badge--gray';
      text.textContent = 'Yerel mod — veriler bu cihazda (firebase-config.js boş).';
    }
  }

  /* ---------- 3b. KULLANICI & OTURUM ---------- */
  function seedUsers() {
    state.users = [
      { id: uid(), name: 'Onur', username: 'Onur', pass: hash('onur1234'), role: 'admin' },
      { id: uid(), name: 'Dilek', username: 'Dilek', pass: hash('dilek1234'), role: 'admin' }
    ];
    saveUsers();
  }
  function loadUsers() {
    try {
      const raw = localStorage.getItem(USERS_KEY);
      state.users = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(state.users) || !state.users.length) seedUsers();
    } catch (e) { seedUsers(); }
  }
  function saveUsers() {
    try { localStorage.setItem(USERS_KEY, JSON.stringify(state.users)); } catch (e) { /* yoksay */ }
    renderUserList();
  }
  function restoreSession() {
    const id = sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(PERSIST_KEY);
    state.currentUser = state.users.find(u => u.id === id) || null;
  }
  function can(perm) {
    const role = state.currentUser?.role;
    if (!role) return false;
    if (perm === 'admin') return role === 'admin';
    if (perm === 'write') return role === 'admin' || role === 'editor';
    return true;
  }
  function applyPermissions() {
    const role = state.currentUser?.role;
    document.body.classList.toggle('role-viewer', role === 'viewer');
    document.body.classList.toggle('role-editor', role === 'editor');
    $('#currentUserName').textContent = state.currentUser?.name || 'Yenilik Patent';
    $('#currentUserRole').textContent = role ? ROLE_NAMES[role] : 'Oturum açılmadı';
    const usersPanel = $('#usersPanel');
    if (usersPanel) usersPanel.hidden = cloud.ready;
    if (role && role !== 'admin' && state.currentView === 'settings') switchView('dashboard');
  }
  async function doLogin(e) {
    e.preventDefault();
    const username = $('#loginUser').value.trim().toLocaleLowerCase('tr-TR');
    const pass = $('#loginPassword').value;
    const err = $('#loginError');

    if (cloud.ready) {
      try {
        await cloudSignIn(username, pass);
      } catch (e1) {
        const demoPass = ['onur', 'dilek'].includes(username) && pass === username + '1234';
        const missing = e1.code === 'auth/user-not-found' || e1.code === 'auth/invalid-credential';
        if (missing && demoPass) {
          try { await cloudSignIn(username, pass, true); }
          catch (e2) {
            err.textContent = `Firebase hesabı oluşturulamadı: ${e2.message}`;
            err.hidden = false;
            return;
          }
        } else {
          err.textContent = 'Kullanıcı adı veya şifre hatalı. Lütfen tekrar deneyin.';
          err.hidden = false;
          return;
        }
      }
      err.hidden = true;
      state.currentUser = { id: cloudEmail(username), name: cloudName(username), username, role: 'admin' };
      $('#loginScreen').hidden = true;
      $('#loginForm').reset();
      applyPermissions();
      subscribeCloud();
      updateCloudStatus();
      renderAll();
      checkReminders(false);
      toast('success', 'Hoş geldiniz', `${cloudName(username)} · bulut veriler yüklendi.`);
      return;
    }

    const user = state.users.find(u => String(u.username || u.name).toLocaleLowerCase('tr-TR') === username && u.pass === hash(pass));
    if (!user) {
      err.textContent = 'Kullanıcı adı veya şifre hatalı. Lütfen tekrar deneyin.';
      err.hidden = false;
      return;
    }
    err.hidden = true;
    const remember = $('#rememberMe').checked;
    state.currentUser = user;
    sessionStorage.setItem(SESSION_KEY, user.id);
    if (remember) localStorage.setItem(PERSIST_KEY, user.id);
    else localStorage.removeItem(PERSIST_KEY);
    state.settings.rememberMe = remember;
    saveSettings();
    $('#loginScreen').hidden = true;
    $('#loginForm').reset();
    applyPermissions();
    renderAll();
    checkReminders(false);
    toast('success', 'Hoş geldiniz', `${user.name} olarak giriş yapıldı.`);
  }
  function doLogout() {
    sessionStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(PERSIST_KEY);
    if (cloud.ready && cloud.auth.currentUser) {
      if (cloud.unsub) { cloud.unsub(); cloud.unsub = null; }
      cloud.auth.signOut();
      cloud.cache = {};
    }
    state.currentUser = null;
    updateCloudStatus();
    $('#loginScreen').hidden = false;
    closeNotificationPanel();
    applyPermissions();
    switchView('dashboard');
    toast('info', 'Çıkış yapıldı', 'Oturumunuz sonlandırıldı.');
  }
  function renderUserList() {
    const box = $('#userList');
    if (!box || !state.users.length) return;
    box.innerHTML = state.users.map(u => `
      <div class="user-row">
        <div class="user-row__icon">${escapeHTML(u.name.slice(0, 2).toUpperCase())}</div>
        <div class="user-row__info"><strong>${escapeHTML(u.name)}${u.id === state.currentUser?.id ? ' (Siz)' : ''}</strong><span>@${escapeHTML(u.username || u.name)}</span></div>
        <span class="badge ${ROLE_BADGES[u.role] || 'badge--gray'}">${ROLE_NAMES[u.role] || u.role}</span>
        <button class="user-delete" data-uid="${u.id}" title="Kullanıcıyı sil" aria-label="Kullanıcıyı sil">✕</button>
      </div>`).join('');
    $$('.user-delete', box).forEach(btn => btn.addEventListener('click', () => {
      const u = state.users.find(x => x.id === btn.dataset.uid);
      if (!u || !can('admin')) return;
      if (u.id === state.currentUser?.id) { toast('error', 'İşlem engellendi', 'Kendi hesabınızı silemezsiniz.'); return; }
      if (u.role === 'admin' && state.users.filter(x => x.role === 'admin').length <= 1) {
        toast('error', 'İşlem engellendi', 'Son yönetici hesabı silinemez.'); return;
      }
      askConfirm('Kullanıcı silinsin mi?', `${u.name} hesabı kaldırılacak.`, () => {
        state.users = state.users.filter(x => x.id !== u.id);
        saveUsers();
        toast('success', 'Kullanıcı silindi', `${u.name} hesabı kaldırıldı.`);
      });
    }));
  }

  /* ---------- 4. BİLDİRİMLER (TOAST) ---------- */
  function toast(type, title, message = '') {
    const icons = { success: '✅', error: '❌', info: 'ℹ️' };
    const el = document.createElement('div');
    el.className = 'toast' + (type === 'success' ? '' : ` toast--${type}`);
    el.innerHTML = `<div class="toast__icon">${icons[type] || 'ℹ️'}</div>
      <div class="toast__body"><strong>${escapeHTML(title)}</strong><span>${escapeHTML(message)}</span></div>`;
    $('#toastStack').appendChild(el);
    setTimeout(() => {
      el.classList.add('out');
      setTimeout(() => el.remove(), 350);
    }, 3200);
  }

  /* ---------- 5. SAYI SAYICI ANİMASYONU ---------- */
  function animateValue(el, target) {
    if (!state.settings.animations) { el.textContent = target; return; }
    const start = parseInt(el.textContent.replace(/\D/g, ''), 10) || 0;
    if (start === target) return;
    const duration = 850;
    const t0 = performance.now();
    const step = (now) => {
      const p = Math.min((now - t0) / duration, 1);
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = Math.round(start + (target - start) * eased);
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /* ---------- 6. İSTATİSTİKLERİ HESAPLA ---------- */
  function getCounts() {
    const c = state.contracts;
    const by = (key, val) => c.filter(x => x[key] === val).length;
    return {
      total: c.length,
      'başvuruda': by('durum', 'Başvuruda'),
      'tamamlanan': by('durum', 'Tamamlanan'),
      'kontrolde': by('durum', 'Kontrolde'),
      'ödemeAlındı': by('odeme', 'Alındı'),
      'ödemeAlınmadı': by('odeme', 'Alınmadı'),
      'borçlu': by('borc', 'Borçlu'),
      'borçluDeğil': by('borc', 'Borçlu Değil')
    };
  }

  function renderStats() {
    const counts = getCounts();
    // Kart sayaçları
    $$('[data-count]').forEach(el => animateValue(el, counts[el.dataset.count] ?? 0));
    $('#navCount').textContent = counts.total;
    $('#listCount').textContent = counts.total;
    $('#harcCount').textContent = state.contracts.filter(c => harcOf(c) === 'Ödenmedi').length;

    // Çubuk grafik (dashboard)
    const max = Math.max(counts['başvuruda'], counts['tamamlanan'], counts['kontrolde'], counts['ödemeAlındı'], counts['borçlu'], 1);
    $$('[data-bar]').forEach(bar => {
      const v = counts[bar.dataset.bar] ?? 0;
      bar.style.width = (v / max * 100) + '%';
    });
    $$('[data-bar-num]').forEach(el => { el.textContent = counts[el.dataset.barNum] ?? 0; });

    renderRecent();
    renderAlerts();
    renderNotifications();
    renderMonthlyChart();
    renderDonut(counts);
    renderDebtTable();
  }

  /* ---------- 6b. SÜRE UYARILARI (PANEL) ---------- */
  function renderAlerts() {
    const list = $('#alertList');
    const badge = $('#alertCountBadge');
    if (!list) return;
    const alerts = getAlerts();
    badge.textContent = alerts.length + ' uyarı';
    badge.className = 'badge ' + (alerts.some(a => isUrgent(a.info.level)) ? 'badge--red' : alerts.length ? 'badge--orange' : 'badge--green');

    if (!alerts.length) {
      list.innerHTML = '<div class="alert-empty">✅ Şu anda süresi dolan veya yenilemesine yaklaşan sözleşme bulunmuyor.</div>';
      return;
    }
    const icons = { expired: '⛔', soon: '⚠️', renew: '🔔' };
    list.innerHTML = alerts.map(({ contract: c, info }) => `
      <div class="alert-item alert-item--${info.level}" data-id="${c.id}">
        <div class="alert-item__icon">${icons[info.level]}</div>
        <div class="alert-item__body">
          <strong>${escapeHTML(c.markaAdi)}</strong>
          <span>${info.text} · ${escapeHTML(c.basvuruNo || 'Başvuru no yok')}</span>
        </div>
        <span class="expiry expiry--${info.level}">${escapeHTML(info.short)}</span>
      </div>`).join('');

    $$('.alert-item', list).forEach(el => el.addEventListener('click', () => openDetail(el.dataset.id)));
  }

  /* ---------- 6c. BİLDİRİM MERKEZİ ---------- */
  function renderNotifications() {
    const box = $('#notificationList');
    const badge = $('#notificationBadge');
    if (!box) return;
    const alerts = getAlerts();
    const read = new Set(state.settings.readAlerts || []);
    const unread = alerts.filter(a => isUrgent(a.info.level) && !read.has(a.contract.id));
    badge.hidden = unread.length === 0;
    badge.textContent = unread.length > 9 ? '9+' : unread.length;

    if (!alerts.length) {
      box.innerHTML = '<div class="notif-empty"><span class="notif-empty__icon">🔕</span>Bildirim bulunmuyor.<br />Sözleşmelere bitiş tarihi ekleyerek uyarı alabilirsiniz.</div>';
      return;
    }
    const icons = { expired: '⛔', soon: '⚠️', renew: '🔔' };
    box.innerHTML = alerts.map(({ contract: c, info }) => `
      <div class="notif-item notif-item--${info.level} ${isUrgent(info.level) && !read.has(c.id) ? 'unread' : ''}" data-id="${c.id}">
        <div class="notif-item__icon">${icons[info.level]}</div>
        <div class="notif-item__body">
          <strong>${escapeHTML(c.markaAdi)}</strong>
          <span>${info.text}</span>
        </div>
      </div>`).join('');

    $$('.notif-item', box).forEach(el => el.addEventListener('click', () => {
      closeNotificationPanel();
      openDetail(el.dataset.id);
    }));
  }

  function openNotificationPanel() {
    const p = $('#notificationPanel');
    p.hidden = false;
    $('#notificationBtn').setAttribute('aria-expanded', 'true');
  }
  function closeNotificationPanel() {
    const p = $('#notificationPanel');
    p.hidden = true;
    $('#notificationBtn').setAttribute('aria-expanded', 'false');
  }

  /* ---------- 7. SON EKLENENLER ---------- */
  function renderRecent() {
    const box = $('#recentList');
    const list = [...state.contracts]
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
      .slice(0, 5);
    if (!list.length) {
      box.innerHTML = '<div class="recent-empty">Henüz sözleşme eklenmedi.</div>';
      return;
    }
    box.innerHTML = list.map(c => `
      <div class="recent-item" data-id="${c.id}">
        <div class="recent-item__icon"><svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6zm2 16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z"/></svg></div>
        <div class="recent-item__info">
          <strong>${escapeHTML(c.markaAdi)}</strong>
          <span>${escapeHTML(c.basvuruNo || 'Başvuru no yok')} · ${escapeHTML(c.durum)}</span>
        </div>
        <span class="recent-item__date">${fmtDate(c.tarih)}</span>
        <span class="badge ${STATUS_MAP[c.durum] || 'badge--gray'}">${escapeHTML(c.durum)}</span>
      </div>`).join('');

    $$('.recent-item', box).forEach(item => {
      item.addEventListener('click', () => openDetail(item.dataset.id));
    });
  }

  /* ---------- 8. AYLIK BAŞVURU GRAFİĞİ ---------- */
  function renderMonthlyChart() {
    const box = $('#monthlyChart');
    if (!box) return;
    const now = new Date();
    const months = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      months.push({
        key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`,
        label: d.toLocaleDateString('tr-TR', { month: 'short' })
      });
    }
    const counts = months.map(m => state.contracts.filter(c => (c.tarih || '').startsWith(m.key)).length);
    const max = Math.max(...counts, 1);
    box.innerHTML = months.map((m, i) => `
      <div class="bar-chart__col">
        <div class="bar-chart__bar" style="height:0" data-h="${(counts[i] / max * 100)}%">
          <span>${counts[i]}</span>
        </div>
        <div class="bar-chart__label">${m.label}</div>
      </div>`).join('');
    requestAnimationFrame(() => {
      $$('.bar-chart__bar', box).forEach(b => { b.style.height = b.dataset.h; });
    });
  }

  /* ---------- 9. ÖDEME DONUT GRAFİĞİ ---------- */
  function renderDonut(counts) {
    const donut = $('#paymentDonut');
    const legend = $('#donutLegend');
    if (!donut || !legend) return;
    const paid = counts['ödemeAlındı'];
    const unpaid = counts['ödemeAlınmadı'];
    const total = paid + unpaid;
    const pct = total ? (paid / total) * 100 : 0;
    const deg = pct * 3.6;
    donut.style.background = `conic-gradient(var(--success) 0deg ${deg}deg, var(--warning) ${deg}deg 360deg)`;
    $('#donutCenter').textContent = total;
    legend.innerHTML = `
      <div class="donut-legend__item"><span class="donut-legend__dot" style="background:var(--success)"></span>Ödemesi Alınan<strong>${paid}</strong></div>
      <div class="donut-legend__item"><span class="donut-legend__dot" style="background:var(--warning)"></span>Ödemesi Alınmayan<strong>${unpaid}</strong></div>`;
  }

  /* ---------- 10. BORÇLU SÖZLEŞMELER TABLOSU ---------- */
  function renderDebtTable() {
    const body = $('#debtTableBody');
    if (!body) return;
    const list = state.contracts.filter(c => c.borc === 'Borçlu' || c.odeme === 'Alınmadı');
    if (!list.length) {
      body.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:28px;color:var(--text-muted)">Borçlu veya ödemesi alınmayan sözleşme bulunmuyor. 🎉</td></tr>`;
      return;
    }
    body.innerHTML = list.map(c => `
      <tr>
        <td data-label="Marka Adı"><div class="cell-brand"><span class="cell-brand__dot"></span>${escapeHTML(c.markaAdi)}</div></td>
        <td class="cell-no" data-label="Başvuru No">${escapeHTML(c.basvuruNo || '—')}</td>
        <td class="cell-date" data-label="Tarih">${fmtDate(c.tarih)}</td>
        <td data-label="Durum"><span class="badge ${STATUS_MAP[c.durum] || 'badge--gray'}">${escapeHTML(c.durum)}</span></td>
        <td data-label="Ödeme"><span class="badge ${PAYMENT_MAP[c.odeme] || 'badge--gray'}">${escapeHTML(c.odeme)}</span></td>
        <td data-label="Borç"><span class="badge ${DEBT_MAP[c.borc] || 'badge--gray'}">${escapeHTML(c.borc)}</span></td>
      </tr>`).join('');
  }

  /* ---------- 10b. GELİR & ÖDEME TAKİBİ ---------- */
  function last6Months() {
    const now = new Date();
    const months = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      months.push({
        key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`,
        label: d.toLocaleDateString('tr-TR', { month: 'short' })
      });
    }
    return months;
  }
  function renderFinance() {
    const c = state.contracts;
    const sum = (arr) => arr.reduce((s, x) => s + amount(x), 0);
    const sums = {
      toplam: sum(c),
      odenen: sum(c.filter(x => x.odeme === 'Alındı')),
      odenmeyen: sum(c.filter(x => x.odeme === 'Alınmadı')),
      borc: sum(c.filter(x => x.borc === 'Borçlu'))
    };
    $$('[data-fin]').forEach(el => { el.textContent = money(sums[el.dataset.fin]); });

    const months = last6Months();
    const paidBy = months.map(m => sum(c.filter(x => (x.tarih || '').startsWith(m.key) && x.odeme === 'Alındı')));
    const unpaidBy = months.map(m => sum(c.filter(x => (x.tarih || '').startsWith(m.key) && x.odeme === 'Alınmadı')));
    const max = Math.max(...paidBy, ...unpaidBy, 1);
    const chart = $('#incomeChart');
    if (chart) {
      chart.innerHTML = months.map((m, i) => `
        <div class="income-col">
          <div class="income-bars">
            <div class="income-bar income-bar--paid" style="height:0" data-h="${paidBy[i] / max * 100}%"></div>
            <div class="income-bar income-bar--unpaid" style="height:0" data-h="${unpaidBy[i] / max * 100}%"></div>
          </div>
          <div class="income-col__label">${m.label}</div>
        </div>`).join('');
      requestAnimationFrame(() => $$('.income-bar', chart).forEach(b => { b.style.height = b.dataset.h; }));
    }

    const donut = $('#amountDonut');
    if (donut) {
      const deg = sums.toplam ? (sums.odenen / sums.toplam) * 360 : 0;
      donut.style.background = `conic-gradient(var(--success) 0deg ${deg}deg, var(--warning) ${deg}deg 360deg)`;
      $('#amountDonutCenter').textContent = money(sums.toplam);
      $('#amountLegend').innerHTML = `
        <div class="donut-legend__item"><span class="donut-legend__dot" style="background:var(--success)"></span>Tahsil Edilen<strong>${money(sums.odenen)}</strong></div>
        <div class="donut-legend__item"><span class="donut-legend__dot" style="background:var(--warning)"></span>Tahsil Edilmeyen<strong>${money(sums.odenmeyen)}</strong></div>`;
    }
    $('#debtTotalBadge').textContent = money(sums.borc);

    const body = $('#financeTableBody');
    const empty = $('#financeEmpty');
    const debtList = c.filter(x => x.borc === 'Borçlu' || x.odeme === 'Alınmadı');
    if (!debtList.length) {
      body.innerHTML = '';
      empty.hidden = false;
      return;
    }
    empty.hidden = true;
    body.innerHTML = debtList.map(x => {
      const tel = x.telefon || '';
      return `
      <tr>
        <td data-label="Marka Adı"><div class="cell-brand"><span class="cell-brand__dot"></span>${escapeHTML(x.markaAdi)}</div></td>
        <td class="cell-no" data-label="Başvuru No">${escapeHTML(x.basvuruNo || '—')}</td>
        <td data-label="Telefon">${tel ? `<span class="phone-cell"><a class="phone-link" href="tel:${escapeHTML(tel.replace(/[^\d+]/g, ''))}">${escapeHTML(tel)}</a>${waButton(x)}</span>` : '<span style="color:var(--text-muted)">—</span>'}</td>
        <td class="cell-amount" data-label="Tutar">${money(x.tutar)}</td>
        <td data-label="Ödeme"><span class="badge ${PAYMENT_MAP[x.odeme] || 'badge--gray'}">${escapeHTML(x.odeme)}</span></td>
        <td data-label="Borç"><span class="badge ${DEBT_MAP[x.borc] || 'badge--gray'}">${escapeHTML(x.borc)}</span></td>
        <td data-label="İşlem"><div class="cell-actions" style="gap:6px"><button class="pay-toggle" data-pay="${x.id}" data-perm="write">${x.odeme === 'Alındı' && x.borc === 'Borçlu Değil' ? '↩ Tahsilatı Geri Al' : '✓ Tahsil Edildi & Borç Kapandı'}</button></div></td>
      </tr>`;
    }).join('');
    $$('.pay-toggle', body).forEach(btn => btn.addEventListener('click', () => togglePayment(btn.dataset.pay)));
  }

  function renderHarc() {
    const all = state.contracts;
    const paid = all.filter(x => harcOf(x) === 'Ödendi').length;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const approaching = all.filter(x => {
      if (!x.harcSonOdeme || harcOf(x) === 'Ödendi') return false;
      const d = new Date(x.harcSonOdeme + 'T00:00:00');
      return !isNaN(d) && (d - today) / 86400000 <= 30;
    }).length;
    const counts = { toplam: all.length, odendi: paid, odenmedi: all.length - paid, yaklasan: approaching };
    $$('[data-harc-count]').forEach(el => animateValue(el, counts[el.dataset.harcCount] ?? 0));

    const sel = $('#harcContract');
    if (sel) {
      const current = sel.value;
      sel.innerHTML = '<option value="">Sözleşme seçin...</option>' + all.map(x =>
        `<option value="${x.id}">${escapeHTML(x.markaAdi)} · ${escapeHTML(x.basvuruNo || '—')}</option>`).join('');
      if (current && all.some(x => x.id === current)) sel.value = current;
    }

    const body = $('#harcTableBody');
    const empty = $('#harcEmpty');
    const list = all.filter(x => !state.harcFilter || harcOf(x) === state.harcFilter);
    if (!list.length) { body.innerHTML = ''; empty.hidden = false; return; }
    empty.hidden = true;

    body.innerHTML = list.map(x => {
      let sonText = '—', sonClass = 'expiry--none';
      if (x.harcSonOdeme) {
        const d = new Date(x.harcSonOdeme + 'T00:00:00');
        const days = Math.ceil((d - today) / 86400000);
        if (harcOf(x) === 'Ödendi' || days > 30) { sonText = fmtDate(x.harcSonOdeme); sonClass = 'expiry--ok'; }
        else if (days < 0) { sonText = `${Math.abs(days)} gün gecikti`; sonClass = 'expiry--expired'; }
        else { sonText = `${days} gün kaldı`; sonClass = 'expiry--soon'; }
      }
      return `
      <tr>
        <td class="th-check"><input type="checkbox" class="row-check" data-check="${x.id}" data-perm="write" aria-label="${escapeHTML(x.markaAdi)} seç" /></td>
        <td data-label="Marka Adı"><div class="cell-brand"><span class="cell-brand__dot"></span>${escapeHTML(x.markaAdi)}</div></td>
        <td data-label="Sektör"><span class="cell-address cell-sector">${escapeHTML(x.sektor || '—')}</span></td>
        <td data-label="Sözleşme Durumu"><span class="badge ${STATUS_MAP[x.durum] || 'badge--gray'}">${escapeHTML(x.durum)}</span></td>
        <td data-label="Harç Durumu">
          <select class="harc-select-inline" data-harc-edit="${x.id}" data-perm="write">
            <option value="Ödenmedi" ${harcOf(x) === 'Ödenmedi' ? 'selected' : ''}>Ödenmedi</option>
            <option value="Ödendi" ${harcOf(x) === 'Ödendi' ? 'selected' : ''}>Ödendi</option>
          </select>
        </td>
        <td data-label="Harç Son Ödeme">
          <div class="phone-cell"><input type="date" class="harc-date-inline" data-harc-date="${x.id}" value="${escapeHTML(x.harcSonOdeme || '')}" data-perm="write" /><span class="expiry ${sonClass}">${sonText}</span></div>
        </td>
        <td data-label="İşlem"><div class="cell-actions" style="gap:6px">${x.durum === 'Tamamlanan' ? '<span class="badge badge--green">Tamamlandı</span>' : '<span class="badge badge--red">Harç bekleniyor</span>'}</div></td>
      </tr>`;
    }).join('');

    $$('[data-harc-edit]', body).forEach(el => el.addEventListener('change', e => {
      if (!can('write')) return;
      const c = all.find(x => x.id === e.target.dataset.harcEdit);
      if (!c) return;
      c.harc = e.target.value;
      c.durum = c.harc === 'Ödendi' ? 'Tamamlanan' : 'Kontrolde';
      c.updatedAt = new Date().toISOString();
      saveContracts(); renderAll();
      toast('success', 'Harç durumu güncellendi', `"${c.markaAdi}" → ${c.harc}${c.harc === 'Ödendi' ? ', sözleşme tamamlandı' : ''}`);
    }));
    $$('[data-harc-date]', body).forEach(el => el.addEventListener('change', e => {
      if (!can('write')) return;
      const c = all.find(x => x.id === e.target.dataset.harcDate);
      if (!c) return;
      c.harcSonOdeme = e.target.value;
      c.updatedAt = new Date().toISOString();
      saveContracts(); renderAll();
      toast('success', 'Son ödeme tarihi güncellendi', `"${c.markaAdi}" kaydedildi.`);
    }));
    updateBulkCount();
  }

  function updateBulkCount() {
    const box = $('#selectedCount');
    const all = $('#selectAllHarc');
    const checks = $$('.row-check:not([hidden])');
    if (!box) return;
    const n = checks.filter(c => c.checked).length;
    box.textContent = `${n} kayıt seçili`;
    if (all) { all.checked = checks.length > 0 && n === checks.length; all.indeterminate = n > 0 && n < checks.length; }
  }
  function updateContractBulkCount() {
    const box = $('#contractSelectedCount');
    const all = $('#selectAllContracts');
    const checks = $$('.contract-check:not([hidden])');
    if (!box) return;
    const n = checks.filter(c => c.checked).length;
    box.textContent = `${n} kayıt seçili`;
    if (all) { all.checked = checks.length > 0 && n === checks.length; all.indeterminate = n > 0 && n < checks.length; }
  }
  function bulkContracts(action) {
    const ids = $$('.contract-check:checked').map(c => c.dataset.bulk);
    if (!ids.length) { toast('error', 'Seçim yok', 'Önce işlem yapmak istediğiniz kayıtları seçin.'); return; }
    if (action === 'csv') {
      const list = ids.map(id => state.contracts.find(c => c.id === id)).filter(Boolean);
      downloadCSV(contractsToCSV(list), `yenilik-patent-secili-${todayISO()}.csv`);
      toast('success', 'CSV indirildi', `${list.length} seçili kayıt hazırlandı.`);
      return;
    }
    if (action === 'delete') {
      if (!can('admin')) { toast('error', 'Yetki yok', 'Silme işlemi için yönetici yetkisi gerekir.'); return; }
      askConfirm('Seçili sözleşmeler silinsin mi?', `${ids.length} kayıt kalıcı olarak silinecek.`, () => {
        state.contracts = state.contracts.filter(c => !ids.includes(c.id));
        saveContracts(); renderAll();
        toast('success', 'Kayıtlar silindi', `${ids.length} sözleşme kaldırıldı.`);
      });
      return;
    }
    if (!can('write')) { toast('error', 'Yetki yok', 'Bu işlem için düzenleme yetkisi gerekir.'); return; }
    let n = 0;
    ids.forEach(id => {
      const c = state.contracts.find(x => x.id === id);
      if (!c) return;
      if (action === 'harc' && c.harc !== 'Ödendi') { c.harc = 'Ödendi'; c.durum = 'Tamamlanan'; c.updatedAt = new Date().toISOString(); n++; }
      if (action === 'debt' && c.borc === 'Borçlu') { c.borc = 'Borçlu Değil'; c.odeme = 'Alındı'; c.updatedAt = new Date().toISOString(); n++; }
    });
    if (n) { saveContracts(); renderAll(); toast('success', 'Toplu işlem tamamlandı', `${n} kayıt güncellendi.`); }
    else toast('info', 'Değişiklik yok', 'Seçili kayıtlarda değiştirilecek durum bulunmuyor.');
  }

  function togglePayment(id) {
    if (!can('write')) { toast('error', 'Yetki yok', 'Bu işlem için düzenleme yetkisi gerekir.'); return; }
    const c = state.contracts.find(x => x.id === id);
    if (!c) return;
    const settled = c.odeme === 'Alındı' && c.borc === 'Borçlu Değil';
    if (settled) {
      c.odeme = 'Alınmadı'; c.borc = 'Borçlu';
      toast('info', 'Tahsilat geri alındı', `"${c.markaAdi}" borç ve ödeme açıldı.`);
    } else {
      c.odeme = 'Alındı'; c.borc = 'Borçlu Değil';
      toast('success', 'Tahsilat tamamlandı', `"${c.markaAdi}" ödeme alındı, borç kapandı.`);
    }
    c.updatedAt = new Date().toISOString();
    saveContracts();
    renderAll();
    if ($('#detailOverlay').classList.contains('open') && state.viewId === id) openDetail(id);
  }

  function payDebt(id) {
    if (!can('write')) { toast('error', 'Yetki yok', 'Bu işlem için düzenleme yetkisi gerekir.'); return; }
    const c = state.contracts.find(x => x.id === id);
    if (!c || c.borc !== 'Borçlu') return;
    c.borc = 'Borçlu Değil';
    c.odeme = 'Alındı';
    c.updatedAt = new Date().toISOString();
    saveContracts();
    renderAll();
    if ($('#detailOverlay').classList.contains('open') && state.viewId === id) openDetail(id);
    toast('success', 'Borç ödendi', `"${c.markaAdi}" borcu kapatıldı, ödeme alındı olarak işaretlendi.`);
  }

  /* ---------- 11. SÖZLEŞME TABLOSU (FİLTRE + ARAMA + SIRALAMA) ---------- */
  function getFilteredContracts() {
    const f = state.filters;
    const q = f.search.trim().toLocaleLowerCase('tr-TR');
    let list = state.contracts.filter(c => {
      if (f.durum && c.durum !== f.durum) return false;
      if (f.odeme && c.odeme !== f.odeme) return false;
      if (f.borc && c.borc !== f.borc) return false;
      if (f.sure && getExpiryInfo(c).level !== f.sure) return false;
      if (f.tescil && tescilOf(c) !== f.tescil) return false;
      if (q) {
        const hay = `${c.markaAdi} ${c.basvuruNo} ${c.notlar}`.toLocaleLowerCase('tr-TR');
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const { key, dir } = state.sort;
    list.sort((a, b) => {
      let av = a[key] ?? '', bv = b[key] ?? '';
      if (key === 'tarih') { av = av || ''; bv = bv || ''; }
      const cmp = String(av).localeCompare(String(bv), 'tr-TR', { numeric: true });
      return dir === 'asc' ? cmp : -cmp;
    });
    return list;
  }

  function renderTable() {
    const body = $('#tableBody');
    const empty = $('#emptyState');
    const list = getFilteredContracts();
    const isFiltering = Object.values(state.filters).some(v => v) || state.contracts.length === 0;

    if (!list.length) {
      body.innerHTML = '';
      empty.hidden = false;
      if (state.contracts.length === 0) {
        $('#emptyState h3').textContent = 'Henüz sözleşme yok';
        $('#emptyState p').textContent = 'İlk sözleşmenizi ekleyerek başlayın.';
        $('#addBtnEmpty').style.display = '';
      } else {
        $('#emptyState h3').textContent = 'Sonuç bulunamadı';
        $('#emptyState p').textContent = 'Arama veya filtre kriterlerinizi değiştirin.';
        $('#addBtnEmpty').style.display = 'none';
      }
      return;
    }
    empty.hidden = true;

    body.innerHTML = list.map((c, i) => {
      const exp = getExpiryInfo(c);
      const tel = c.telefon || '';
      const telHref = tel.replace(/[^\d+]/g, '');
      return `
      <tr style="animation-delay:${Math.min(i * 35, 350)}ms">
        <td class="th-check"><input type="checkbox" class="row-check contract-check" data-bulk="${c.id}" data-perm="write" aria-label="${escapeHTML(c.markaAdi)} seç" /></td>
        <td data-label="Marka Adı"><div class="cell-brand"><span class="cell-brand__dot"></span>${escapeHTML(c.markaAdi)}</div></td>
        <td class="cell-no" data-label="Başvuru No">${escapeHTML(c.basvuruNo || '—')}</td>
        <td data-label="Telefon">${tel ? `<span class="phone-cell"><a class="phone-link" href="tel:${escapeHTML(telHref)}">${escapeHTML(tel)}</a>${waButton(c)}</span>` : '<span style="color:var(--text-muted)">—</span>'}</td>
        <td class="cell-date" data-label="Tarih">${fmtDate(c.tarih)}</td>
        <td data-label="Süre"><span class="expiry expiry--${exp.level}">${escapeHTML(exp.short)}</span></td>
        <td data-label="Harç"><span class="badge ${HARC_MAP[harcOf(c)] || 'badge--gray'}">${escapeHTML(harcOf(c))}</span></td>
        <td data-label="Durum"><span class="badge ${STATUS_MAP[c.durum] || 'badge--gray'}">${escapeHTML(c.durum)}</span></td>
        <td data-label="Ödeme"><span class="badge ${PAYMENT_MAP[c.odeme] || 'badge--gray'}">${escapeHTML(c.odeme)}</span></td>
        <td data-label="Borç"><span class="badge ${DEBT_MAP[c.borc] || 'badge--gray'}">${escapeHTML(c.borc)}</span></td>
        <td data-label="Tescil / Sınıflar"><span class="cell-address" title="${escapeHTML(sinifText(c))}"><b>${escapeHTML(tescilOf(c))}</b><br />${escapeHTML(sinifText(c))}</span></td>
        <td>
          <div class="cell-actions">
            <button class="action-btn action-btn--view" data-act="view" data-id="${c.id}" title="Detay" aria-label="Detay">
              <svg viewBox="0 0 24 24"><path d="M12 5C7 5 2.73 8.11 1 12c1.73 3.89 6 7 11 7s9.27-3.11 11-7c-1.73-3.89-6-7-11-7zm0 12a5 5 0 1 1 0-10 5 5 0 0 1 0 10zm0-8a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"/></svg>
            </button>
            <button class="action-btn action-btn--copy" data-act="copy" data-id="${c.id}" data-perm="write" title="Sözleşmeyi kopyala" aria-label="Sözleşmeyi kopyala"><svg viewBox="0 0 24 24"><path d="M16 1H4a2 2 0 0 0-2 2v14h2V3h12V1zm3 4H8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2zm0 16H8V7h11v14z"/></svg></button>
            <button class="action-btn action-btn--pdf" data-act="pdf" data-id="${c.id}" title="PDF / Yazdır" aria-label="PDF / Yazdır">
              <svg viewBox="0 0 24 24"><path d="M19 8H5a3 3 0 0 0-3 3v6a3 3 0 0 0 3 3h14a3 3 0 0 0 3-3v-6a3 3 0 0 0-3-3zm1 9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v6zM6 2h12v5h-2V4H8v3H6V2zm2 10h8v2H8v-2zm0 4h5v2H8v-2z"/></svg>
            </button>
            ${c.borc === 'Borçlu' ? `<button class="action-btn action-btn--paydebt" data-perm="write" data-paydebt="${c.id}" title="Borcu ödendi olarak işaretle" aria-label="Borcu ödendi olarak işaretle"><svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm-1.2 14.5L6 11.7l1.4-1.4 3.4 3.4 7.2-7.2L19.4 8l-8.6 8.5z"/></svg></button>` : ''}
            <button class="action-btn action-btn--edit" data-perm="write" data-act="edit" data-id="${c.id}" title="Düzenle" aria-label="Düzenle">
              <svg viewBox="0 0 24 24"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>
            </button>
            <button class="action-btn action-btn--delete" data-perm="admin" data-act="delete" data-id="${c.id}" title="Sil" aria-label="Sil">
              <svg viewBox="0 0 24 24"><path d="M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>
            </button>
          </div>
        </td>
      </tr>`;
    }).join('');

    $$('[data-act]', body).forEach(btn => {
      btn.addEventListener('click', () => {
        const c = state.contracts.find(x => x.id === btn.dataset.id);
        if (!c) return;
        if (btn.dataset.act === 'view') openDetail(c.id);
        else if (btn.dataset.act === 'copy') { if (can('write')) copyContract(c.id); }
        else if (btn.dataset.act === 'pdf') printContract(c.id);
        else if (btn.dataset.act === 'edit') { if (can('write')) openModal(c); }
        else if (btn.dataset.act === 'delete' && can('admin')) askConfirm(
          'Sözleşme silinsin mi?',
          `“${c.markaAdi}” kaydını silmek üzeresiniz. Bu işlem geri alınamaz.`,
          () => {
            state.contracts = state.contracts.filter(x => x.id !== c.id);
            saveContracts();
            renderAll();
            toast('success', 'Sözleşme silindi', `"${c.markaAdi}" kaydı kaldırıldı.`);
          }
        );
      });
    });
    updateContractBulkCount();
  }

  /* ---------- 12. TÜM GÖRÜNÜMLERİ YENİLE ---------- */
  function renderAll() {
    renderStats();
    renderTable();
    renderFinance();
    renderHarc();
    updateStorageBadge();
    animateObserved();
  }

  /* ---------- 13. GÖRÜNÜM DEĞİŞTİRME ---------- */
  function switchView(name) {
    state.currentView = name;
    $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + name));
    $$('.nav__item').forEach(n => n.classList.toggle('active', n.dataset.view === name));
    const [title, sub] = VIEW_TITLES[name] || ['', ''];
    $('#pageTitle').textContent = title;
    $('#pageSubtitle').textContent = sub;
    document.title = `${title} — Yenilik Patent`;
    if (name === 'dashboard') renderStats();
    if (name === 'contracts') renderTable();
    if (name === 'reports') { renderMonthlyChart(); renderDonut(getCounts()); renderDebtTable(); }
    if (name === 'finance') renderFinance();
    if (name === 'harc') renderHarc();
    if (name === 'quote') renderQuote();
    if (window.innerWidth <= 900) {
      $('#sidebar').classList.add('collapsed');
      $('#sidebarBackdrop').classList.remove('show');
    }
    closeNotificationPanel();
    $('.content').scrollTop = 0;
    animateObserved();
  }

  /* ---------- 14. ANİMASYON GÖZLEMCİSİ ---------- */
  let observer;
  function initObserver() {
    if (!('IntersectionObserver' in window)) {
      $$('[data-animate]').forEach(el => el.classList.add('animate-in'));
      return;
    }
    observer = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          const delay = (parseInt(entry.target.dataset.animate, 10) || 0) * 70;
          setTimeout(() => entry.target.classList.add('animate-in'), state.settings.animations ? delay : 0);
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: .08 });
    $$('[data-animate]').forEach(el => observer.observe(el));
  }
  function animateObserved() {
    if (!observer) return;
    $$('[data-animate]:not(.animate-in)').forEach(el => observer.observe(el));
  }

  /* ---------- 15. MODAL YÖNETİMİ ---------- */
  function openOverlay(sel) {
    const el = $(sel);
    el.hidden = false;
    requestAnimationFrame(() => el.classList.add('open'));
    document.body.style.overflow = 'hidden';
  }
  function closeOverlay(sel) {
    const el = $(sel);
    el.classList.remove('open');
    setTimeout(() => { el.hidden = true; }, 300);
    if (!$$('.modal-overlay.open').length && !$$('.modal-overlay:not([hidden])').length) {
      document.body.style.overflow = '';
    }
  }

  function renderSinifCheckboxes() {
    const build = (box, from, to) => {
      const el = $(box);
      if (!el) return;
      let html = '';
      for (let i = from; i <= to; i++) {
        html += `<label class="sinif-chip"><input type="checkbox" name="siniflar" value="${i}" /><span>${i}</span></label>`;
      }
      el.innerHTML = html;
    };
    build('#sinifTicaret', 1, 35);
    build('#sinifHizmet', 35, 45);
  }
  function applyOwnerFields(type) {
    $$('.owner-block').forEach(el => { el.hidden = el.dataset.owner !== type; });
  }

  function loadDraft() {
    try { return JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); }
    catch (e) { return null; }
  }
  function saveDraft() {
    if (state.editId || $('#modalOverlay').hidden) return;
    const names = ['markaAdi', 'basvuruNo', 'telefon', 'adres', 'sektor', 'tescilTuru', 'sahipTuru', 'adSoyad', 'tcNo', 'dogumTarihi', 'ticariUnvan', 'vergiNo', 'vergiDairesi', 'tarih', 'bitisTarihi', 'durum', 'harc', 'harcSonOdeme', 'odeme', 'borc', 'tutar', 'notlar'];
    const data = {};
    let any = false;
    names.forEach(n => {
      const el = $(`[name="${n}"]`);
      if (!el) return;
      data[n] = el.value;
      if (el.value.trim()) any = true;
    });
    const checked = $$('[name="siniflar"]:checked').map(el => Number(el.value));
    if (checked.length) { data.siniflar = checked; any = true; }
    if (!any) return;
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(data)); $('#clearDraftBtn').hidden = false; }
    catch (e) { /* depolama dolu olabilir */ }
  }
  function clearDraft(notify = true) {
    localStorage.removeItem(DRAFT_KEY);
    const btn = $('#clearDraftBtn');
    if (btn) btn.hidden = true;
    if (notify) toast('info', 'Taslak silindi', 'Form temizlendi.');
  }
  function copyContract(id) {
    const c = state.contracts.find(x => x.id === id);
    if (!c) return;
    const copy = {
      ...c, basvuruNo: '', tarih: todayISO(),
      durum: 'Başvuruda', harc: 'Ödenmedi', harcSonOdeme: '', odeme: 'Alındı', borc: 'Borçlu Değil'
    };
    openModal(copy, true);
    toast('info', 'Kopya hazır', 'Bilgileri kontrol edip yeni sözleşme olarak kaydedin.');
  }

  function openModal(contract = null, isCopy = false) {
    const form = $('#contractForm');
    form.reset();
    $$('.field.invalid').forEach(f => f.classList.remove('invalid'));
    state.editId = (contract && !isCopy) ? contract.id : null;

    $('#modalTitle').textContent = isCopy ? 'Sözleşmeyi Kopyala' : (contract ? 'Sözleşmeyi Düzenle' : 'Yeni Sözleşme Ekle');
    $('#modalSubtitle').textContent = isCopy ? 'Kopyayı düzenleyip kaydedin' : (contract ? 'Bilgileri güncelleyip kaydedin' : 'Sözleşme bilgilerini doldurun');
    $('#modalIcon').textContent = isCopy ? '⧉' : (contract ? '✎' : '＋');
    $('#modalSubmit').innerHTML = isCopy ? '💾 Kopyayı Kaydet' : (contract ? '💾 Güncelle' : '💾 Kaydet');

    if (contract) {
      $('#contractId').value = '';
      $('#markaAdi').value = contract.markaAdi || '';
      $('#basvuruNo').value = contract.basvuruNo || '';
      $('#telefon').value = contract.telefon || '';
      $('#adres').value = contract.adres || '';
      $('#sektor').value = contract.sektor || '';
      $('#tescilTuru').value = tescilOf(contract);
      $('#sahipTuru').value = contract.sahipTuru || 'Şahıs';
      $('#adSoyad').value = contract.adSoyad || '';
      $('#tcNo').value = contract.tcNo || '';
      $('#dogumTarihi').value = contract.dogumTarihi || '';
      $('#ticariUnvan').value = contract.ticariUnvan || '';
      $('#vergiNo').value = contract.vergiNo || '';
      $('#vergiDairesi').value = contract.vergiDairesi || '';
      const selected = new Set(sinifOf(contract));
      $$('[name="siniflar"]').forEach(el => { el.checked = selected.has(Number(el.value)); });
      applyOwnerFields($('#sahipTuru').value);
      $('#harc').value = harcOf(contract);
      $('#harcSonOdeme').value = harcDateOf(contract);
      $('#tarih').value = contract.tarih || '';
      $('#bitisTarihi').value = contract.bitisTarihi || '';
      $('#durum').value = contract.durum || 'Kontrolde';
      $('#odeme').value = contract.odeme || 'Alındı';
      $('#borc').value = contract.borc || 'Borçlu Değil';
      $('#tutar').value = contract.tutar || '';
      $('#notlar').value = contract.notlar || '';
    } else {
      $('#contractId').value = '';
      $('#sektor').value = '';
      $('#tescilTuru').value = 'Marka Tescili';
      $('#sahipTuru').value = 'Şahıs';
      ['adSoyad', 'tcNo', 'dogumTarihi', 'ticariUnvan', 'vergiNo', 'vergiDairesi'].forEach(id => { $('#' + id).value = ''; });
      $$('[name="siniflar"]').forEach(el => { el.checked = false; });
      applyOwnerFields('Şahıs');
      $('#harc').value = 'Ödenmedi';
      $('#harcSonOdeme').value = '';
      $('#tarih').value = todayISO();
      const defEnd = new Date(); defEnd.setFullYear(defEnd.getFullYear() + 1);
      $('#bitisTarihi').value = dateISO(defEnd);
      const draft = loadDraft();
      if (draft) {
        Object.keys(draft).forEach(n => {
          if (n === 'siniflar') return;
          const el = $(`[name="${n}"]`);
          if (el) el.value = draft[n] || '';
        });
        const sel = new Set(draft.siniflar || []);
        $$('[name="siniflar"]').forEach(el => { el.checked = sel.has(Number(el.value)); });
        applyOwnerFields($('#sahipTuru').value);
        toast('info', 'Taslak geri yüklendi', 'Kaldığınız yerden devam edebilirsiniz.');
      }
    }
    $('#clearDraftBtn').hidden = !(state.editId === null && !isCopy && !!localStorage.getItem(DRAFT_KEY));
    openOverlay('#modalOverlay');
    setTimeout(() => $('#markaAdi').focus(), 350);
  }

  function closeModal() {
    closeOverlay('#modalOverlay');
    state.editId = null;
  }

  function submitForm(e) {
    e.preventDefault();
    if (!can('write')) { toast('error', 'Yetki yok', 'Bu işlem için düzenleme yetkisi gerekir.'); return; }
    const form = e.target;
    let valid = true;
    $$('.field.invalid', form).forEach(f => f.classList.remove('invalid'));
    ['markaAdi', 'tarih'].forEach(name => {
      const input = form.querySelector(`[name="${name}"]`);
      if (!input.value.trim()) { input.closest('.field').classList.add('invalid'); valid = false; }
    });
    if (!valid) { toast('error', 'Eksik bilgi', 'Zorunlu alanları doldurun.'); return; }

    const harc = $('#harc').value;
    let durum = harc === 'Ödendi' ? 'Tamamlanan' : ($('#durum').value || 'Başvuruda');
    if (!state.editId && harc !== 'Ödendi') durum = 'Başvuruda';
    if (harc !== 'Ödendi' && durum === 'Tamamlanan') durum = 'Kontrolde';
    const data = {
      markaAdi: $('#markaAdi').value.trim(),
      basvuruNo: $('#basvuruNo').value.trim(),
      telefon: $('#telefon').value.trim(),
      adres: $('#adres').value.trim(),
      sektor: $('#sektor').value,
      tescilTuru: $('#tescilTuru').value,
      sahipTuru: $('#sahipTuru').value,
      adSoyad: $('#adSoyad').value.trim(),
      tcNo: $('#tcNo').value.trim(),
      dogumTarihi: $('#dogumTarihi').value,
      ticariUnvan: $('#ticariUnvan').value.trim(),
      vergiNo: $('#vergiNo').value.trim(),
      vergiDairesi: $('#vergiDairesi').value.trim(),
      siniflar: $$('[name="siniflar"]:checked').map(el => Number(el.value)),
      tarih: $('#tarih').value,
      bitisTarihi: $('#bitisTarihi').value,
      durum,
      harc,
      harcSonOdeme: $('#harcSonOdeme').value,
      odeme: $('#odeme').value,
      borc: $('#borc').value,
      tutar: $('#tutar').value,
      notlar: $('#notlar').value.trim()
    };

    if (state.editId) {
      const idx = state.contracts.findIndex(c => c.id === state.editId);
      if (idx > -1) {
        state.contracts[idx] = { ...state.contracts[idx], ...data, updatedAt: new Date().toISOString() };
        toast('success', 'Sözleşme güncellendi', `"${data.markaAdi}" bilgileri kaydedildi.`);
      }
    } else {
      state.contracts.unshift({
        id: uid(), ...data, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
      });
      toast('success', 'Sözleşme eklendi', `"${data.markaAdi}" listeye eklendi.`);
    }
    saveContracts();
    clearDraft(false);
    closeModal();
    renderAll();
  }

  /* ---------- 16. DETAY MODALI ---------- */
  function openDetail(id) {
    const c = state.contracts.find(x => x.id === id);
    if (!c) return;
    state.viewId = id;
    $('#detailSubtitle').textContent = c.basvuruNo || 'Kayıt bilgileri';
    $('#detailBody').innerHTML = `
      <div class="detail-grid">
        <div class="detail-item"><span>Marka Adı</span><strong>${escapeHTML(c.markaAdi)}</strong></div>
        <div class="detail-item"><span>Başvuru Numarası</span><strong>${escapeHTML(c.basvuruNo || '—')}</strong></div>
        <div class="detail-item"><span>Marka Sahibi Telefonu</span>${c.telefon ? `<span class="phone-cell"><a class="phone-link" href="tel:${escapeHTML(c.telefon.replace(/[^\d+]/g, ''))}">${escapeHTML(c.telefon)}</a>${waButton(c)}</span>` : '<strong>—</strong>'}</div>
        <div class="detail-item detail-item--full"><span>Marka Sahibi Adresi</span><strong style="font-weight:500;line-height:1.6">${escapeHTML(c.adres || 'Adres eklenmemiş.')}</strong></div>
        <div class="detail-item"><span>Sektör</span><strong>${escapeHTML(c.sektor || '—')}</strong></div>
        <div class="detail-item"><span>Tescil Türü</span><strong>${escapeHTML(tescilOf(c))}</strong></div>
        <div class="detail-item"><span>Sınıflar</span><strong>${escapeHTML(sinifText(c))}</strong></div>
        <div class="detail-item"><span>Başvuru Sahibi</span><strong>${escapeHTML(c.sahipTuru || 'Şahıs')}</strong></div>
        ${(c.sahipTuru || 'Şahıs') === 'Şahıs'
          ? `<div class="detail-item"><span>Ad Soyad</span><strong>${escapeHTML(c.adSoyad || '—')}</strong></div>
             <div class="detail-item"><span>TC Kimlik No</span><strong>${escapeHTML(c.tcNo || '—')}</strong></div>
             <div class="detail-item"><span>Doğum Tarihi</span><strong>${c.dogumTarihi ? fmtDate(c.dogumTarihi) : '—'}</strong></div>`
          : `<div class="detail-item"><span>Ticari Ünvan</span><strong>${escapeHTML(c.ticariUnvan || '—')}</strong></div>
             <div class="detail-item"><span>Vergi No</span><strong>${escapeHTML(c.vergiNo || '—')}</strong></div>
             <div class="detail-item"><span>Vergi Dairesi</span><strong>${escapeHTML(c.vergiDairesi || '—')}</strong></div>`}
        <div class="detail-item"><span>Sözleşme Tarihi</span><strong>${fmtDate(c.tarih)}</strong></div>
        <div class="detail-item"><span>Sözleşme Bitiş Tarihi</span><strong>${c.bitisTarihi ? fmtDate(c.bitisTarihi) : '—'}</strong></div>
        <div class="detail-item"><span>Süre Durumu</span><span class="expiry expiry--${getExpiryInfo(c).level}">${escapeHTML(getExpiryInfo(c).text)}</span></div>
        <div class="detail-item"><span>Ücret / Tutar</span><strong>${fmtMoney(c.tutar)}</strong></div>
        <div class="detail-item"><span>Sözleşme Durumu</span><span class="badge ${STATUS_MAP[c.durum] || 'badge--gray'}">${escapeHTML(c.durum)}</span></div>
        <div class="detail-item"><span>Harç Ödeme Durumu</span><span class="badge ${HARC_MAP[harcOf(c)] || 'badge--gray'}">${escapeHTML(harcOf(c))}</span></div>
        <div class="detail-item"><span>Harç Son Ödeme Tarihi</span><strong>${c.harcSonOdeme ? fmtDate(c.harcSonOdeme) : '—'}</strong></div>
        <div class="detail-item"><span>Ödeme Durumu</span><span class="badge ${PAYMENT_MAP[c.odeme] || 'badge--gray'}">${escapeHTML(c.odeme)}</span></div>
        <div class="detail-item"><span>Borç Durumu</span><span class="badge ${DEBT_MAP[c.borc] || 'badge--gray'}">${escapeHTML(c.borc)}</span></div>
        <div class="detail-item"><span>Kayıt Tarihi</span><strong>${c.createdAt ? new Date(c.createdAt).toLocaleDateString('tr-TR') : '—'}</strong></div>
        <div class="detail-item detail-item--full"><span>Notlar</span><strong style="font-weight:500;line-height:1.6">${escapeHTML(c.notlar || 'Not eklenmemiş.')}</strong></div>
      </div>`;
    $('#detailPayDebt').hidden = c.borc !== 'Borçlu';
    openOverlay('#detailOverlay');
  }

  /* ---------- 16a. WHATSAPP MESAJLARI ---------- */
  const WA_ICON = '<svg viewBox="0 0 24 24"><path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2 22l5.25-1.38a9.9 9.9 0 0 0 4.79 1.22c5.46 0 9.91-4.45 9.91-9.91C21.96 6.45 17.5 2 12.04 2zm0 18.1a8.2 8.2 0 0 1-4.17-1.14l-.3-.18-3.11.82.83-3.03-.2-.31a8.16 8.16 0 0 1-1.26-4.36c0-4.51 3.67-8.18 8.19-8.18 2.19 0 4.25.85 5.8 2.39a8.14 8.14 0 0 1 2.4 5.8c0 4.51-3.67 8.19-8.17 8.19zm4.49-6.14c-.24-.12-1.44-.71-1.66-.79-.22-.08-.38-.12-.54.12s-.62.79-.76.95c-.14.16-.28.18-.52.06-.24-.12-1.01-.37-1.93-1.19a7.25 7.25 0 0 1-1.34-1.66c-.14-.24-.01-.37.11-.49.11-.11.24-.28.36-.42.12-.14.16-.24.24-.4.08-.16.04-.3-.02-.42-.06-.12-.54-1.3-.74-1.78-.19-.47-.39-.4-.54-.41h-.46c-.16 0-.42.06-.64.3s-.84.82-.84 2 .86 2.32.98 2.48c.12.16 1.69 2.58 4.1 3.62.57.25 1.02.4 1.37.51.58.19 1.1.16 1.52.1.46-.07 1.44-.59 1.64-1.16.2-.57.2-1.06.14-1.16-.06-.1-.22-.16-.46-.28z"/></svg>';

  function waNumber(phone) {
    let digits = String(phone || '').replace(/[^\d]/g, '');
    if (digits.startsWith('0')) digits = '90' + digits.slice(1);
    return digits;
  }
  function waButton(c) {
    if (!c.telefon) return '';
    return `<button class="wa-btn" data-wa="${c.id}" title="WhatsApp mesajı gönder" aria-label="WhatsApp mesajı gönder">${WA_ICON}</button>`;
  }
  function waMessage(type, c) {
    const sender = state.currentUser?.name || 'Dilek';
    const brand = c.markaAdi || '';
    if (type === 'renewal') {
      return `Merhabalar ben yenilik patentten ${sender} sizi "${brand}" markanız için sözleşme yenileme sürenizin yaklaştığınızı belirtmek için rahatsız ediyorum,markanızı korumak ve tüm haklarını güvence altına almak için kampanyalı fiyatımızdan yararlanarak yenilemek ister misiniz ?`;
    }
    return `Merhabalar ben yenilik patentten ${sender} sizi "${brand}" markanız için ödeme sürenizin yaklaştığını belirtmek için rahatsız ediyorum,markanızı korumak ve tüm haklarını güvence altına almak için ödemenizi gerçekleştirerek sözleşmenizi devam ettirmek ister misiniz ?`;
  }
  function openWhatsApp(idOrIds) {
    const ids = Array.isArray(idOrIds) ? idOrIds : [idOrIds];
    const first = state.contracts.find(x => x.id === ids[0]);
    if (!first || !first.telefon) { toast('error', 'Telefon yok', 'Seçilen kayıtlarda telefon numarası bulunamadı.'); return; }
    state.waIds = ids;
    state.waId = ids[0];
    $('#waTitle').textContent = ids.length > 1 ? 'Toplu WhatsApp mesajı' : "WhatsApp'tan mesaj gönder";
    $('#waSubtitle').textContent = ids.length > 1 ? `${ids.length} marka seçildi` : `${first.markaAdi} · ${first.telefon}`;
    $('#waPreviewPayment').textContent = waMessage('payment', first);
    $('#waPreviewRenewal').textContent = waMessage('renewal', first);
    openOverlay('#whatsappOverlay');
  }
  function closeWhatsApp() {
    closeOverlay('#whatsappOverlay');
    state.waId = null;
    state.waIds = null;
    $('#waTitle').textContent = "WhatsApp'tan mesaj gönder";
  }
  function sendWhatsApp(type) {
    const ids = state.waIds?.length ? state.waIds : [state.waId];
    const list = ids.map(id => state.contracts.find(x => x.id === id)).filter(c => c && c.telefon);
    closeWhatsApp();
    if (!list.length) return;
    list.forEach(c => {
      const url = `https://wa.me/${waNumber(c.telefon)}?text=${encodeURIComponent(waMessage(type, c))}`;
      window.open(url, '_blank', 'noopener,noreferrer');
    });
    toast('success', list.length > 1 ? 'Toplu mesaj hazırlandı' : 'WhatsApp açılıyor', `${list.length} mesaj açıldı (${type === 'renewal' ? 'Yenileme' : 'Ödeme'}).`);
  }

  /* ---------- 16b. PDF / YAZDIRMA ---------- */
  function buildContractDoc(c) {
    return `
      <div class="print-doc">
        <div class="print-doc__head">
          <img src="logo.svg" alt="Yenilik Patent" />
          <div class="print-doc__meta">
            <strong>YENİLİK PATENT</strong><br />
            Patent & Marka Danışmanlığı<br />
            Belge No: ${escapeHTML(c.basvuruNo || '—')}<br />
            Düzenlenme: ${fmtDate(todayISO())}
          </div>
        </div>
        <h1>SÖZLEŞME BİLGİ FORMU</h1>
        <p class="print-doc__sub">Aşağıda bilgileri yer alan sözleşme kaydımız tarafımızca düzenlenmiştir.</p>
        <div class="print-doc__grid">
          <div class="print-doc__item"><span>Marka Adı</span><strong>${escapeHTML(c.markaAdi)}</strong></div>
          <div class="print-doc__item"><span>Sektör</span><strong>${escapeHTML(c.sektor || '—')}</strong></div>
          <div class="print-doc__item"><span>Tescil Türü</span><strong>${escapeHTML(tescilOf(c))}</strong></div>
          <div class="print-doc__item"><span>Sınıflar</span><strong>${escapeHTML(sinifText(c))}</strong></div>
          <div class="print-doc__item"><span>Başvuru Sahibi</span><strong>${escapeHTML(c.sahipTuru || 'Şahıs')} · ${escapeHTML((c.sahipTuru || 'Şahıs') === 'Şahıs' ? (c.adSoyad || '—') : (c.ticariUnvan || '—'))}</strong></div>
          <div class="print-doc__item"><span>Başvuru Numarası</span><strong>${escapeHTML(c.basvuruNo || '—')}</strong></div>
          <div class="print-doc__item"><span>Marka Sahibi Telefonu</span><strong>${escapeHTML(c.telefon || '—')}</strong></div>
          <div class="print-doc__item"><span>Marka Sahibi Adresi</span><strong>${escapeHTML(c.adres || '—')}</strong></div>
          <div class="print-doc__item"><span>Sözleşme Tarihi</span><strong>${fmtDate(c.tarih)}</strong></div>
          <div class="print-doc__item"><span>Sözleşme Bitiş Tarihi</span><strong>${c.bitisTarihi ? fmtDate(c.bitisTarihi) : '—'}</strong></div>
          <div class="print-doc__item"><span>Sözleşme Durumu</span><strong>${escapeHTML(c.durum)}</strong></div>
          <div class="print-doc__item"><span>Harç Ödeme Durumu</span><strong>${escapeHTML(harcOf(c))}</strong></div>
          <div class="print-doc__item"><span>Harç Son Ödeme Tarihi</span><strong>${c.harcSonOdeme ? fmtDate(c.harcSonOdeme) : '—'}</strong></div>
          <div class="print-doc__item"><span>Ödeme Durumu</span><strong>${escapeHTML(c.odeme)}</strong></div>
          <div class="print-doc__item"><span>Borç Durumu</span><strong>${escapeHTML(c.borc)}</strong></div>
          <div class="print-doc__item"><span>Ücret / Tutar</span><strong>${money(c.tutar)}</strong></div>
          <div class="print-doc__item"><span>Süre Durumu</span><strong>${escapeHTML(getExpiryInfo(c).text)}</strong></div>
        </div>
        <div class="print-doc__notes"><span>NOTLAR</span><p>${escapeHTML(c.notlar || 'Not eklenmemiştir.')}</p></div>
        <div class="print-doc__sign"><div>Yenilik Patent Yetkilisi</div><div>Marka Sahibi</div></div>
        <div class="print-doc__foot">Yenilik Patent · Bu belge panelden elektronik olarak oluşturulmuştur.</div>
      </div>`;
  }
  function buildReportDoc() {
    const rows = state.contracts.map((c, i) => `
      <div class="print-doc__item"><span>${i + 1}. ${escapeHTML(c.markaAdi)}</span><strong>${escapeHTML(c.basvuruNo || '—')} · ${fmtDate(c.tarih)} · ${escapeHTML(c.durum)} · ${money(c.tutar)}</strong></div>`).join('');
    return `<div class="print-doc">
      <div class="print-doc__head"><img src="logo.svg" alt="Yenilik Patent" /><div class="print-doc__meta">Genel Rapor<br />${fmtDate(todayISO())}</div></div>
      <h1>SÖZLEŞME GENEL RAPORU</h1>
      <p class="print-doc__sub">Toplam ${state.contracts.length} sözleşme kaydı</p>
      <div class="print-doc__grid">${rows || '<div class="print-doc__item"><strong>Kayıt bulunmuyor.</strong></div>'}</div>
      <div class="print-doc__foot">Yenilik Patent · Panelden elektronik olarak oluşturulmuştur.</div>
    </div>`;
  }
  function printContract(id) {
    const c = state.contracts.find(x => x.id === id);
    if (!c) return;
    $('#printArea').innerHTML = buildContractDoc(c);
    toast('info', 'PDF hazırlanıyor', 'Yazdırma penceresinde PDF olarak kaydedebilirsiniz.');
    window.print();
  }

  function filterGuide() {
    const q = $('#guideSearch').value.trim().toLocaleLowerCase('tr-TR');
    let visible = 0;
    $$('#view-guide .guide-step, #view-guide .guide-card, #view-guide .guide-faq details').forEach(el => {
      const match = !q || el.textContent.toLocaleLowerCase('tr-TR').includes(q);
      el.hidden = !match;
      if (match) visible++;
    });
    $('#guideEmpty').hidden = visible > 0;
  }
  function printGuide() {
    const parts = $$('#view-guide .guide-step, #view-guide .guide-card, #view-guide .guide-faq details')
      .filter(el => !el.hidden)
      .map(el => `<div style="margin-bottom:14px;padding-bottom:12px;border-bottom:1px solid #dde3ef">${escapeHTML(el.innerText).replace(/\n/g, '<br />')}</div>`)
      .join('');
    $('#printArea').innerHTML = `<div class="print-doc">
      <div class="print-doc__head"><img src="logo.svg" alt="Yenilik Patent" /><div class="print-doc__meta">Kullanım Kılavuzu<br />${fmtDate(todayISO())}</div></div>
      <h1>YENİLİK PATENT YÖNETİM PANELİ — KULLANIM KILAVUZU</h1>
      <p class="print-doc__sub">Paneldeki işlemlerin sade anlatımı</p>
      ${parts}
      <div class="print-doc__foot">Yenilik Patent · Bu kılavuz panelden yazdırılmıştır.</div>
    </div>`;
    window.print();
  }

  /* ---------- 16c. FİYAT TEKLİFİ ---------- */
  function quoteData() {
    return {
      customer: $('#quoteCustomer').value.trim() || 'Müşteri',
      phone: $('#quotePhone').value.trim(),
      type: $('#quoteType').value,
      classes: $('#quoteClasses').value.trim(),
      fee: Number($('#quoteFee').value) || 0,
      official: Number($('#quoteOfficial').value) || 0,
      valid: $('#quoteValid').value.trim() || '15 gün',
      note: $('#quoteNote').value.trim()
    };
  }
  function quoteText(q) {
    const total = q.fee + q.official;
    return `Sayın ${q.customer},\n\n${q.type} hizmetimiz için fiyat teklifimiz aşağıdadır.\n` +
      (q.classes ? `Sınıflar: ${q.classes}\n` : '') +
      `Hizmet bedeli: ${money(q.fee)}\nResmi harç/ücret: ${money(q.official)}\nToplam: ${money(total)}\n\n` +
      `Teklif geçerlilik süresi: ${q.valid}\n` +
      (q.note ? `Not: ${q.note}\n` : '') +
      `\nSaygılarımızla,\nYenilik Patent`;
  }
  function renderQuote() {
    const q = quoteData();
    const total = q.fee + q.official;
    $('#quoteTotalBadge').textContent = money(total);
    $('#quotePreview').innerHTML = `
      <div class="quote-preview__head">
        <img src="logo.svg" alt="Yenilik Patent" />
        <div class="quote-preview__meta">Teklif No: YP-${todayISO().replace(/-/g, '')}<br />Tarih: ${fmtDate(todayISO())}<br />Geçerlilik: ${escapeHTML(q.valid)}</div>
      </div>
      <h3>FİYAT TEKLİFİ</h3>
      <p class="quote-preview__sub">Sayın <b>${escapeHTML(q.customer)}</b> — ${escapeHTML(q.type)}</p>
      <table>
        <thead><tr><th>Hizmet</th><th>Açıklama</th><th>Tutar</th></tr></thead>
        <tbody>
          <tr><td>${escapeHTML(q.type)}</td><td>${q.classes ? 'Sınıflar: ' + escapeHTML(q.classes) : 'Standart başvuru'}</td><td>${money(q.fee)}</td></tr>
          <tr><td>Resmi harç / ücret</td><td>Kurum ücretleri</td><td>${money(q.official)}</td></tr>
        </tbody>
      </table>
      <div class="quote-preview__total"><span>TOPLAM</span><span>${money(total)}</span></div>
      ${q.note ? `<div class="quote-preview__note">${escapeHTML(q.note)}</div>` : ''}
      <div class="quote-preview__foot"><span>Yenilik Patent</span><span>Teklif, ${escapeHTML(q.valid)} süresince geçerlidir.</span></div>`;
  }
  function printQuote() {
    const q = quoteData();
    const total = q.fee + q.official;
    $('#printArea').innerHTML = `<div class="print-doc">
      <div class="print-doc__head"><img src="logo.svg" alt="Yenilik Patent" /><div class="print-doc__meta">Fiyat Teklifi<br />${fmtDate(todayISO())}</div></div>
      <h1>FİYAT TEKLİFİ</h1>
      <p class="print-doc__sub">Sayın ${escapeHTML(q.customer)} — ${escapeHTML(q.type)}</p>
      <div class="print-doc__grid">
        <div class="print-doc__item"><span>Tescil Türü</span><strong>${escapeHTML(q.type)}</strong></div>
        <div class="print-doc__item"><span>Sınıflar</span><strong>${escapeHTML(q.classes || '—')}</strong></div>
        <div class="print-doc__item"><span>Hizmet Bedeli</span><strong>${money(q.fee)}</strong></div>
        <div class="print-doc__item"><span>Resmi Harç</span><strong>${money(q.official)}</strong></div>
        <div class="print-doc__item"><span>Toplam</span><strong>${money(total)}</strong></div>
        <div class="print-doc__item"><span>Geçerlilik</span><strong>${escapeHTML(q.valid)}</strong></div>
      </div>
      ${q.note ? `<div class="print-doc__notes"><span>NOT</span><p>${escapeHTML(q.note)}</p></div>` : ''}
      <div class="print-doc__sign"><div>Yenilik Patent Yetkilisi</div><div>Müşteri Onayı</div></div>
      <div class="print-doc__foot">Yenilik Patent · Bu tekliz panelden oluşturulmuştur.</div>
    </div>`;
    window.print();
  }
  async function copyQuote() {
    const text = quoteText(quoteData());
    try { await navigator.clipboard.writeText(text); toast('success', 'Metin kopyalandı', 'Teklif metnini müşteriye yapıştırabilirsiniz.'); }
    catch (e) { toast('error', 'Kopyalanamadı', 'Tarayıcı izin vermedi; metni elle seçebilirsiniz.'); }
  }
  function sendQuoteWhatsApp() {
    const q = quoteData();
    if (!q.phone) { toast('error', 'Telefon yok', 'Gönderim için müşteri telefonunu girin.'); return; }
    const url = `https://wa.me/${waNumber(q.phone)}?text=${encodeURIComponent(quoteText(q))}`;
    window.open(url, '_blank', 'noopener,noreferrer');
    toast('success', 'WhatsApp açılıyor', 'Fiyat teklifi mesajı hazırlandı.');
  }

  /* ---------- 17. ONAY MODALI ---------- */
  function askConfirm(title, text, action) {
    $('#confirmTitle').textContent = title;
    $('#confirmText').textContent = text;
    state.confirmAction = action;
    openOverlay('#confirmOverlay');
  }
  function closeConfirm() {
    closeOverlay('#confirmOverlay');
    state.confirmAction = null;
  }

  /* ---------- 18. TEMA & AYARLAR ---------- */
  function applySettings() {
    document.documentElement.dataset.theme = state.settings.theme;
    document.body.classList.toggle('no-anim', !state.settings.animations);
    $('#themeSwitch').checked = state.settings.theme === 'dark';
    $('#animSwitch').checked = state.settings.animations;
    $('#desktopNotifSwitch').checked = !!state.settings.desktopNotif;
    $('#harcRemindDays').value = String(state.settings.harcRemindDays || 7);
    $('#contractRemindDays').value = String(state.settings.contractRemindDays || 180);
    $('#dedupeSwitch').checked = state.settings.importUpdate !== false;
    updateNotifStatus();
    updateCloudStatus();
  }

  function toggleTheme() {
    state.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark';
    applySettings();
    saveSettings();
    toast('info', state.settings.theme === 'dark' ? 'Koyu tema açıldı' : 'Açık tema açıldı', 'Tercihiniz kaydedildi.');
  }

  /* ---------- 19. İÇE / DIŞA AKTARMA ---------- */
  function exportData() {
    if (!state.contracts.length) { toast('error', 'Aktarılacak veri yok', 'Önce sözleşme ekleyin.'); return; }
    const blob = new Blob([JSON.stringify(state.contracts, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `yenilik-patent-sozlesmeler-${todayISO()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast('success', 'Dışa aktarma tamamlandı', `${state.contracts.length} kayıt indirildi.`);
  }

  function importData(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = JSON.parse(e.target.result);
        if (!Array.isArray(data)) throw new Error('Geçersiz format');
        askConfirm('Verileri içe aktar?', `${data.length} kayıt mevcut verilerinize eklenecek.`, () => {
          const existing = new Set(state.contracts.map(c => c.id));
          data.forEach(c => {
            if (!c.id || existing.has(c.id)) c.id = uid();
            existing.add(c.id);
            state.contracts.unshift(c);
          });
          saveContracts();
          renderAll();
          toast('success', 'İçe aktarma tamamlandı', `${data.length} kayıt eklendi.`);
        });
        $('#confirmOk').textContent = 'Evet, İçe Aktar';
      } catch (err) {
        toast('error', 'Dosya okunamadı', 'Geçerli bir JSON dosyası seçin.');
      }
    };
    reader.readAsText(file);
    $('#importFile').value = '';
  }

  /* ---------- 19b. CSV / EXCEL İŞLEMLERİ ---------- */
  const CSV_HEADERS = ['Marka Adı', 'Başvuru No', 'Telefon', 'Adres', 'Sektör', 'Tescil Türü', 'Sınıflar', 'Başvuru Sahibi', 'Ad Soyad', 'TC No', 'Doğum Tarihi', 'Ticari Ünvan', 'Vergi No', 'Vergi Dairesi', 'Sözleşme Tarihi', 'Bitiş Tarihi', 'Durum', 'Harç Durumu', 'Harç Son Ödeme', 'Ödeme Durumu', 'Borç Durumu', 'Tutar', 'Notlar'];
  const csvCell = (v) => {
    const s = v == null ? '' : String(v);
    return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  /* Excel, uzun sayısal dizileri bilimsel gösterime çevirmesin diye metin olarak işaretler */
  const excelText = (v) => {
    const s = v == null ? '' : String(v);
    return s ? '="' + s.replace(/"/g, '""') + '"' : '';
  };
  const cleanCell = (v) => {
    let s = String(v == null ? '' : v).trim();
    const m = s.match(/^="(.*)"$/s);
    if (m) s = m[1].replace(/""/g, '"');
    return s;
  };
  function contractsToCSV(list) {
    const rows = [CSV_HEADERS.join(';')];
    list.forEach(c => rows.push([
      c.markaAdi, excelText(c.basvuruNo), excelText(c.telefon), c.adres, c.sektor,
      tescilOf(c), sinifOf(c).join(', '), c.sahipTuru || 'Şahıs', c.adSoyad || '', c.tcNo || '',
      c.dogumTarihi || '', c.ticariUnvan || '', c.vergiNo || '', c.vergiDairesi || '',
      c.tarih, c.bitisTarihi,
      c.durum, harcOf(c), c.harcSonOdeme, c.odeme, c.borc, c.tutar, c.notlar
    ].map(csvCell).join(';')));
    return '\uFEFF' + rows.join('\r\n');
  }
  function downloadCSV(text, filename) {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    URL.revokeObjectURL(url);
  }
  function exportCSV(scope) {
    const list = scope === 'filtered' ? getFilteredContracts() : state.contracts;
    if (!list.length) { toast('error', 'İndirilecek kayıt yok', 'Önce sözleşme ekleyin veya filtreyi değiştirin.'); return; }
    downloadCSV(contractsToCSV(list), `yenilik-patent-${scope === 'filtered' ? 'filtreli' : 'tumu'}-${todayISO()}.csv`);
    toast('success', 'CSV indirildi', `${list.length} kayıt Excel uyumlu olarak hazırlandı.`);
  }
  function downloadTemplate() {
    const sample = ['Örnek Marka', excelText('2026/0001'), excelText('+90 532 000 00 00'), 'Örnek Mah. Örnek Sok. No:1 İstanbul', 'Yazılım & Yapay Zekâ', '2026-11-01', '2027-11-01', 'Kontrolde', 'Ödenmedi', '2026-12-01', 'Alınmadı', 'Borçlu Değil', '5000', 'Örnek not'];
    downloadCSV('\uFEFF' + CSV_HEADERS.join(';') + '\r\n' + sample.map(csvCell).join(';'), 'yenilik-patent-csv-sablon.csv');
    toast('success', 'Şablon indirildi', 'Sütunları değiştirmeden doldurup yükleyebilirsiniz.');
  }
  function parseCSV(text) {
    const s = String(text).replace(/^\uFEFF/, '');
    const first = s.split(/\r?\n/)[0] || '';
    const delim = ((first.match(/;/g) || []).length >= (first.match(/,/g) || []).length) ? ';' : ',';
    const rows = []; let row = [], field = '', quoted = false;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (quoted) {
        if (ch === '"') { if (s[i + 1] === '"') { field += '"'; i++; } else quoted = false; }
        else field += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === delim) { row.push(field); field = ''; }
      else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
      else if (ch !== '\r') field += ch;
    }
    if (field || row.length) { row.push(field); rows.push(row); }
    return rows.filter(r => r.some(v => String(v).trim() !== ''));
  }
  function findHeaderRow(rows) {
    const i = rows.findIndex(r => r.some(v => /marka/i.test(String(v == null ? '' : v))));
    return (i >= 0 && i < 10) ? i : 0;
  }
  function normalizeDate(v) {
    const s = String(v || '').trim();
    if (!s) return '';
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/); if (m) return s;
    m = s.match(/^(\d{1,2})[.\/](\d{1,2})[.\/](\d{4})$/);
    if (m) return `${m[3]}-${String(m[2]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`;
    return '';
  }
  /* CSV ve metin içe aktarma için ortak kayıt normalleştirme */
  function normalizeRow(get) {
    const marka = get('marka');
    if (!marka) return null;
    const harc = get('harc') === 'Ödendi' ? 'Ödendi' : 'Ödenmedi';
    const rawDurum = get('durum');
    const durum = harc === 'Ödendi' ? 'Tamamlanan' : (['Başvuruda', 'Kontrolde'].includes(rawDurum) ? rawDurum : 'Başvuruda');
    let telefon = get('telefon');
    if (/^5\d{9}$/.test(telefon)) telefon = '0' + telefon;
    let tutar = get('tutar');
    if (tutar.includes(',') && tutar.includes('.')) tutar = tutar.replace(/\./g, '').replace(',', '.');
    else tutar = tutar.replace(',', '.');
    const tescil = get('tescil');
    return {
      id: uid(), markaAdi: marka,
      basvuruNo: get('basvuru'), telefon,
      adres: get('adres'), sektor: get('sektor'),
      tescilTuru: ['Marka Tescili', 'Tasarım Tescili', 'Faydalı Model Tescili', 'Patent Tescili'].includes(tescil) ? tescil : 'Marka Tescili',
      siniflar: get('siniflar').split(/[^\d]+/).map(Number).filter(n => n >= 1 && n <= 45),
      sahipTuru: get('sahip') === 'Şirket' ? 'Şirket' : 'Şahıs',
      adSoyad: get('adSoyad'), tcNo: get('tcNo'), dogumTarihi: normalizeDate(get('dogum')),
      ticariUnvan: get('unvan'), vergiNo: get('vergiNo'), vergiDairesi: get('vergiDaire'),
      tarih: normalizeDate(get('tarih')), bitisTarihi: normalizeDate(get('bitis')),
      durum, harc,
      harcSonOdeme: normalizeDate(get('harcTarih')),
      odeme: get('odeme') === 'Alınmadı' ? 'Alınmadı' : 'Alındı',
      borc: get('borc') === 'Borçlu' ? 'Borçlu' : 'Borçlu Değil',
      tutar, notlar: get('notlar'),
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
    };
  }

  function finishImport(rows, label) {
    if (!rows.length) { toast('error', 'Kayıt bulunamadı', 'Dosyada geçerli satır yok.'); return; }
    const update = state.settings.importUpdate !== false;
    const toAdd = [], toUpdate = [];
    rows.forEach(row => {
      const found = update ? (
        (row.basvuruNo && state.contracts.find(c => c.basvuruNo === row.basvuruNo)) ||
        state.contracts.find(c => c.markaAdi.toLocaleLowerCase('tr-TR') === row.markaAdi.toLocaleLowerCase('tr-TR'))
      ) : null;
      if (found) toUpdate.push({ ...row, id: found.id, createdAt: found.createdAt });
      else toAdd.push(row);
    });
    askConfirm(`${label} içe aktarılsın mı?`, `${toAdd.length} yeni kayıt eklenecek${toUpdate.length ? `, ${toUpdate.length} kayıt güncellenecek` : ''}.`, () => {
      const updated = new Map(toUpdate.map(c => [c.id, c]));
      state.contracts = state.contracts.map(c => updated.get(c.id) || c);
      state.contracts.unshift(...toAdd);
      saveContracts(); renderAll();
      toast('success', 'İçe aktarma tamamlandı', `${toAdd.length} kayıt eklendi, ${toUpdate.length} kayıt güncellendi.`);
    });
    $('#confirmOk').textContent = 'Evet, İçe Aktar';
  }

  function importCSV(file) {
    if (!file || !can('write')) return;
    const reader = new FileReader();
    reader.onload = e => {
      try {
        const rows = parseCSV(e.target.result);
        if (rows.length < 2) { toast('error', 'Dosya boş', 'CSV dosyasında veri satırı bulunamadı.'); return; }
        const hIdx = findHeaderRow(rows);
        const head = rows[hIdx].map(h => h.trim().replace(/^\uFEFF/, '').toLocaleLowerCase('tr-TR'));
        const find = names => head.findIndex(h => names.includes(h));
        const idx = {
          marka: find(['marka adı', 'marka', 'brand']),
          basvuru: find(['başvuru no', 'başvuru numarası', 'başvuru']),
          telefon: find(['telefon', 'tel']),
          adres: find(['adres']),
          sektor: find(['sektör', 'sektor']),
          tescil: find(['tescil türü', 'tescil turu', 'tescil']),
          siniflar: find(['sınıflar', 'siniflar', 'sınıf']),
          sahip: find(['başvuru sahibi', 'sahip türü', 'sahip']),
          adSoyad: find(['ad soyad']), tcNo: find(['tc no', 'tc kimlik no']),
          dogum: find(['doğum tarihi', 'dogum tarihi']),
          unvan: find(['ticari ünvan', 'ticari unvan', 'ünvan']),
          vergiNo: find(['vergi no']), vergiDaire: find(['vergi dairesi']),
          tarih: find(['sözleşme tarihi', 'tarih']),
          bitis: find(['bitiş tarihi', 'bitis tarihi', 'bitiş']),
          durum: find(['durum', 'sözleşme durumu']),
          harc: find(['harç durumu', 'harc durumu', 'harç']),
          harcTarih: find(['harç son ödeme', 'harç son ödeme tarihi']),
          odeme: find(['ödeme durumu', 'ödeme']),
          borc: find(['borç durumu', 'borç', 'borc durumu']),
          tutar: find(['tutar', 'ücret', 'ücret / tutar']),
          notlar: find(['notlar', 'not'])
        };
        if (idx.marka < 0) { toast('error', 'Sütun bulunamadı', '"Marka Adı" sütunu zorunludur.'); return; }
        const added = [];
        rows.slice(hIdx + 1).forEach(r => {
          const get = key => cleanCell(idx[key] >= 0 ? r[idx[key]] : '');
          const row = normalizeRow(get);
          if (row) added.push(row);
        });
        finishImport(added, 'CSV');
      } catch (err) {
        toast('error', 'Dosya okunamadı', 'CSV dosyasını ve sütunları kontrol edin.');
      }
    };
    reader.readAsText(file, 'UTF-8');
    $('#csvImportFile').value = '';
  }

  /* ---------- 19b-1b. XLSX (EXCEL) DIŞA AKTARMA ---------- */
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(u8) {
    let c = 0xFFFFFFFF;
    for (const b of u8) c = CRC_TABLE[(c ^ b) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  function makeZip(files) {
    const enc = new TextEncoder();
    const locals = [], centrals = [];
    let offset = 0;
    files.forEach(([name, content]) => {
      const nameBytes = enc.encode(name);
      const data = typeof content === 'string' ? enc.encode(content) : new Uint8Array(content);
      const crc = crc32(data);
      const local = new Uint8Array(30 + nameBytes.length + data.length);
      const lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true); lv.setUint16(8, 0, true);
      lv.setUint16(10, 0, true); lv.setUint16(12, 0, true);
      lv.setUint32(14, crc, true); lv.setUint32(18, data.length, true); lv.setUint32(22, data.length, true);
      lv.setUint16(26, nameBytes.length, true); lv.setUint16(28, 0, true);
      local.set(nameBytes, 30); local.set(data, 30 + nameBytes.length);

      const central = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(central.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true); cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true); cv.setUint16(10, 0, true);
      cv.setUint16(12, 0, true); cv.setUint16(14, 0, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true); cv.setUint32(24, data.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true); cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true); cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true); cv.setUint32(42, offset, true);
      central.set(nameBytes, 46);

      locals.push(local); centrals.push(central);
      offset += local.length;
    });
    const cdSize = centrals.reduce((s, c) => s + c.length, 0);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true); ev.setUint16(6, 0, true);
    ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
    ev.setUint32(12, cdSize, true); ev.setUint32(16, offset, true); ev.setUint16(20, 0, true);
    const parts = [...locals, ...centrals, eocd];
    const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
    let pos = 0; parts.forEach(p => { out.set(p, pos); pos += p.length; });
    return out;
  }
  const xesc = (v) => String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  function colRef(n) {
    let s = ''; n++;
    while (n) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
    return s;
  }
  function buildSheetXML(list) {
    const widths = [20, 18, 16, 26, 20, 20, 18, 14, 16, 16, 14, 22, 16, 18, 14, 14, 14, 16, 16, 14, 14, 12, 30];
    const cols = '<cols>' + widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('') + '</cols>';
    const head = `<row r="1">${CSV_HEADERS.map((h, i) => `<c r="${colRef(i)}1" t="inlineStr"><is><t>${xesc(h)}</t></is></c>`).join('')}</row>`;
    const rows = list.map((c, i) => {
      const vals = [c.markaAdi, c.basvuruNo, c.telefon, c.adres, c.sektor,
        tescilOf(c), sinifOf(c).join(', '), c.sahipTuru || 'Şahıs', c.adSoyad || '', c.tcNo || '',
        c.dogumTarihi || '', c.ticariUnvan || '', c.vergiNo || '', c.vergiDairesi || '',
        c.tarih, c.bitisTarihi,
        c.durum, harcOf(c), c.harcSonOdeme, c.odeme, c.borc, c.tutar, c.notlar];
      const rn = i + 2;
      const cells = vals.map((v, j) => {
        const ref = colRef(j) + rn;
        if (j === 21) return `<c r="${ref}"><v>${Number(v) || 0}</v></c>`;
        return `<c r="${ref}" t="inlineStr"><is><t>${xesc(v)}</t></is></c>`;
      }).join('');
      return `<row r="${rn}">${cells}</row>`;
    }).join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${cols}<sheetData>${head}${rows}</sheetData></worksheet>`;
  }
  function contractsToXLSX(list) {
    const CT = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>';
    const RELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>';
    const WB = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sozlesmeler" sheetId="1" r:id="rId1"/></sheets></workbook>';
    const WBRELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>';
    return makeZip([
      ['[Content_Types].xml', CT], ['_rels/.rels', RELS],
      ['xl/workbook.xml', WB], ['xl/_rels/workbook.xml.rels', WBRELS],
      ['xl/worksheets/sheet1.xml', buildSheetXML(list)]
    ]);
  }
  function exportXLSX(scope) {
    const list = scope === 'filtered' ? getFilteredContracts() : state.contracts;
    if (!list.length) { toast('error', 'İndirilecek kayıt yok', 'Önce sözleşme ekleyin veya filtreyi değiştirin.'); return; }
    const bytes = contractsToXLSX(list);
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `yenilik-patent-${scope === 'filtered' ? 'filtreli' : 'tumu'}-${todayISO()}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
    toast('success', 'Excel dosyası indirildi', `${list.length} kayıt .xlsx olarak hazırlandı.`);
  }

  /* ---------- 19b-2. METİN (TXT) YEDEK & PDF ---------- */
  const TXT_LABELS = {
    marka: 'Marka Adı', basvuru: 'Başvuru No', telefon: 'Telefon', adres: 'Adres', sektor: 'Sektör',
    tescil: 'Tescil Türü', siniflar: 'Sınıflar', sahip: 'Başvuru Sahibi',
    adSoyad: 'Ad Soyad', tcNo: 'TC No', dogum: 'Doğum Tarihi',
    unvan: 'Ticari Ünvan', vergiNo: 'Vergi No', vergiDaire: 'Vergi Dairesi',
    tarih: 'Sözleşme Tarihi', bitis: 'Bitiş Tarihi', durum: 'Durum', harc: 'Harç Durumu',
    harcTarih: 'Harç Son Ödeme', odeme: 'Ödeme Durumu', borc: 'Borç Durumu', tutar: 'Tutar', notlar: 'Notlar'
  };
  const txtValue = (v) => String(v == null ? '' : v).replace(/\r?\n/g, '\\n');
  function contractsToText(list) {
    const head = 'YENILIK PATENT - SOZLESME VERI AKTARIMI v1\r\n' +
      'Bu dosyayi Ayarlar > Excel/CSV > Metin dosyasindan yukle ile geri yukleyebilirsiniz.\r\n' +
      'Toplam kayit: ' + list.length + '\r\n\r\n';
    const blocks = list.map(c => {
      const values = {
        marka: c.markaAdi, basvuru: c.basvuruNo, telefon: c.telefon, adres: c.adres, sektor: c.sektor,
        tescil: tescilOf(c), siniflar: sinifOf(c).join(', '), sahip: c.sahipTuru || 'Şahıs',
        adSoyad: c.adSoyad || '', tcNo: c.tcNo || '', dogum: c.dogumTarihi || '',
        unvan: c.ticariUnvan || '', vergiNo: c.vergiNo || '', vergiDaire: c.vergiDairesi || '',
        tarih: c.tarih, bitis: c.bitisTarihi, durum: c.durum, harc: harcOf(c),
        harcTarih: c.harcSonOdeme, odeme: c.odeme, borc: c.borc, tutar: c.tutar, notlar: c.notlar
      };
      return '=== SÖZLEŞME ===\r\n' + Object.keys(TXT_LABELS).map(k => `${TXT_LABELS[k]}: ${txtValue(values[k])}`).join('\r\n') + '\r\n';
    });
    return '\uFEFF' + head + blocks.join('\r\n');
  }
  function downloadText(text, filename) {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    URL.revokeObjectURL(url);
  }
  function exportText() {
    if (!state.contracts.length) { toast('error', 'Aktarılacak veri yok', 'Önce sözleşme ekleyin.'); return; }
    downloadText(contractsToText(state.contracts), `yenilik-patent-veriler-${todayISO()}.txt`);
    toast('success', 'Metin yedeği indirildi', `${state.contracts.length} kayıt düz metin olarak kaydedildi.`);
  }
  function importText(file) {
    if (!file || !can('write')) return;
    const reader = new FileReader();
    reader.onload = e => {
      try {
        const text = String(e.target.result).replace(/^\uFEFF/, '');
        const blocks = text.split(/=== SÖZLEŞME ===/).slice(1);
        const added = [];
        blocks.forEach(block => {
          const obj = {};
          block.split(/\r?\n/).forEach(line => {
            const i = line.indexOf(':');
            if (i < 0) return;
            const key = line.slice(0, i).trim().toLocaleLowerCase('tr-TR');
            obj[key] = line.slice(i + 1).trim().replace(/\\n/g, '\n');
          });
          const labelOf = key => TXT_LABELS[key].toLocaleLowerCase('tr-TR');
          const get = key => obj[labelOf(key)] || '';
          const row = normalizeRow(get);
          if (row) added.push(row);
        });
        finishImport(added, 'Metin dosyası');
      } catch (err) {
        toast('error', 'Dosya okunamadı', 'Metin dosyası biçimini kontrol edin.');
      }
    };
    reader.readAsText(file, 'UTF-8');
    $('#txtImportFile').value = '';
  }
  function exportAllPDF() {
    if (!state.contracts.length) { toast('error', 'Aktarılacak veri yok', 'Önce sözleşme ekleyin.'); return; }
    $('#printArea').innerHTML = buildReportDoc();
    toast('info', 'PDF raporu hazır', 'Yazdırma penceresinden PDF olarak kaydedebilirsiniz.');
    window.print();
  }

  /* ---------- 19b-3. XLSX (EXCEL) İÇE AKTARMA ---------- */
  async function inflateRaw(u8) {
    if (typeof DecompressionStream === 'undefined') throw new Error('Tarayıcı desteklemiyor');
    const stream = new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  async function readXLSX(file) {
    const buf = await file.arrayBuffer();
    const view = new DataView(buf), bytes = new Uint8Array(buf);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
      if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Geçerli bir Excel dosyası değil');
    const count = view.getUint16(eocd + 10, true);
    let ptr = view.getUint32(eocd + 16, true);
    const entries = {};
    const dec = new TextDecoder('utf-8');
    for (let n = 0; n < count; n++) {
      if (view.getUint32(ptr, true) !== 0x02014b50) break;
      const method = view.getUint16(ptr + 10, true);
      const csize = view.getUint32(ptr + 20, true);
      const fnLen = view.getUint16(ptr + 28, true);
      const exLen = view.getUint16(ptr + 30, true);
      const cmLen = view.getUint16(ptr + 32, true);
      const off = view.getUint32(ptr + 42, true);
      const name = dec.decode(bytes.slice(ptr + 46, ptr + 46 + fnLen));
      entries[name] = { method, csize, off };
      ptr += 46 + fnLen + exLen + cmLen;
    }
    const read = async (name) => {
      const e = entries[name];
      if (!e) return '';
      const fnLen = view.getUint16(e.off + 26, true);
      const exLen = view.getUint16(e.off + 28, true);
      const start = e.off + 30 + fnLen + exLen;
      let data = bytes.slice(start, start + e.csize);
      if (e.method === 8) data = await inflateRaw(data);
      return dec.decode(data);
    };
    const sheetName = Object.keys(entries).find(n => /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
    if (!sheetName) throw new Error('Çalışma sayfası bulunamadı');
    const parser = new DOMParser();
    const sharedXml = await read('xl/sharedStrings.xml');
    const shared = [];
    if (sharedXml) {
      const sd = parser.parseFromString(sharedXml, 'application/xml');
      [...sd.getElementsByTagNameNS('*', 'si')].forEach(si => {
        shared.push([...si.getElementsByTagNameNS('*', 't')].map(t => t.textContent).join(''));
      });
    }
    const sheetXml = await read(sheetName);
    const sd = parser.parseFromString(sheetXml, 'application/xml');
    const rows = [];
    [...sd.getElementsByTagNameNS('*', 'row')].forEach(row => {
      const cells = [];
      [...row.getElementsByTagNameNS('*', 'c')].forEach(c => {
        const ref = c.getAttribute('r') || 'A';
        const letters = (ref.match(/^[A-Z]+/) || ['A'])[0];
        let idx = 0;
        for (const ch of letters) idx = idx * 26 + (ch.charCodeAt(0) - 64);
        idx--;
        const type = c.getAttribute('t');
        let val = '';
        if (type === 's') {
          const v = c.getElementsByTagNameNS('*', 'v')[0];
          val = shared[Number(v?.textContent)] || '';
        } else if (type === 'inlineStr') {
          val = [...c.getElementsByTagNameNS('*', 't')].map(t => t.textContent).join('');
        } else {
          const v = c.getElementsByTagNameNS('*', 'v')[0];
          val = v?.textContent || '';
        }
        cells[idx] = val;
      });
      rows.push(cells);
    });
    return rows;
  }
  function excelSerialDate(v) {
    const n = Number(v);
    if (!isFinite(n) || n < 20000 || n > 80000) return v;
    const d = new Date(Date.UTC(1899, 11, 30) + n * 86400000);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  }
  function xlsxColumnIndex(head) {
    const h = head.map(v => String(v || '').trim().replace(/^\uFEFF/, '').toLocaleLowerCase('tr-TR'));
    const find = names => h.findIndex(x => names.includes(x));
    return {
      marka: find(['marka adı', 'marka', 'brand']),
      basvuru: find(['başvuru no', 'başvuru numarası', 'başvuru']),
      telefon: find(['telefon', 'tel']),
      adres: find(['adres']),
      sektor: find(['sektör', 'sektor']),
      tescil: find(['tescil türü', 'tescil turu', 'tescil']),
      siniflar: find(['sınıflar', 'siniflar', 'sınıf']),
      sahip: find(['başvuru sahibi', 'sahip türü', 'sahip']),
      adSoyad: find(['ad soyad']), tcNo: find(['tc no', 'tc kimlik no']),
      dogum: find(['doğum tarihi', 'dogum tarihi']),
      unvan: find(['ticari ünvan', 'ticari unvan', 'ünvan']),
      vergiNo: find(['vergi no']), vergiDaire: find(['vergi dairesi']),
      tarih: find(['sözleşme tarihi', 'tarih']),
      bitis: find(['bitiş tarihi', 'bitis tarihi', 'bitiş']),
      durum: find(['durum', 'sözleşme durumu']),
      harc: find(['harç durumu', 'harc durumu', 'harç']),
      harcTarih: find(['harç son ödeme', 'harç son ödeme tarihi']),
      odeme: find(['ödeme durumu', 'ödeme']),
      borc: find(['borç durumu', 'borç']),
      tutar: find(['tutar', 'ücret']),
      notlar: find(['notlar', 'not'])
    };
  }
  async function importXLSX(file) {
    if (!file || !can('write')) return;
    try {
      const rows = await readXLSX(file);
      if (rows.length < 2) { toast('error', 'Dosya boş', 'Excel dosyasında veri satırı yok.'); return; }
      const hIdx = findHeaderRow(rows);
      const idx = xlsxColumnIndex(rows[hIdx]);
      if (idx.marka < 0) { toast('error', 'Sütun bulunamadı', 'İlk satırda "Marka Adı" sütunu gerekli.'); return; }
      const added = [];
      rows.slice(hIdx + 1).forEach(r => {
        const get = key => {
          if (idx[key] < 0) return '';
          let v = cleanCell(r[idx[key]] || '');
          if (['tarih', 'bitis', 'harcTarih'].includes(key)) v = excelSerialDate(v);
          return v;
        };
        const row = normalizeRow(get);
        if (row) added.push(row);
      });
      finishImport(added, 'Excel');
    } catch (err) {
      toast('error', 'Excel okunamadı', `Dosya biçimi desteklenmiyor: ${err.message || 'bilinmeyen hata'}`);
    }
    $('#xlsxImportFile').value = '';
  }

  /* ---------- 19c. MASASTÜ BİLDİRİMLERİ ---------- */
  function updateNotifStatus() {
    const badge = $('#notifPermission');
    if (!badge) return;
    const perm = typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
    const map = {
      granted: ['İzin Verildi', 'badge--green'],
      denied: ['Redd edildi', 'badge--red'],
      default: ['İzin Bekleniyor', 'badge--orange'],
      unsupported: ['Desteklenmiyor', 'badge--gray']
    };
    const [text, cls] = map[perm] || map.default;
    badge.textContent = text;
    badge.className = 'badge ' + cls;
  }
  async function enableNotifications() {
    if (typeof Notification === 'undefined') { toast('error', 'Desteklenmiyor', 'Bu tarayıcı bildirimleri desteklemiyor.'); return; }
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      state.settings.desktopNotif = true;
      saveSettings(); applySettings(); updateNotifStatus(); checkReminders(true);
      toast('success', 'Bildirimler açıldı', 'Harç ve süre uyarıları artık masaüstüne gelecek.');
    } else {
      state.settings.desktopNotif = false;
      applySettings();
      toast('error', 'İzin alınamadı', 'Tarayıcı ayarlarından bildirimlere izin verebilirsiniz.');
    }
  }
  function fireNotification(title, body, tag) {
    try { new Notification(title, { body, tag, icon: 'logo-mark.svg' }); }
    catch (e) { toast('info', title, body); }
  }
  function checkReminders(manual = false) {
    if (!state.settings.desktopNotif || typeof Notification === 'undefined' || Notification.permission !== 'granted') {
      if (manual) toast('info', 'Bildirim kapalı', 'Önce masaüstü bildirimlerini açın.');
      return;
    }
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const dayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const last = state.settings.lastNotified || {};
    let sent = 0;
    state.contracts.forEach(c => {
      const hDays = Number(state.settings.harcRemindDays) || 7;
      if (c.harcSonOdeme && harcOf(c) === 'Ödenmedi') {
        const d = new Date(c.harcSonOdeme + 'T00:00:00');
        const left = Math.ceil((d - today) / 86400000);
        const key = `harc_${c.id}_${dayKey}`;
        if (left >= 0 && left <= hDays && !last[key]) {
          fireNotification('Harç Ödemesi Yaklaşıyor', `${c.markaAdi} · harç son ödeme ${fmtDate(c.harcSonOdeme)} (${left} gün kaldı)`, 'harc-' + c.id);
          last[key] = true; sent++;
        }
      }
      const bDays = Number(state.settings.contractRemindDays) || 30;
      if (c.bitisTarihi) {
        const d = new Date(c.bitisTarihi + 'T00:00:00');
        const left = Math.ceil((d - today) / 86400000);
        const key = `bitis_${c.id}_${dayKey}`;
        if (left >= 0 && left <= bDays && !last[key]) {
          fireNotification('Sözleşme Süresi Yaklaşıyor', `${c.markaAdi} · sözleşme bitişi ${fmtDate(c.bitisTarihi)} (${left} gün kaldı)`, 'bitis-' + c.id);
          last[key] = true; sent++;
        }
      }
    });
    state.settings.lastNotified = Object.fromEntries(Object.entries(last).filter(([k]) => k.endsWith(dayKey)));
    saveSettings();
    if (manual) toast('info', 'Hatırlatma kontrolü', sent ? `${sent} bildirim gönderildi.` : 'Şu anda uyarı verilecek kayıt yok.');
  }

  /* ---------- 20. OLAY BAĞLAYICILARI ---------- */
  function bindEvents() {
    // Giriş / çıkış
    $('#loginForm').addEventListener('submit', doLogin);
    $('#logoutBtn').addEventListener('click', doLogout);
    $('#userForm').addEventListener('submit', e => {
      e.preventDefault();
      if (!can('admin')) return;
      const name = $('#newUserName').value.trim();
      const username = $('#newUserUsername').value.trim();
      const pass = $('#newUserPassword').value;
      const role = $('#newUserRole').value;
      if (!name || !username || pass.length < 4) { toast('error', 'Eksik bilgi', 'Ad, kullanıcı adı ve en az 4 karakterli şifre girin.'); return; }
      const uname = username.toLocaleLowerCase('tr-TR');
      if (state.users.some(u => String(u.username || u.name).toLocaleLowerCase('tr-TR') === uname)) {
        toast('error', 'Kullanıcı mevcut', 'Bu kullanıcı adı zaten kullanılıyor.'); return;
      }
      state.users.push({ id: uid(), name, username, pass: hash(pass), role });
      saveUsers();
      e.target.reset();
      toast('success', 'Kullanıcı eklendi', `${name} — ${ROLE_NAMES[role]}`);
    });

    // Menü geçişleri
    $$('.nav__item').forEach(btn => btn.addEventListener('click', () => switchView(btn.dataset.view)));
    $('#menuToggle').addEventListener('click', () => {
      const collapsed = $('#sidebar').classList.toggle('collapsed');
      $('#sidebarBackdrop').classList.toggle('show', !collapsed && window.innerWidth <= 900);
    });
    $('#sidebarBackdrop').addEventListener('click', () => {
      $('#sidebar').classList.add('collapsed');
      $('#sidebarBackdrop').classList.remove('show');
    });

    // WhatsApp (delege edilmiş tıklama)
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-wa]');
      if (btn) { openWhatsApp(btn.dataset.wa); return; }
      const debtBtn = e.target.closest('[data-paydebt]');
      if (debtBtn) { payDebt(debtBtn.dataset.paydebt); }
    });

    // Harç bilgisi kaydetme
    $('#harcForm').addEventListener('submit', e => {
      e.preventDefault();
      if (!can('write')) { toast('error', 'Yetki yok', 'Bu işlem için düzenleme yetkisi gerekir.'); return; }
      const c = state.contracts.find(x => x.id === $('#harcContract').value);
      if (!c) { toast('error', 'Sözleşme seçilmedi', 'Lütfen bir sözleşme seçin.'); return; }
      c.harc = $('#harcDurum').value;
      c.harcSonOdeme = $('#harcTarih').value;
      c.durum = c.harc === 'Ödendi' ? 'Tamamlanan' : 'Kontrolde';
      c.updatedAt = new Date().toISOString();
      saveContracts();
      renderAll();
      e.target.reset();
      toast('success', 'Harç bilgisi kaydedildi', `"${c.markaAdi}" güncellendi.`);
    });
    $$('.harc-chip').forEach(chip => chip.addEventListener('click', () => {
      $$('.harc-chip').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      state.harcFilter = chip.dataset.harcFilter;
      renderHarc();
    }));
    $('#waClose').addEventListener('click', closeWhatsApp);
    $('#waCancel').addEventListener('click', closeWhatsApp);
    $('#whatsappOverlay').addEventListener('click', e => { if (e.target.id === 'whatsappOverlay') closeWhatsApp(); });
    $$('.wa-option').forEach(opt => opt.addEventListener('click', () => sendWhatsApp(opt.dataset.waType)));

    // Toplu WhatsApp seçimi
    $('#selectAllHarc').addEventListener('change', e => {
      $$('.row-check').forEach(c => { if (!c.hasAttribute('hidden')) c.checked = e.target.checked; });
      updateBulkCount();
    });
    document.addEventListener('change', e => {
      if (e.target.matches('.row-check')) updateBulkCount();
      if (e.target.matches('.contract-check')) updateContractBulkCount();
    });
    $('#selectAllContracts').addEventListener('change', e => {
      $$('.contract-check').forEach(c => { if (!c.hasAttribute('hidden')) c.checked = e.target.checked; });
      updateContractBulkCount();
    });
    $('#bulkHarcBtn').addEventListener('click', () => bulkContracts('harc'));
    $('#bulkDebtBtn').addEventListener('click', () => bulkContracts('debt'));
    $('#bulkCsvBtn').addEventListener('click', () => bulkContracts('csv'));
    $('#bulkDeleteBtn').addEventListener('click', () => bulkContracts('delete'));
    $('#bulkWaBtn').addEventListener('click', () => {
      if (!can('write')) { toast('error', 'Yetki yok', 'Bu işlem için düzenleme yetkisi gerekir.'); return; }
      const ids = $$('.row-check:checked').map(c => c.dataset.check);
      if (!ids.length) { toast('error', 'Seçim yok', 'Önce hatırlatma göndermek istediğiniz kayıtları seçin.'); return; }
      openWhatsApp(ids);
    });

    // Excel / CSV
    $('#csvExportQuick').addEventListener('click', () => exportCSV('filtered'));
    $('#csvExportAll').addEventListener('click', () => exportCSV('all'));
    $('#csvExportFiltered').addEventListener('click', () => exportCSV('filtered'));
    $('#xlsxExportQuick').addEventListener('click', () => exportXLSX('filtered'));
    $('#xlsxExportAll').addEventListener('click', () => exportXLSX('all'));
    $('#xlsxExportFiltered').addEventListener('click', () => exportXLSX('filtered'));
    $('#csvTemplate').addEventListener('click', downloadTemplate);
    $('#csvImportBtn').addEventListener('click', () => $('#csvImportFile').click());
    $('#csvImportFile').addEventListener('change', e => importCSV(e.target.files[0]));
    $('#txtExportBtn').addEventListener('click', exportText);
    $('#txtImportBtn').addEventListener('click', () => $('#txtImportFile').click());
    $('#txtImportFile').addEventListener('change', e => importText(e.target.files[0]));
    $('#xlsxImportBtn').addEventListener('click', () => $('#xlsxImportFile').click());
    $('#xlsxImportFile').addEventListener('change', e => importXLSX(e.target.files[0]));
    $('#dedupeSwitch').addEventListener('change', e => {
      state.settings.importUpdate = e.target.checked;
      saveSettings();
      toast('info', e.target.checked ? 'Güncelleme açıldı' : 'Güncelleme kapandı', 'Aynı kayıtlar yeni olarak eklenecek.');
    });
    $('#pdfAllBtn').addEventListener('click', exportAllPDF);

    // Otomatik hatırlatıcılar
    $('#desktopNotifSwitch').addEventListener('change', e => {
      if (e.target.checked) enableNotifications();
      else { state.settings.desktopNotif = false; saveSettings(); applySettings(); toast('info', 'Bildirimler kapatıldı', 'Otomatik uyarılar durduruldu.'); }
    });
    $('#harcRemindDays').addEventListener('change', e => {
      state.settings.harcRemindDays = Number(e.target.value);
      saveSettings();
      toast('success', 'Hatırlatma güncellendi', `Harç için ${e.target.value} gün önce uyarı.`);
    });
    $('#contractRemindDays').addEventListener('change', e => {
      state.settings.contractRemindDays = Number(e.target.value);
      saveSettings();
      toast('success', 'Hatırlatma güncellendi', `Sözleşme için ${e.target.value} gün önce uyarı.`);
    });
    $('#testNotifBtn').addEventListener('click', () => {
      if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
        toast('error', 'İzin gerekli', 'Önce masaüstü bildirimlerini açın.');
        return;
      }
      fireNotification('Yenilik Patent Test', 'Bildirimler çalışıyor. Harç ve sözleşme süreleriniz için otomatik uyarı alacaksınız.', 'test');
      toast('success', 'Test bildirimi gönderildi', 'Masaüstünüzü kontrol edin.');
    });

    // Bildirim merkezi
    $('#notificationBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      const panel = $('#notificationPanel');
      if (panel.hidden) openNotificationPanel(); else closeNotificationPanel();
    });
    $('#notificationPanel').addEventListener('click', e => e.stopPropagation());
    document.addEventListener('click', () => {
      if (!$('#notificationPanel').hidden) closeNotificationPanel();
    });
    $('#markReadBtn').addEventListener('click', () => {
      state.settings.readAlerts = [...new Set([...state.settings.readAlerts, ...getAlerts().map(a => a.contract.id)])];
      saveSettings();
      renderNotifications();
      toast('success', 'Bildirimler okundu', 'Yeni uyarılar tekrar gösterilecek.');
    });
    $('#goContractsBtn').addEventListener('click', () => {
      state.filters.sure = 'expired';
      $('#expiryFilter').value = 'expired';
      $$('.filter-chip').forEach(c => c.classList.toggle('active', c.dataset.value === ''));
      state.filters.durum = '';
      switchView('contracts');
    });

    // Yeni sözleşme butonları
    ['#addBtnTop', '#addBtnEmpty'].forEach(sel => {
      const el = $(sel);
      if (el) el.addEventListener('click', () => openModal());
    });
    $('#viewAllBtn').addEventListener('click', () => switchView('contracts'));

    // Fiyat teklifi
    $('#quoteForm').addEventListener('input', renderQuote);
    $('#quoteForm').addEventListener('submit', e => e.preventDefault());
    $('#quotePrint').addEventListener('click', printQuote);
    $('#quoteCopy').addEventListener('click', copyQuote);
    $('#quoteWhatsapp').addEventListener('click', sendQuoteWhatsApp);

    // Sözleşme formu: sahip türü alanları
    $('#sahipTuru').addEventListener('change', e => applyOwnerFields(e.target.value));

    // Modal
    $('#contractForm').addEventListener('submit', submitForm);
    $('#contractForm').addEventListener('input', saveDraft);
    $('#contractForm').addEventListener('change', saveDraft);
    $('#clearDraftBtn').addEventListener('click', () => clearDraft(true));
    $('#modalClose').addEventListener('click', closeModal);
    $('#modalCancel').addEventListener('click', closeModal);
    $('#modalOverlay').addEventListener('click', e => { if (e.target.id === 'modalOverlay') closeModal(); });

    // Detay modalı
    $('#detailClose').addEventListener('click', () => closeOverlay('#detailOverlay'));
    $('#detailCloseBtn').addEventListener('click', () => closeOverlay('#detailOverlay'));
    $('#detailOverlay').addEventListener('click', e => { if (e.target.id === 'detailOverlay') closeOverlay('#detailOverlay'); });
    $('#detailEdit').addEventListener('click', () => {
      const id = state.viewId;
      closeOverlay('#detailOverlay');
      setTimeout(() => {
        const c = state.contracts.find(x => x.id === id);
        if (c && can('write')) openModal(c);
      }, 320);
    });
    $('#detailPrint').addEventListener('click', () => { if (state.viewId) printContract(state.viewId); });
    $('#detailPayDebt').addEventListener('click', () => { if (state.viewId) payDebt(state.viewId); });
    $('#detailPay').addEventListener('click', () => {
      if (!state.viewId) return;
      togglePayment(state.viewId);
      setTimeout(() => openDetail(state.viewId), 150);
    });

    // Onay modalı
    $('#confirmCancel').addEventListener('click', closeConfirm);
    $('#confirmOverlay').addEventListener('click', e => { if (e.target.id === 'confirmOverlay') closeConfirm(); });
    $('#confirmOk').addEventListener('click', () => {
      const action = state.confirmAction;
      closeConfirm();
      $('#confirmOk').textContent = 'Evet, Sil';
      if (action) action();
    });

    // ESC tuşu ile kapatma
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      if ($('#whatsappOverlay').classList.contains('open')) closeWhatsApp();
      else if ($('#confirmOverlay').classList.contains('open')) closeConfirm();
      else if ($('#detailOverlay').classList.contains('open')) closeOverlay('#detailOverlay');
      else if ($('#modalOverlay').classList.contains('open')) closeModal();
    });

    // Arama (üst bar + sözleşmeler sayfası)
    $('#globalSearch').addEventListener('input', e => {
      state.filters.search = e.target.value;
      $('#contractSearch').value = e.target.value;
      renderTable();
      if (state.currentView !== 'contracts' && e.target.value) switchView('contracts');
    });
    $('#contractSearch').addEventListener('input', e => {
      state.filters.search = e.target.value;
      $('#globalSearch').value = e.target.value;
      renderTable();
    });

    // Filtreler
    $$('.filter-chip').forEach(chip => chip.addEventListener('click', () => {
      $$('.filter-chip').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      state.filters.durum = chip.dataset.value;
      renderTable();
    }));
    $('#paymentFilter').addEventListener('change', e => { state.filters.odeme = e.target.value; renderTable(); });
    $('#debtFilter').addEventListener('change', e => { state.filters.borc = e.target.value; renderTable(); });
    $('#expiryFilter').addEventListener('change', e => { state.filters.sure = e.target.value; renderTable(); });
    $('#tescilFilter').addEventListener('change', e => { state.filters.tescil = e.target.value; renderTable(); });

    // Sıralama
    $$('[data-sort]').forEach(th => th.addEventListener('click', () => {
      const key = th.dataset.sort;
      state.sort.dir = (state.sort.key === key && state.sort.dir === 'asc') ? 'desc' : 'asc';
      state.sort.key = key;
      $$('[data-sort] .sort-icon').forEach(el => el.textContent = '↕');
      th.querySelector('.sort-icon').textContent = state.sort.dir === 'asc' ? '↑' : '↓';
      renderTable();
    }));

    // Tema
    $('#themeToggle').addEventListener('click', toggleTheme);
    $('#themeSwitch').addEventListener('change', toggleTheme);
    $('#animSwitch').addEventListener('change', e => {
      state.settings.animations = e.target.checked;
      document.body.classList.toggle('no-anim', !e.target.checked);
      saveSettings();
      toast('info', e.target.checked ? 'Animasyonlar açıldı' : 'Animasyonlar kapatıldı', 'Tercihiniz kaydedildi.');
    });

    // Veri yönetimi
    $('#exportBtn').addEventListener('click', exportData);
    $('#importBtn').addEventListener('click', () => $('#importFile').click());
    $('#importFile').addEventListener('change', e => importData(e.target.files[0]));
    $('#clearBtn').addEventListener('click', () => askConfirm(
      'Tüm veriler silinsin mi?',
      `${state.contracts.length} sözleşme kalıcı olarak silinecek. Bu işlem geri alınamaz!`,
      () => {
        state.contracts = [];
        saveContracts();
        renderAll();
        toast('success', 'Veriler temizlendi', 'Tüm sözleşmeler silindi.');
      }
    ));

    // Grafik yenile
    $('#refreshChart').addEventListener('click', () => {
      renderStats();
      toast('info', 'Grafik yenilendi', 'Veriler güncellendi.');
    });

    // Kullanım kılavuzu
    $('#guideSearch').addEventListener('input', filterGuide);
    $('#guidePrint').addEventListener('click', printGuide);

    // Pencere yeniden boyutlandırıldığında sidebar
    window.addEventListener('resize', () => {
      if (window.innerWidth > 900) {
        $('#sidebar').classList.remove('collapsed');
        $('#sidebarBackdrop').classList.remove('show');
      }
    });

    // Tarayıcıdan doğrudan yazdırılırsa genel rapor oluştur
    window.addEventListener('beforeprint', () => {
      if (!$('#printArea').innerHTML.trim()) $('#printArea').innerHTML = buildReportDoc();
    });
  }

  /* ---------- 21. BAŞLATMA ---------- */
  function init() {
    loadData();
    loadUsers();
    initCloud();
    if (!cloud.ready) restoreSession();
    if (!Array.isArray(state.settings.readAlerts)) state.settings.readAlerts = [];
    if (window.innerWidth <= 900) $('#sidebar').classList.add('collapsed');
    applySettings();
    $('#rememberMe').checked = !!state.settings.rememberMe;
    renderSinifCheckboxes();
    bindEvents();
    renderAll();
    renderUserList();
    applyPermissions();
    updateCloudStatus();
    initObserver();
    if (cloud.ready) {
      cloud.auth.onAuthStateChanged(user => {
        if (user) {
          const uname = String(user.email || '').split('@')[0];
          state.currentUser = { id: user.uid, name: cloudName(uname), username: uname, role: 'admin' };
          $('#loginScreen').hidden = true;
          applyPermissions();
          subscribeCloud();
          updateCloudStatus();
        } else {
          state.currentUser = null;
          if (cloud.unsub) { cloud.unsub(); cloud.unsub = null; }
          cloud.cache = {};
          $('#loginScreen').hidden = false;
          applyPermissions();
          updateCloudStatus();
        }
      });
    }
    setInterval(() => checkReminders(false), 30 * 60 * 1000);

    // Yükleme ekranını kapat
    setTimeout(() => {
      $('#loader').classList.add('hidden');
      $('#app').classList.add('ready');
      if (!state.currentUser) {
        $('#loginScreen').hidden = false;
        setTimeout(() => $('#loginUser').focus(), 100);
      } else {
        checkReminders(false);
        const urgent = getAlerts().filter(a => isUrgent(a.info.level));
        if (urgent.length) {
          setTimeout(() => toast('info', 'Sözleşme süresi uyarısı', `${urgent.length} sözleşmenin süresi dolmak üzere veya doldu.`), 500);
        }
      }
    }, 700);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
