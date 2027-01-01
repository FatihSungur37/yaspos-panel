/**
 * Uygulama Yönetim Paneli — Ana Kontrolcü
 * Canlı mod (Supabase) her yerde, yerel mod yalnızca kendi bilgisayarınızda çalışır.
 */
(function (window, document) {
    const STORAGE_KEYS = {
        THEME: 'uyp_theme_v1',
        SESSION: 'uyp_session_v1',
        LOCAL_ADMIN: 'uyp_local_admin_v1',
        CLOUD_CFG: 'uyp_cloud_cfg_v1',
        LOCAL_DB: 'uyp_local_db_v1',
        SELECTED_APP: 'uyp_selected_app_v1',
        FLASH: 'uyp_flash_v1'
    };
    const STATS_REFRESH_MS = 60 * 1000;

    const state = {
        theme: readStore(STORAGE_KEYS.THEME) || 'dark',
        mode: 'cloud', // 'cloud' | 'local'
        session: null,
        activeTab: 'analytics',
        selectedAppId: null,
        db: emptyDb(),
        kvRows: [],
        kvProblem: '',
        dirty: false,
        base: null, // açık formun ekrana geldiği andaki kaydı
        editingAppId: null,
        localBridgeAvailable: false,
        stats: { appId: null, data: null, at: 0, tried: 0, heavy: false, source: '', truncated: false, error: '', loading: null }
    };

    // -------------------------------------------------------------------------
    // Yardımcı Fonksiyonlar
    // -------------------------------------------------------------------------
    function $(id) { return document.getElementById(id); }
    function emptyDb() { return { apps: [], ad_settings: {}, remote_configs: {}, announcements: {}, analytics_events: [] }; }

    function readStore(key) {
        try { return localStorage.getItem(key); } catch (_) { return null; }
    }

    function readStoreJson(key) {
        try { return JSON.parse(readStore(key) || 'null'); } catch (_) { return null; }
    }

    function writeStore(key, value) {
        try { localStorage.setItem(key, value); return true; } catch (_) { return false; }
    }

    function dropStore(key) {
        try { localStorage.removeItem(key); } catch (_) {}
    }

    function escapeHtml(str) {
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    const fmtInt = (n) => Number(n || 0).toLocaleString('tr-TR');
    const fmtMoney = (n) => '₺' + Number(n || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const sameValue = (a, b) => JSON.stringify(a) === JSON.stringify(b);

    function showToast(message, type = 'success') {
        const container = $('toastContainer');
        if (!container) return;
        const el = document.createElement('div');
        el.className = `toast ${type}`;
        const icon = ic(type === 'error' ? 'alert' : (type === 'info' ? 'info' : 'check'));
        el.innerHTML = `<span class="toast-icon ${type === 'error' ? 'error' : (type === 'info' ? 'info' : 'success')}">${icon}</span><span>${escapeHtml(message)}</span>`;
        container.appendChild(el);
        setTimeout(() => {
            el.style.opacity = '0';
            el.style.transition = 'opacity 0.25s ease';
            setTimeout(() => el.remove(), 260);
        }, type === 'error' ? 7000 : 3400);
    }

    async function copyText(text, label = 'Panoya kopyalandı') {
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(text);
            } else {
                const ta = document.createElement('textarea');
                ta.value = text;
                document.body.appendChild(ta);
                ta.select();
                const done = document.execCommand('copy');
                ta.remove();
                if (!done) throw new Error('copy');
            }
            showToast(label, 'info');
        } catch (_) {
            showToast('Kopyalama başarısız oldu.', 'error');
        }
    }

    /** Bir düğmeyi iş bitene kadar kilitler: çift tıklama iki kez kaydetmez. */
    async function withBusy(button, label, work) {
        if (button && button.disabled) return;
        const old = button ? button.innerHTML : '';
        if (button) {
            button.disabled = true;
            button.textContent = label;
        }
        try {
            await work();
        } finally {
            if (button) {
                button.disabled = false;
                button.innerHTML = old;
            }
        }
    }

    /** Cevap beklenirken ekranı kilitler: o sırada yazılan bir şey sessizce kaybolmasın. */
    async function holdPage(work) {
        $('dashboardScreen').inert = true;
        document.body.classList.add('is-busy');
        try {
            return await work();
        } finally {
            $('dashboardScreen').inert = false;
            document.body.classList.remove('is-busy');
        }
    }

    function showError(err, fallback) {
        if (err && err.code === 'SESSION') {
            showLoginAgain(err.message);
            return;
        }
        const known = window.PanelError && err instanceof window.PanelError;
        if (!known) console.error(err);
        showToast(known ? err.message : (fallback || 'Beklenmeyen bir hata oluştu. Sayfayı yenileyip yeniden deneyin.'), 'error');
    }

    // -------------------------------------------------------------------------
    // Hangi modda çalışıyoruz?
    // -------------------------------------------------------------------------
    function isLocalPlace() {
        const h = window.location.hostname || '';
        return window.location.protocol === 'file:' || h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1';
    }

    function getLocalAdminCreds() {
        const saved = readStoreJson(STORAGE_KEYS.LOCAL_ADMIN);
        if (saved && saved.email && saved.password) return Object.assign({ isDefault: false }, saved);
        return Object.assign({ isDefault: true }, window.PanelDefaults.LOCAL_DEMO_LOGIN);
    }

    function getCloudConfig() {
        const cfg = Object.assign({}, window.PanelDefaults.DEFAULT_CLOUD_CONFIG);
        const saved = readStoreJson(STORAGE_KEYS.CLOUD_CFG);
        if (saved && saved.useServiceKey) {
            dropStore(STORAGE_KEYS.CLOUD_CFG); // tam yetkili anahtar tarayıcıda saklanmaz
        } else if (saved && saved.projectUrl && saved.apiKey) {
            cfg.enabled = saved.enabled !== false;
            cfg.projectUrl = saved.projectUrl;
            cfg.apiKey = saved.apiKey;
        }
        if (!isLocalPlace()) cfg.enabled = true; // internetteki panel yalnızca canlı modda çalışır
        return cfg;
    }

    function setCloudEnabled(enabled) {
        const cfg = getCloudConfig();
        writeStore(STORAGE_KEYS.CLOUD_CFG, JSON.stringify({ enabled, projectUrl: cfg.projectUrl, apiKey: cfg.apiKey }));
    }

    function isCloudReady(cfg) {
        return Boolean(cfg.enabled && cfg.projectUrl && cfg.apiKey);
    }

    function resolveAdMode(ads) {
        if (!ads || typeof ads !== 'object') return 'test';
        if (ads.ad_mode === 'off' || ads.ad_mode === 'test' || ads.ad_mode === 'live') return ads.ad_mode;
        return ads.ads_enabled === false ? 'off' : 'test';
    }

    // -------------------------------------------------------------------------
    // Yerel mod verisi (Paneli_Baslat.bat sunucusu veya bu tarayıcı)
    // -------------------------------------------------------------------------
    async function readLocalBridge() {
        if (!window.location.protocol.startsWith('http')) return null;
        let res;
        try {
            res = await fetch('/api/local-state', { cache: 'no-store' });
        } catch (_) {
            return null;
        }
        if (!res.ok) {
            if (res.status === 500) throw new window.PanelError('local_db.json dosyası okunamadı. Sunucu penceresindeki açıklamaya bakın.', 'LOCAL');
            return null;
        }
        const db = await res.json().catch(() => null);
        return db && Array.isArray(db.apps) ? db : null;
    }

    async function loadLocalDatabase() {
        const bridgeDb = await readLocalBridge();
        state.localBridgeAvailable = Boolean(bridgeDb);
        if (bridgeDb) {
            state.db = Object.assign(emptyDb(), bridgeDb);
            return;
        }
        const saved = readStoreJson(STORAGE_KEYS.LOCAL_DB);
        state.db = saved && Array.isArray(saved.apps) && saved.apps.length > 0
            ? Object.assign(emptyDb(), saved)
            : window.PanelDefaults.createInitialDatabase();
    }

    /** Önce en güncel hali okur, yalnızca istenen değişikliği yapar, sonra yazar. Yazılamazsa hata verir. */
    async function changeLocalDb(change) {
        if (state.localBridgeAvailable) {
            const fresh = await readLocalBridge();
            if (!fresh) throw new window.PanelError('Yerel sunucu kapalı, kaydedilemedi. Paneli_Baslat.bat açık mı?', 'LOCAL');
            const db = Object.assign(emptyDb(), fresh);
            change(db);
            let res = null;
            try {
                res = await fetch('/api/local-sync', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(db)
                });
            } catch (_) {}
            if (!res || !res.ok) throw new window.PanelError('Yerel sunucuya yazılamadı, kaydedilmedi.', 'LOCAL');
            state.db = db;
            return;
        }
        const saved = readStoreJson(STORAGE_KEYS.LOCAL_DB);
        const db = saved && Array.isArray(saved.apps) && saved.apps.length > 0 ? Object.assign(emptyDb(), saved) : JSON.parse(JSON.stringify(state.db));
        change(db);
        if (!writeStore(STORAGE_KEYS.LOCAL_DB, JSON.stringify(db))) throw new window.PanelError('Tarayıcının kayıt alanı dolu, kaydedilemedi.', 'LOCAL');
        state.db = db;
    }

    // -------------------------------------------------------------------------
    // Seçili uygulama
    // -------------------------------------------------------------------------
    function getSelectedApp(customId) {
        const id = customId || state.selectedAppId;
        return state.db.apps.find((a) => a.id === id) || null;
    }

    function ensureSelectedApp() {
        const savedId = state.selectedAppId || readStore(STORAGE_KEYS.SELECTED_APP);
        const found = state.db.apps.find((a) => a.id === savedId) || state.db.apps[0] || null;
        state.selectedAppId = found ? found.id : null;
        if (found) {
            writeStore(STORAGE_KEYS.SELECTED_APP, found.id);
            ensureChildRecordsForApp(found.id);
        }
    }

    /** Bir uygulamanın ayar satırı gerçekten hiç yoksa varsayılanı gösterir (okuma hatasında buraya gelinmez). */
    function ensureChildRecordsForApp(appId) {
        const app = getSelectedApp(appId);
        if (!app) return;
        const bundle = window.PanelDefaults.createDefaultAppBundle(app);
        if (!state.db.ad_settings[appId]) state.db.ad_settings[appId] = bundle.ad_settings;
        if (!state.db.remote_configs[appId]) state.db.remote_configs[appId] = bundle.remote_config;
        if (!state.db.announcements[appId]) state.db.announcements[appId] = bundle.announcement;
    }

    /** Form ekrana gelirken o anki kaydı saklar: "ne değişti" sorusu hep buna göre cevaplanır. */
    function openForm(table, appId) {
        const row = state.db[table][appId];
        state.base = { table, appId, row: JSON.parse(JSON.stringify(row)) };
        return row;
    }

    function formBase(table, appId) {
        const b = state.base;
        return b && b.table === table && b.appId === appId ? b.row : (state.db[table][appId] || {});
    }

    /** Ayar satırını kaydeder: yalnızca formda değiştirilen alanlar gider. Değişiklik yoksa false döner. */
    async function saveSettingsRow(table, appId, payload) {
        const before = formBase(table, appId);
        const changed = {};
        Object.keys(payload).forEach((k) => { if (!sameValue(before[k], payload[k])) changed[k] = payload[k]; });
        if (Object.keys(changed).length === 0) return false;

        const mergeCustom = (current) => {
            const old = before.custom_config || {};
            const next = payload.custom_config;
            const merged = Object.assign({}, current && typeof current === 'object' ? current : {});
            Object.keys(old).forEach((k) => { if (!(k in next)) delete merged[k]; });
            Object.keys(next).forEach((k) => { if (!sameValue(old[k], next[k])) merged[k] = next[k]; });
            return merged;
        };

        if (state.mode === 'cloud') {
            if (changed.custom_config) {
                const live = await window.SupabaseCloud.readRow(table, appId);
                if (live) changed.custom_config = mergeCustom(live.custom_config);
            }
            state.db[table][appId] = await window.SupabaseCloud.saveFields(table, appId, changed, payload);
        } else {
            await changeLocalDb((db) => {
                const row = Object.assign({ app_id: appId }, before, db[table][appId] || {});
                if (changed.custom_config) changed.custom_config = mergeCustom(row.custom_config);
                db[table][appId] = Object.assign(row, changed, { updated_at: new Date().toISOString() });
            });
        }
        return true;
    }

    /** Canlı modda "yayınlandı", yerel modda "yalnızca bu bilgisayarda" der. */
    function savedMessage(what) {
        return state.mode === 'cloud'
            ? `${what} canlı oyuna kaydedildi. Oyuncular bir sonraki açılışta görür.`
            : `${what} yerel modda kaydedildi. Canlı oyun değişmedi.`;
    }

    // -------------------------------------------------------------------------
    // Kaydedilmemiş değişiklik uyarısı
    // -------------------------------------------------------------------------
    function mayLeaveForm() {
        if (!state.dirty) return true;
        if (!window.confirm('Kaydetmediğiniz değişiklikler var. Kaydetmeden devam edilsin mi?')) return false;
        state.dirty = false;
        return true;
    }

    // -------------------------------------------------------------------------
    // Tema (Koyu / Açık Mod)
    // -------------------------------------------------------------------------
    function applyTheme(theme) {
        state.theme = theme === 'light' ? 'light' : 'dark';
        document.documentElement.setAttribute('data-theme', state.theme);
        writeStore(STORAGE_KEYS.THEME, state.theme);
        const icon = ic(state.theme === 'dark' ? 'sun' : 'moon');
        const title = state.theme === 'dark' ? 'Açık Temaya Geç' : 'Koyu Temaya Geç';
        ['themeToggleLogin', 'themeToggleTop'].forEach((id) => {
            $(id).innerHTML = icon;
            $(id).title = title;
            $(id).setAttribute('aria-label', title);
        });
    }

    function toggleTheme() {
        applyTheme(state.theme === 'dark' ? 'light' : 'dark');
    }

    // -------------------------------------------------------------------------
    // Oturum (Giriş Yap / Çıkış Yap)
    // -------------------------------------------------------------------------
    function updateModeBadges() {
        const isCloud = state.mode === 'cloud';
        const text = isCloud ? 'Canlı Mod' : 'Yerel Mod (canlı oyunu etkilemez)';
        ['loginModeBadge', 'topModeBadge'].forEach((id) => {
            $(id).className = `mode-pill ${isCloud ? 'cloud' : 'local'}`;
            $(id).innerHTML = `<span class="status-dot"></span><span>${text}</span>`;
        });

        const creds = getLocalAdminCreds();
        $('loginDemoBox').classList.toggle('hidden', isCloud || !creds.isDefault);
        if (creds.isDefault && !isCloud) {
            $('demoEmailCode').textContent = creds.email;
            $('demoPassCode').textContent = creds.password;
        }
        $('loginCloudHintBox').classList.toggle('hidden', !isCloud);
        $('btnQuickLocalFallback').classList.toggle('hidden', !isLocalPlace());
        $('loginHint').textContent = isCloud
            ? 'Şifrenizi unutursanız Supabase > Authentication > Users bölümünden yenileyebilirsiniz.'
            : 'Yerel mod yalnızca bu bilgisayarda denemek içindir. Canlı oyunu değiştirmez.';
        $('btnSimulateEvent').classList.toggle('hidden', isCloud);
        $('btnSwitchLocalMode').classList.toggle('hidden', !isLocalPlace() || !isCloud);
        $('localAdminCard').classList.toggle('hidden', !isLocalPlace());
    }

    function storeSession() {
        if (state.session) writeStore(STORAGE_KEYS.SESSION, JSON.stringify(state.session));
    }

    function connectAdapterToSession() {
        window.SupabaseCloud.onSessionChanged = (tokens) => {
            if (!state.session || state.session.mode !== 'cloud') return;
            Object.assign(state.session, tokens);
            storeSession();
        };
        window.SupabaseCloud.readStoredSession = () => {
            const saved = readStoreJson(STORAGE_KEYS.SESSION);
            return saved && saved.mode === 'cloud' && state.session && saved.email === state.session.email ? saved : null;
        };
    }

    async function handleLoginSubmit(e) {
        e.preventDefault();
        const email = ($('loginEmail').value || '').trim();
        const password = $('loginPassword').value || '';
        const errBox = $('loginError');
        errBox.classList.add('hidden');
        if (!email || !password) {
            errBox.textContent = 'Lütfen e-posta ve şifrenizi girin.';
            errBox.classList.remove('hidden');
            return;
        }

        await withBusy($('loginSubmitBtn'), 'Doğrulanıyor...', async () => {
            try {
                const cfg = getCloudConfig();
                if (isCloudReady(cfg)) {
                    state.session = null;
                    window.SupabaseCloud.configure(cfg.projectUrl, cfg.apiKey, null);
                    const tokens = await window.SupabaseCloud.signInWithPassword(email, password);
                    const db = await window.SupabaseCloud.fetchAllDashboardData();
                    state.mode = 'cloud';
                    state.db = db;
                    state.session = Object.assign({ email, mode: 'cloud', loginAt: new Date().toISOString() }, tokens);
                } else {
                    const creds = getLocalAdminCreds();
                    if (email.toLowerCase() !== creds.email.toLowerCase() || password !== creds.password) {
                        throw new window.PanelError('E-posta veya şifre hatalı.', 'LOGIN');
                    }
                    await loadLocalDatabase();
                    state.mode = 'local';
                    state.session = { email, mode: 'local', loginAt: new Date().toISOString() };
                }
                storeSession();
                $('loginPassword').value = '';
                hidePassword();
                const keepForm = state.dirty && Boolean(getSelectedApp());
                ensureSelectedApp();
                enterDashboardUI(keepForm);
                showToast(keepForm ? 'Yeniden giriş yapıldı. Yazdıklarınız duruyor, Kaydet düğmesine tekrar basın.' : 'Hoş geldiniz!');
            } catch (err) {
                errBox.textContent = window.PanelError && err instanceof window.PanelError ? err.message : 'Giriş yapılamadı. Sayfayı yenileyip yeniden deneyin.';
                errBox.classList.remove('hidden');
                if (!(err instanceof window.PanelError)) console.error(err);
            }
        });
    }

    function hidePassword() {
        $('loginPassword').type = 'password';
        $('btnTogglePass').textContent = 'Göster';
    }

    /** Oturum süresi dolunca: formda yazılanlar silinmeden giriş ekranına döner. */
    function showLoginAgain(message) {
        dropStore(STORAGE_KEYS.SESSION);
        if (state.session) $('loginEmail').value = state.session.email || '';
        state.session = null;
        state.mode = isCloudReady(getCloudConfig()) ? 'cloud' : 'local';
        $('dashboardScreen').classList.add('hidden');
        $('loginScreen').classList.remove('hidden');
        $('loginError').textContent = message;
        $('loginError').classList.remove('hidden');
        updateModeBadges();
    }

    async function handleLogout() {
        if (!mayLeaveForm()) return;
        if (state.mode === 'cloud') await window.SupabaseCloud.signOut();
        dropStore(STORAGE_KEYS.SESSION);
        try { sessionStorage.setItem(STORAGE_KEYS.FLASH, 'Oturum kapatıldı.'); } catch (_) {}
        window.location.reload(); // ekrandaki bütün veriler de temizlenir
    }

    async function restoreSessionOnBoot() {
        const cfg = getCloudConfig();
        state.mode = isCloudReady(cfg) ? 'cloud' : 'local';
        updateModeBadges();
        if (state.mode === 'local') $('loginEmail').value = getLocalAdminCreds().email;

        const sess = readStoreJson(STORAGE_KEYS.SESSION);
        if (!sess || !sess.email || sess.mode !== state.mode || (sess.mode === 'cloud' && !sess.accessToken)) return;
        state.session = sess;
        try {
            if (state.mode === 'cloud') {
                window.SupabaseCloud.configure(cfg.projectUrl, cfg.apiKey, sess);
                state.db = await window.SupabaseCloud.fetchAllDashboardData();
            } else {
                await loadLocalDatabase();
            }
            ensureSelectedApp();
            enterDashboardUI(false);
        } catch (err) {
            const endSession = err && (err.code === 'SESSION' || err.code === 'FORBIDDEN');
            if (!(err instanceof window.PanelError)) console.error(err);
            $('loginEmail').value = sess.email;
            $('loginError').textContent = `${err instanceof window.PanelError ? err.message : 'Panel açılamadı.'}${endSession ? '' : ' Sayfayı yenileyince oturumunuz devam eder.'}`;
            $('loginError').classList.remove('hidden');
            if (endSession) dropStore(STORAGE_KEYS.SESSION);
            state.session = null;
        }
    }

    function enterDashboardUI(keepForm) {
        $('loginScreen').classList.add('hidden');
        $('loginError').classList.add('hidden');
        $('dashboardScreen').classList.remove('hidden');
        updateSessionChip();
        updateModeBadges();
        renderAppSelectorAndHeader();
        if (!keepForm) showTab(state.activeTab || 'analytics');
    }

    function updateSessionChip() {
        const email = (state.session && state.session.email) || '-';
        $('adminEmailDisplay').textContent = email;
        $('adminAvatarInitial').textContent = (email[0] || 'A').toLocaleUpperCase('tr-TR');
    }

    // -------------------------------------------------------------------------
    // Üst menü
    // -------------------------------------------------------------------------
    /** index.html'deki ikon setinden bir ikon. */
    const ic = (name) => `<svg class="ic" aria-hidden="true"><use href="#i-${name}"/></svg>`;

    function renderAppIconHtml(app, cls = 'app-icon-img') {
        const profile = window.GameProfiles.get(app);
        if (profile && profile.icon) return `<img src="${profile.icon}" alt="" class="${cls}">`;
        return `<span class="${cls} app-icon-emoji">${escapeHtml((app && app.icon_emoji) || '🎮')}</span>`;
    }

    function setTitle(id, app, text) {
        $(id).innerHTML = `${renderAppIconHtml(app, 'app-title-icon')} ${escapeHtml(app.name)} — ${escapeHtml(text)}`;
    }

    function setBadge(id, text, cls) {
        $(id).textContent = text;
        $(id).className = `nav-badge ${cls}`.trim();
    }

    function renderAppSelectorAndHeader() {
        const app = getSelectedApp();
        window.GameProfiles.apply(app);
        $('topAppSelect').innerHTML = state.db.apps.map((a) =>
            `<option value="${escapeHtml(a.id)}" ${app && a.id === app.id ? 'selected' : ''}>${escapeHtml(a.name)}</option>`).join('') || '<option value="">Uygulama yok</option>';
        $('appsCountBadge').textContent = String(state.db.apps.length);
        $('topAppEmoji').innerHTML = renderAppIconHtml(app);
        $('topPlatformBadge').textContent = app ? app.platform : '-';
        $('topVersionBadge').textContent = app ? `v${app.active_version || '1.0.0'}` : '-';
        $('ctxPackageName').textContent = app ? app.package_name : '-';
        $('ctxAppKey').textContent = app ? app.app_key : '-';
        $('btnCopyCtxKey').disabled = !app;
        if (!app) {
            setBadge('adsStatusNavBadge', '-', '');
            setBadge('annStatusNavBadge', '-', '');
            return;
        }

        ensureChildRecordsForApp(app.id);
        const adMode = resolveAdMode(state.db.ad_settings[app.id]);
        if (adMode === 'off') setBadge('adsStatusNavBadge', 'KAPALI', 'warn');
        else if (adMode === 'live') setBadge('adsStatusNavBadge', 'CANLI', 'live');
        else setBadge('adsStatusNavBadge', 'TEST', 'test');

        const ann = state.db.announcements[app.id];
        if (ann.maintenance_mode) setBadge('annStatusNavBadge', 'BAKIM', 'warn');
        else if (ann.force_update_enabled) setBadge('annStatusNavBadge', 'ZORUNLU', 'warn');
        else if (ann.announcement_enabled) setBadge('annStatusNavBadge', 'AKTİF', 'live');
        else setBadge('annStatusNavBadge', 'PASİF', '');
    }

    function onAppSelectionChange(newAppId) {
        if (!newAppId || newAppId === state.selectedAppId) return;
        if (!mayLeaveForm()) {
            $('topAppSelect').value = state.selectedAppId;
            return;
        }
        state.selectedAppId = newAppId;
        writeStore(STORAGE_KEYS.SELECTED_APP, newAppId);
        renderAppSelectorAndHeader();
        renderActiveTabContent();
        showToast(`"${getSelectedApp().name}" seçildi.`, 'info');
    }

    // -------------------------------------------------------------------------
    // Sekme (Tab) Geçişleri
    // -------------------------------------------------------------------------
    function switchTab(tabName) {
        closeMobileMenu();
        if (tabName !== state.activeTab && !mayLeaveForm()) return;
        if (tabName === state.activeTab && state.dirty) return; // açık formu sıfırlama
        showTab(tabName);
    }

    function showTab(tabName) {
        state.activeTab = tabName;
        document.querySelectorAll('.nav-btn[data-tab]').forEach((btn) => {
            btn.classList.toggle('active', btn.getAttribute('data-tab') === tabName);
        });
        window.scrollTo(0, 0);
        renderActiveTabContent();
    }

    function closeMobileMenu() {
        $('sidebar').classList.remove('open');
        $('sidebarOverlay').classList.remove('open');
    }

    function renderActiveTabContent() {
        const tab = state.activeTab;
        const needsApp = tab !== 'apps' && tab !== 'settings';
        const blocked = needsApp && !getSelectedApp();
        $('noAppNotice').classList.toggle('hidden', !blocked);
        document.querySelectorAll('.tab-section').forEach((sec) => {
            sec.classList.toggle('hidden', blocked || sec.id !== `tab-${tab}`);
        });
        state.dirty = false;
        if (blocked) return;
        if (tab === 'analytics') renderAnalyticsTab();
        else if (tab === 'ads') renderAdsTab();
        else if (tab === 'remote') renderRemoteConfigTab();
        else if (tab === 'announcements') renderAnnouncementsTab();
        else if (tab === 'apps') renderAppsManagementTab();
        else if (tab === 'settings') populateSettingsTabInputs();
    }

    // -------------------------------------------------------------------------
    // SEKME 1: İSTATİSTİK
    // -------------------------------------------------------------------------
    function renderAnalyticsTab() {
        const app = getSelectedApp();
        setTitle('analyticsAppTitle', app, 'Canlı İstatistik');
        if (state.stats.appId !== app.id) {
            state.stats = { appId: app.id, data: null, at: 0, tried: 0, heavy: false, source: '', truncated: false, error: '', loading: null };
        }
        renderStats();
        if (Date.now() - state.stats.tried > STATS_REFRESH_MS / 2) refreshStats();
    }

    async function loadStats(appId) {
        if (state.mode === 'local') {
            const bridgeDb = state.localBridgeAvailable ? await readLocalBridge() : null;
            if (bridgeDb) state.db.analytics_events = bridgeDb.analytics_events || [];
            const events = state.db.analytics_events.filter((e) => e.app_id === appId);
            return { data: window.PanelStats.compute(events, { keepTests: true }), source: 'local', truncated: false };
        }
        const ready = await window.SupabaseCloud.fetchStats(appId);
        if (ready) return { data: ready, source: 'sql', truncated: false };
        const got = await window.SupabaseCloud.fetchEvents(appId);
        return { data: window.PanelStats.compute(got.events), source: 'events', truncated: got.truncated };
    }

    /** Sayıları yeniden okur. Aynı anda tek okuma yapılır; uygulama değiştiyse eski cevap atılır. */
    async function refreshStats() {
        const slot = state.stats;
        if (!slot.appId) return;
        if (slot.loading) return slot.loading;
        slot.tried = Date.now();
        slot.loading = (async () => {
            try {
                const got = await loadStats(slot.appId);
                Object.assign(slot, got, { at: Date.now(), error: '', heavy: Date.now() - slot.tried > 3000 });
            } catch (err) {
                if (err && err.code === 'SESSION') {
                    if (state.session) showLoginAgain(err.message);
                    return;
                }
                if (!(err instanceof window.PanelError)) console.error(err);
                slot.error = err instanceof window.PanelError ? err.message : 'İstatistikler hesaplanamadı.';
                slot.heavy = err.code === 'SERVER';
            } finally {
                slot.loading = null;
                if (state.stats === slot && state.activeTab === 'analytics') renderStats();
            }
        })();
        if (state.activeTab === 'analytics') renderStats();
        return slot.loading;
    }

    function autoRefreshStats() {
        if (state.session && state.activeTab === 'analytics' && !document.hidden && getSelectedApp() && !state.stats.heavy
            && Date.now() - state.stats.tried >= STATS_REFRESH_MS - 1000) refreshStats();
    }

    function renderStats() {
        const slot = state.stats;
        const d = slot.data;
        const time = slot.at ? new Date(slot.at).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '';
        $('statsUpdatedAt').textContent = slot.loading ? 'Sayılar okunuyor...' : (time ? `Son okuma: ${time}` : '');
        $('btnRefreshStats').disabled = Boolean(slot.loading);

        const notes = [];
        if (slot.error) notes.push(`${slot.error}${d ? ' Ekrandaki sayılar son okumadan kalmadır.' : ''}`);
        if (slot.source === 'local') notes.push('Yerel moddasınız: buradaki sayılar örnek ve deneme kayıtlarıdır, gerçek oyuncular değildir.');
        if (slot.source === 'events') notes.push('Veritabanı güncellemesi henüz yapılmamış. supabase_guncelleme_1.sql dosyasını Supabase SQL Editor\'de bir kez çalıştırın.');
        if (slot.truncated) notes.push('Kayıt sayısı çok olduğu için yalnızca son 10.000 kayıt sayıldı.');
        $('statsNotice').textContent = notes.join(' ');
        $('statsNotice').classList.toggle('hidden', notes.length === 0);

        $('kpiDau').textContent = d ? fmtInt(d.players_today) : '–';
        $('kpiDauSub').textContent = d ? `Bugüne kadar toplam ${fmtInt(d.devices)} cihaz` : '';
        $('kpiOpens').textContent = d ? fmtInt(d.opens) : '–';
        $('kpiOpensSub').innerHTML = d ? weeklyTrendHtml(d) : '';
        $('kpiAds').textContent = d ? fmtInt(d.ads) : '–';
        const other = d ? d.ads - d.ads_rewarded - d.ads_interstitial - d.ads_banner : 0;
        $('kpiAdsSub').textContent = d ? `${fmtInt(d.ads_rewarded)} ödüllü • ${fmtInt(d.ads_interstitial)} geçiş${d.ads_banner ? ` • ${fmtInt(d.ads_banner)} banner` : ''}${other ? ` • ${fmtInt(other)} diğer` : ''}` : '';
        $('kpiVip').textContent = d ? fmtInt(d.vip) : '–';
        const rate = d && d.devices ? (d.vip_devices / d.devices) * 100 : 0;
        $('kpiVipSub').textContent = d ? `${fmtMoney(d.vip_revenue)} • Alanların oranı %${rate.toLocaleString('tr-TR', { maximumFractionDigits: 2 })}` : '';

        if (!d) {
            const text = `<p class="empty-text">${slot.error ? 'Sayılar okunamadı.' : 'Sayılar okunuyor...'}</p>`;
            ['sevenDayChartBox', 'sevenDayAdVipChartBox', 'hardestLevelsBox', 'adBreakdownBox'].forEach((id) => { $(id).innerHTML = text; });
            $('recentEventsTbody').innerHTML = '';
            return;
        }
        renderPlayersChart(d.days);
        renderAdVipChart(d.days);
        renderAdBreakdownDonut(d);
        renderHardestLevels(d.levels);
        renderRecentEventsTable(d.recent);
    }

    function weeklyTrendHtml(d) {
        if (!d.opens_prev7) return 'Haftalık karşılaştırma için yeterli kayıt yok';
        const pct = Math.round(((d.opens_last7 - d.opens_prev7) / d.opens_prev7) * 100);
        const cls = pct > 0 ? 'badge-emerald' : (pct < 0 ? 'badge-rose' : 'badge-accent');
        return `<span class="badge ${cls}">${pct > 0 ? '+' : (pct < 0 ? '−' : '')}%${fmtInt(Math.abs(pct))}</span> son 7 gün, önceki 7 güne göre`;
    }

    // --- Grafikler: gerçek kutu genişliğinde çizilir, yazılar telefonda da okunur
    function niceMax(value) {
        const step = Math.max(1, value / 4);
        const pow = Math.pow(10, Math.floor(Math.log10(step)));
        const nice = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= step && Number.isInteger(s)) || Math.ceil(step);
        return nice * 4;
    }

    function dayLabel(key) {
        return new Date(key + 'T12:00:00Z').toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
    }

    function chartFrame(boxId, days, padR, leftMax, rightMax) {
        const w = Math.max(260, Math.min(1000, Math.round($(boxId).clientWidth) || 560));
        const f = { w, h: 235, padL: 40, padR, padT: 14, padB: 30 };
        f.plotW = w - f.padL - f.padR;
        f.plotH = f.h - f.padT - f.padB;
        f.slot = f.plotW / days.length;
        f.x = (i) => f.padL + f.slot * (i + 0.5);
        f.y = (v, max) => f.padT + f.plotH - (v / max) * f.plotH;
        let svg = '';
        for (let g = 0; g <= 4; g++) {
            const y = f.padT + (g / 4) * f.plotH;
            svg += `<line x1="${f.padL}" y1="${y}" x2="${w - f.padR}" y2="${y}" stroke="currentColor" stroke-opacity="0.12" stroke-dasharray="4 4"/>`;
            svg += `<text x="${f.padL - 8}" y="${y + 4}" text-anchor="end" class="chart-text">${fmtInt(leftMax * (1 - g / 4))}</text>`;
            if (rightMax) svg += `<text x="${w - f.padR + 8}" y="${y + 4}" class="chart-text chart-text-vip">${fmtInt(rightMax * (1 - g / 4))}</text>`;
        }
        days.forEach((d, i) => {
            const label = dayLabel(d.day);
            svg += `<text x="${f.x(i).toFixed(1)}" y="${f.h - 8}" text-anchor="middle" class="chart-text">${escapeHtml(f.slot < 44 ? label.split(' ')[0] : label)}</text>`;
        });
        f.svg = svg;
        return f;
    }

    const linePoints = (f, days, key, max) => days.map((d, i) => `${f.x(i).toFixed(1)},${f.y(d[key], max).toFixed(1)}`).join(' ');

    function dots(f, days, key, max, color, unit) {
        return days.map((d, i) => `<circle cx="${f.x(i).toFixed(1)}" cy="${f.y(d[key], max).toFixed(1)}" r="4.5" fill="${color}"><title>${escapeHtml(dayLabel(d.day))}: ${fmtInt(d[key])} ${unit}</title></circle>`).join('');
    }

    function legend(items) {
        return `<div class="chart-legend">${items.map(([color, text]) => `<span><span class="legend-dot" style="background:${color};"></span>${text}</span>`).join('')}</div>`;
    }

    function renderPlayersChart(days) {
        const max = niceMax(Math.max(4, ...days.map((d) => Math.max(d.opens, d.players))));
        const f = chartFrame('sevenDayChartBox', days, 14, max);
        const base = f.padT + f.plotH;
        const opens = linePoints(f, days, 'opens', max);
        $('sevenDayChartBox').innerHTML = `
            <svg viewBox="0 0 ${f.w} ${f.h}" class="svg-chart" role="img" aria-label="Son 7 günün oyuncu ve açılış grafiği">
                ${f.svg}
                <polygon points="${f.x(0).toFixed(1)},${base} ${opens} ${f.x(days.length - 1).toFixed(1)},${base}" fill="#6366f1" fill-opacity="0.14"/>
                <polyline fill="none" stroke="#6366f1" stroke-width="3" stroke-linejoin="round" points="${opens}"/>
                <polyline fill="none" stroke="#10b981" stroke-width="2.6" stroke-dasharray="6 4" stroke-linejoin="round" points="${linePoints(f, days, 'players', max)}"/>
                ${dots(f, days, 'opens', max, '#6366f1', 'açılış')}
                ${dots(f, days, 'players', max, '#10b981', 'oyuncu')}
            </svg>
            ${legend([['#6366f1', 'Oyun açılışı'], ['#10b981', 'Oynayan kişi']])}`;
    }

    function renderAdVipChart(days) {
        const maxAds = niceMax(Math.max(4, ...days.map((d) => d.ads)));
        const maxVip = niceMax(Math.max(4, ...days.map((d) => d.vip)));
        const f = chartFrame('sevenDayAdVipChartBox', days, 34, maxAds, maxVip);
        const barW = Math.min(34, f.slot * 0.46);
        const bars = days.map((d, i) => {
            const y = f.y(d.ads, maxAds);
            return `<rect x="${(f.x(i) - barW / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${(f.padT + f.plotH - y).toFixed(1)}" rx="5" fill="#0ea5e9" fill-opacity="0.85"><title>${escapeHtml(dayLabel(d.day))}: ${fmtInt(d.ads)} reklam</title></rect>`;
        }).join('');
        $('sevenDayAdVipChartBox').innerHTML = `
            <svg viewBox="0 0 ${f.w} ${f.h}" class="svg-chart" role="img" aria-label="Son 7 günün reklam ve VIP satış grafiği">
                ${f.svg}
                ${bars}
                <polyline fill="none" stroke="#f59e0b" stroke-width="2.8" stroke-linejoin="round" points="${linePoints(f, days, 'vip', maxVip)}"/>
                ${dots(f, days, 'vip', maxVip, '#f59e0b', 'VIP satışı')}
            </svg>
            ${legend([['#0ea5e9', 'Reklam (sol sayılar)'], ['#f59e0b', 'VIP satışı (sağ sayılar)']])}`;
    }

    function renderAdBreakdownDonut(d) {
        const parts = [
            ['Ödüllü video', '#a855f7', d.ads_rewarded],
            ['Geçiş reklamı', '#0ea5e9', d.ads_interstitial],
            ['Banner', '#f59e0b', d.ads_banner],
            ['Diğer', '#64748b', d.ads - d.ads_rewarded - d.ads_interstitial - d.ads_banner]
        ].filter((p, i) => i < 2 || p[2] > 0);
        const c = 2 * Math.PI * 54;
        let done = 0;
        const rings = d.ads > 0 ? parts.map(([, color, count]) => {
            const len = (count / d.ads) * c;
            const ring = `<circle cx="73" cy="73" r="54" fill="none" stroke="${color}" stroke-width="16" stroke-dasharray="${len} ${c}" stroke-dashoffset="${-done}" transform="rotate(-90 73 73)"/>`;
            done += len;
            return ring;
        }).join('') : '';
        $('adBreakdownBox').innerHTML = `
            <div class="ad-donut-wrap">
                <svg width="146" height="146" viewBox="0 0 146 146" role="img" aria-label="Reklam türü dağılımı">
                    <circle cx="73" cy="73" r="54" fill="none" stroke="currentColor" stroke-opacity="0.12" stroke-width="16"/>
                    ${rings}
                    <text x="73" y="70" text-anchor="middle" font-size="20" font-weight="800" fill="currentColor">${fmtInt(d.ads)}</text>
                    <text x="73" y="88" text-anchor="middle" font-size="11" fill="currentColor" opacity="0.75">reklam</text>
                </svg>
                <div class="ad-legend">
                    ${parts.map(([name, color, count]) => `
                        <div class="legend-item">
                            <span><span class="legend-dot" style="background:${color};"></span>${name}</span>
                            <strong>${fmtInt(count)} (%${d.ads ? Math.round((count / d.ads) * 100) : 0})</strong>
                        </div>`).join('')}
                </div>
            </div>`;
    }

    function renderHardestLevels(levels) {
        if (levels.length === 0) {
            $('hardestLevelsBox').innerHTML = '<p class="empty-text">Henüz kaybedilen bölüm kaydı yok.</p>';
            return;
        }
        const top = levels[0].fails;
        $('hardestLevelsBox').innerHTML = `<div class="level-bars">${levels.map((lv) => {
            const reason = window.PanelStats.reasonText(lv.reason);
            return `
                <div class="level-bar-item">
                    <div class="level-bar-top">
                        <span>Bölüm ${fmtInt(lv.level)}${reason ? ` • <span class="soft-text">${escapeHtml(reason)}</span>` : ''}</span>
                        <span class="rose-text">${fmtInt(lv.fails)} kayıp (%${Math.round((lv.fails / (lv.fails + lv.wins)) * 100)})</span>
                    </div>
                    <div class="level-bar-track"><div class="level-bar-fill" style="width:${Math.max(6, Math.round((lv.fails / top) * 100))}%;"></div></div>
                </div>`;
        }).join('')}</div><p class="form-hint">Yüzde, o bölümdeki denemelerin kaçının kaybedildiğini gösterir.</p>`;
    }

    const EVENT_LABELS = new Map([
        ['app_open', ['Oyun açıldı', 'badge-sky']],
        ['ad_impression', ['Reklam gösterildi', 'badge-accent']],
        ['vip_purchase', ['VIP satın alındı', 'badge-emerald']],
        ['level_fail', ['Bölüm kaybedildi', 'badge-rose']],
        ['level_complete', ['Bölüm geçildi', 'badge-emerald']]
    ]);
    const AD_LABELS = new Map([['rewarded', 'Ödüllü video'], ['interstitial', 'Geçiş reklamı'], ['banner', 'Banner']]);

    function renderRecentEventsTable(events) {
        if (events.length === 0) {
            $('recentEventsTbody').innerHTML = '<tr><td colspan="5" class="empty-text" style="text-align:center;">Henüz kayıt yok.</td></tr>';
            return;
        }
        $('recentEventsTbody').innerHTML = events.map((e) => {
            const [label, cls] = EVENT_LABELS.get(e.event_name) || [e.event_name, 'badge-amber'];
            const level = e.level_number ? `Bölüm ${fmtInt(e.level_number)}` : '-';
            const detail = e.event_name === 'ad_impression' ? (AD_LABELS.get(e.ad_type) || e.ad_type || '-')
                : (e.event_name === 'vip_purchase' ? fmtMoney(e.revenue) : level);
            const when = new Date(e.created_at).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
            const device = String(e.device_id || '-');
            return `
                <tr>
                    <td><span class="badge ${cls}">${escapeHtml(label)}</span></td>
                    <td><code title="${escapeHtml(device)}">${escapeHtml(device.length > 14 ? device.slice(0, 12) + '…' : device)}</code></td>
                    <td>${escapeHtml(detail)}</td>
                    <td>v${escapeHtml(e.app_version || '-')}</td>
                    <td class="soft-text">${escapeHtml(when)}</td>
                </tr>`;
        }).join('');
    }

    /** Yalnızca yerel modda: canlı istatistiğe asla sahte kayıt yazılmaz. */
    async function simulateLocalEvent() {
        const app = getSelectedApp();
        if (!app || state.mode !== 'local') return;
        const choices = [
            { event_name: 'app_open', level_number: 24 },
            { event_name: 'ad_impression', level_number: 27, ad_type: 'rewarded' },
            { event_name: 'ad_impression', level_number: 30, ad_type: 'interstitial' },
            { event_name: 'level_fail', level_number: 24, payload: { reason: 'thorns' } },
            { event_name: 'vip_purchase', level_number: 35, revenue: 79.99 }
        ];
        const pick = choices[Math.floor(Math.random() * choices.length)];
        try {
            await changeLocalDb((db) => {
                db.analytics_events.unshift(Object.assign({
                    id: 'evt_ornek_' + Date.now(),
                    app_id: app.id,
                    device_id: 'ornek_oyuncu_' + Math.floor(10 + Math.random() * 89),
                    platform: app.platform,
                    app_version: app.active_version,
                    ad_type: null,
                    revenue: 0,
                    payload: {},
                    created_at: new Date().toISOString()
                }, pick));
            });
            await refreshStats();
            showToast('Yerel istatistiğe örnek bir kayıt eklendi.', 'info');
        } catch (err) {
            showError(err);
        }
    }

    // -------------------------------------------------------------------------
    // SEKME 2: REKLAM & VIP
    // -------------------------------------------------------------------------
    const isRealAdUnit = (id) => /^ca-app-pub-\d{16}\/\d{6,12}$/.test(id) && !id.startsWith(window.PanelDefaults.GOOGLE_TEST_PREFIX);

    function getSelectedAdMode() {
        const checked = document.querySelector('input[name="adModeRadio"]:checked');
        return checked ? checked.value : 'test';
    }

    function setSelectedAdMode(mode) {
        const radio = document.querySelector(`input[name="adModeRadio"][value="${mode}"]`);
        if (radio) radio.checked = true;
        updateAdModeUI();
    }

    /** Canlı modda gerçek reklam çıkmayacak alanların adları. */
    function badAdFields() {
        const list = [];
        if (!isRealAdUnit($('admobInterstitialId').value.trim())) list.push('Geçiş (Interstitial) ID');
        if ($('adsRewardedToggle').checked && !isRealAdUnit($('admobRewardedId').value.trim())) list.push('Ödüllü (Rewarded) ID');
        return list;
    }

    function updateAdModeUI() {
        const mode = getSelectedAdMode();
        document.querySelectorAll('.ad-mode-card').forEach((card) => {
            const own = card.getAttribute('data-mode');
            ['off', 'test', 'live'].forEach((m) => card.classList.toggle(`is-${m}`, own === m && mode === m));
        });

        const banner = $('adModeGuardBanner');
        const bad = mode === 'live' ? badAdFields() : [];
        banner.className = `ad-mode-banner mode-${mode}${bad.length ? ' has-warning' : ''}`;
        if (mode === 'off') {
            banner.innerHTML = `${ic('ban')} <strong>Reklamlar kapalı:</strong> Oyunda hiçbir reklam çıkmaz.`;
        } else if (mode === 'test') {
            banner.innerHTML = `${ic('flask')} <strong>Test modu:</strong> Kimlikleriniz yazılı olsa bile oyun yalnızca Google'ın test reklamlarını gösterir. Para kazandırmaz, ban riski yoktur.`;
        } else if (bad.length) {
            banner.innerHTML = `${ic('alert')} <strong>Dikkat:</strong> ${escapeHtml(bad.join(' ve '))} boş, hatalı ya da Google test kimliği. Bu alanlarda gerçek reklam çıkmaz.`;
        } else {
            banner.innerHTML = `${ic('rocket')} <strong>Canlı yayın:</strong> Oyun gerçek reklam gösterir. Kendi telefonunuzda reklamlara tıklamayın.`;
        }
    }

    function renderAdsTab() {
        const app = getSelectedApp();
        const ads = openForm('ad_settings', app.id);
        setTitle('adsAppTitle', app, 'Reklam ve VIP');

        $('adsInterstitialEvery').value = ads.interstitial_every_n_levels ?? 3;
        $('adsInterstitialStart').value = ads.interstitial_start_level ?? 20;
        $('adsRewardedToggle').checked = Boolean(ads.rewarded_enabled);
        $('adsBannerToggle').checked = Boolean(ads.banner_enabled);
        $('adsNetworkSelect').value = ads.ad_network || 'AdMob';
        $('admobAppId').value = ads.admob_app_id || '';
        $('admobBannerId').value = ads.admob_banner_id || '';
        $('admobInterstitialId').value = ads.admob_interstitial_id || '';
        $('admobRewardedId').value = ads.admob_rewarded_id || '';
        $('unityGameId').value = ads.unity_game_id || '';
        $('unityBannerId').value = ads.unity_banner_id || '';
        $('unityInterstitialId').value = ads.unity_interstitial_id || '';
        $('unityRewardedId').value = ads.unity_rewarded_id || '';
        $('vipProductId').value = ads.vip_product_id || '';
        $('vipPriceInput').value = ads.vip_price || '';
        $('vipBonusCoinsInput').value = ads.vip_bonus_coins ?? 250;
        $('vipCampaignTagInput').value = ads.vip_campaign_tag || '';

        setSelectedAdMode(resolveAdMode(ads));
        updateVipLivePreview();
    }

    function updateVipLivePreview() {
        const tag = $('vipCampaignTagInput').value.trim();
        $('previewVipTag').textContent = tag;
        $('previewVipTag').classList.toggle('hidden', !tag);
        $('previewVipBonus').textContent = `Hemen +${fmtInt(parseInt($('vipBonusCoinsInput').value, 10) || 0)} altın`;
        $('previewVipPriceBtn').textContent = $('vipPriceInput').value.trim() || '-';

        const mode = getSelectedAdMode();
        const every = $('adsInterstitialEvery').value || '-';
        const el = $('previewAdsMasterState');
        el.textContent = mode === 'off' ? 'Reklamlar kapalı' : `${mode === 'live' ? 'Canlı' : 'Test'} • ${every} kazanmada bir geçiş reklamı`;
        el.style.color = mode === 'off' ? '#fda4af' : (mode === 'live' ? '#4ade80' : '#fde047');
    }

    function fillGoogleTestAdIds() {
        const t = window.PanelDefaults.GOOGLE_TEST_IDS;
        $('admobAppId').value = t.app;
        $('admobBannerId').value = t.banner;
        $('admobInterstitialId').value = t.interstitial;
        $('admobRewardedId').value = t.rewarded;
        state.dirty = true;
        updateAdModeUI();
        showToast('Google test kimlikleri yazıldı. Kaydetmeden yayınlanmaz.', 'info');
    }

    async function saveAdsSettings(e) {
        e.preventDefault();
        const app = getSelectedApp();
        if (!app) return;
        const adMode = getSelectedAdMode();
        const before = resolveAdMode(formBase('ad_settings', app.id));
        const bad = adMode === 'live' ? badAdFields() : [];
        if (bad.length && !window.confirm(`Canlı yayın seçili ama ${bad.join(' ve ')} gerçek bir kimlik değil. Bu haliyle o reklamlardan para kazanamazsınız. Yine de kaydedilsin mi?`)) return;
        if (state.mode === 'cloud' && before === 'live' && adMode !== 'live' && !window.confirm(`Gerçek reklamlar duracak ve mod "${adMode === 'off' ? 'Kapalı' : 'Test'}" olacak. Kaydedilsin mi?`)) return;

        const payload = {
            app_id: app.id,
            ad_mode: adMode,
            ads_enabled: adMode !== 'off',
            interstitial_every_n_levels: parseInt($('adsInterstitialEvery').value, 10),
            interstitial_start_level: parseInt($('adsInterstitialStart').value, 10),
            rewarded_enabled: $('adsRewardedToggle').checked,
            banner_enabled: $('adsBannerToggle').checked,
            ad_network: $('adsNetworkSelect').value || 'AdMob',
            admob_app_id: $('admobAppId').value.trim(),
            admob_banner_id: $('admobBannerId').value.trim(),
            admob_interstitial_id: $('admobInterstitialId').value.trim(),
            admob_rewarded_id: $('admobRewardedId').value.trim(),
            unity_game_id: $('unityGameId').value.trim(),
            unity_banner_id: $('unityBannerId').value.trim(),
            unity_interstitial_id: $('unityInterstitialId').value.trim(),
            unity_rewarded_id: $('unityRewardedId').value.trim(),
            vip_product_id: $('vipProductId').value.trim(),
            vip_price: $('vipPriceInput').value.trim(),
            vip_bonus_coins: parseInt($('vipBonusCoinsInput').value, 10),
            vip_campaign_tag: $('vipCampaignTagInput').value.trim()
        };
        await saveForm(e, 'ad_settings', app, payload, 'Reklam ve VIP ayarları');
    }

    /** Üç ayar formunun ortak kaydı. */
    async function saveForm(e, table, app, payload, what) {
        await withBusy(e.submitter || e.target.querySelector('button[type="submit"]'), 'Kaydediliyor...', () => holdPage(async () => {
            try {
                const changed = await saveSettingsRow(table, app.id, payload);
                state.dirty = false;
                if (state.selectedAppId === app.id) {
                    renderAppSelectorAndHeader();
                    renderActiveTabContent();
                }
                showToast(changed ? `"${app.name}": ${savedMessage(what)}` : 'Değişen bir şey yok, kaydetmeye gerek kalmadı.', changed ? 'success' : 'info');
            } catch (err) {
                showError(err, 'Kaydedilemedi.');
            }
        }));
    }

    // -------------------------------------------------------------------------
    // SEKME 3: OYUN AYARLARI
    // -------------------------------------------------------------------------
    const kvTypeOf = (v) => (typeof v === 'boolean' ? 'boolean' : (typeof v === 'number' ? 'number' : (typeof v === 'string' ? 'string' : 'json')));
    const toKvRows = (obj) => Object.keys(obj).map((k) => {
        const type = kvTypeOf(obj[k]);
        return { key: k, type, value: type === 'json' ? JSON.stringify(obj[k]) : String(obj[k]) };
    });

    function renderRemoteConfigTab() {
        const app = getSelectedApp();
        const cfg = openForm('remote_configs', app.id);
        setTitle('remoteAppTitle', app, 'Oyun Ayarları');
        $('rcStartingLives').value = cfg.starting_lives ?? 5;
        $('rcStartingCoins').value = cfg.starting_coins ?? 25;
        $('rcRewardMultiplier').value = cfg.level_reward_multiplier ?? 1;
        $('rcHintCost').value = cfg.hint_cost ?? 45;
        $('rcBonusPinCost').value = cfg.bonus_pin_cost ?? 60;
        $('rcHeartRegen').value = cfg.heart_regen_seconds ?? 120;
        const custom = cfg.custom_config && typeof cfg.custom_config === 'object' && !Array.isArray(cfg.custom_config) ? cfg.custom_config : {};
        state.kvRows = toKvRows(custom);
        const profile = window.GameProfiles.get(app);
        if (profile && profile.keepOrder) {
            const order = [...profile.known.keys()];
            const place = (row) => (order.includes(row.key) ? order.indexOf(row.key) : order.length);
            state.kvRows.sort((a, b) => place(a) - place(b));
        }
        renderKvRows();
        syncRawJsonFromKv();
    }

    function renderKvRows() {
        const list = $('kvRowsContainer');
        const app = getSelectedApp();
        const profile = window.GameProfiles.get(app);
        list.innerHTML = state.kvRows.map((row, idx) => {
            const known = profile ? profile.known.get(row.key) : null;
            const val = row.type === 'boolean'
                ? `<select class="form-control kv-val" aria-label="Değer"><option value="true" ${row.value === 'true' ? 'selected' : ''}>Açık</option><option value="false" ${row.value === 'true' ? '' : 'selected'}>Kapalı</option></select>`
                : `<input type="text" class="form-control kv-val" aria-label="Değer" placeholder="Değer" value="${escapeHtml(row.value)}">`;
            return `
                <div class="kv-row" data-idx="${idx}">
                    <input type="text" class="form-control kv-key" aria-label="Ayar adı" placeholder="ayar_adi" value="${escapeHtml(row.key)}" spellcheck="false">
                    <select class="form-control kv-type" aria-label="Tür">
                        ${[['string', 'Metin'], ['number', 'Sayı'], ['boolean', 'Açık/Kapalı'], ['json', 'JSON']].map(([v, t]) => `<option value="${v}" ${row.type === v ? 'selected' : ''}>${t}</option>`).join('')}
                    </select>
                    ${val}
                    <button type="button" class="btn btn-danger btn-sm kv-del-btn" title="Ayarı sil" aria-label="Ayarı sil">${ic('close')}</button>
                    ${known ? `<div class="form-hint kv-hint">${escapeHtml(known[1])} (oyundaki varsayılan: ${known[0] === true ? 'açık' : known[0]})</div>` : (profile && row.key.trim() ? `<div class="form-hint kv-hint">${escapeHtml(profile.unknownText)}</div>` : '')}
                </div>`;
        }).join('') || '<p class="empty-text">Özel ayar yok. Oyun kendi varsayılanlarını kullanır.</p>';

        list.querySelectorAll('.kv-row').forEach((rowEl) => {
            const row = state.kvRows[parseInt(rowEl.getAttribute('data-idx'), 10)];
            const touch = (fn) => (ev) => { fn(ev.target.value); state.dirty = true; syncRawJsonFromKv(); };
            rowEl.querySelector('.kv-key').addEventListener('input', touch((v) => { row.key = v; }));
            rowEl.querySelector('.kv-val').addEventListener('input', touch((v) => { row.value = v; }));
            rowEl.querySelector('.kv-type').addEventListener('change', touch((v) => {
                row.type = v;
                if (v === 'boolean') row.value = row.value === 'false' || row.value === '0' ? 'false' : 'true';
                renderKvRows();
            }));
            rowEl.querySelector('.kv-del-btn').addEventListener('click', () => {
                state.kvRows.splice(state.kvRows.indexOf(row), 1);
                state.dirty = true;
                renderKvRows();
                syncRawJsonFromKv();
            });
        });
        renderKnownSettings();
    }

    function renderKnownSettings() {
        const profile = window.GameProfiles.get(getSelectedApp());
        const used = new Set(state.kvRows.map((r) => r.key.trim()));
        const missing = profile ? [...profile.known.keys()].filter((k) => !used.has(k)) : [];
        const box = $('kvKnownBox');
        box.classList.toggle('hidden', missing.length === 0);
        box.innerHTML = missing.length ? `<div class="form-hint">Oyunun tanıdığı diğer ayarlar (eklemek için dokunun):</div>${missing.map((k) => `<button type="button" class="btn btn-secondary btn-sm" data-known="${k}" title="${escapeHtml(profile.known.get(k)[1])}">+ ${escapeHtml(profile.known.get(k)[1])}</button>`).join('')}` : '';
        box.querySelectorAll('[data-known]').forEach((btn) => btn.addEventListener('click', () => {
            const key = btn.getAttribute('data-known');
            addKvRow(key, profile.known.get(key)[0]);
        }));
    }

    function addKvRow(key, value) {
        state.kvRows.push({ key, type: kvTypeOf(value), value: String(value) });
        state.dirty = true;
        renderKvRows();
        syncRawJsonFromKv();
    }

    /** Listeyi JSON nesnesine çevirir. Hatalı satır varsa sessizce 0 yazmaz, hata metni döner. */
    function buildCustomObjectFromKv() {
        const obj = {};
        for (const row of state.kvRows) {
            const key = row.key.trim();
            const text = String(row.value).trim();
            if (!key) return { problem: text ? 'Adı yazılmamış bir ayar var.' : 'Boş bir ayar satırı var, silin ya da doldurun.' };
            if (Object.prototype.hasOwnProperty.call(obj, key)) return { problem: `"${key}" iki kez yazılmış, birini silin.` };
            if (row.type === 'number') {
                if (!/^-?\d+([.,]\d+)?$/.test(text)) return { problem: `"${key}" bir sayı olmalı. Örnek: 1,5 veya 250` };
                obj[key] = Number(text.replace(',', '.'));
            } else if (row.type === 'boolean') {
                obj[key] = row.value === 'true';
            } else if (row.type === 'json') {
                try { obj[key] = JSON.parse(text); } catch (_) { return { problem: `"${key}" geçerli bir JSON değeri değil.` }; }
            } else {
                obj[key] = String(row.value);
            }
        }
        return { obj, problem: '' };
    }

    function showJsonStatus(problem) {
        state.kvProblem = problem;
        $('jsonStatusHint').textContent = problem ? `⚠️ ${problem}` : '✓ Geçerli';
        $('jsonStatusHint').style.color = problem ? 'var(--rose)' : 'var(--emerald)';
    }

    function syncRawJsonFromKv() {
        const built = buildCustomObjectFromKv();
        if (!built.problem) $('rcCustomJson').value = JSON.stringify(built.obj, null, 2);
        showJsonStatus(built.problem);
    }

    function syncKvFromRawJson() {
        let parsed;
        try {
            parsed = JSON.parse($('rcCustomJson').value.trim() || '{}');
        } catch (_) {
            showJsonStatus('JSON yazımı hatalı: tırnak, virgül ya da süslü parantez eksik olabilir.');
            return;
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            showJsonStatus('JSON { ile başlayıp } ile bitmeli.');
            return;
        }
        state.kvRows = toKvRows(parsed);
        renderKvRows();
        showJsonStatus('');
    }

    async function saveRemoteConfig(e) {
        e.preventDefault();
        const app = getSelectedApp();
        if (!app) return;
        const built = buildCustomObjectFromKv();
        const problem = state.kvProblem || built.problem;
        if (problem) {
            showToast(`Kaydedilmedi. Özel ayarlar: ${problem}`, 'error');
            return;
        }
        const payload = {
            app_id: app.id,
            starting_lives: parseInt($('rcStartingLives').value, 10),
            starting_coins: parseInt($('rcStartingCoins').value, 10),
            level_reward_multiplier: parseFloat($('rcRewardMultiplier').value),
            hint_cost: parseInt($('rcHintCost').value, 10),
            bonus_pin_cost: parseInt($('rcBonusPinCost').value, 10),
            heart_regen_seconds: parseInt($('rcHeartRegen').value, 10),
            custom_config: built.obj
        };
        await saveForm(e, 'remote_configs', app, payload, 'Oyun ayarları');
    }

    // -------------------------------------------------------------------------
    // SEKME 4: DUYURU, BAKIM MODU & ZORUNLU GÜNCELLEME
    // -------------------------------------------------------------------------
    const isVersion = (v) => /^\d{1,4}(\.\d{1,4}){1,3}$/.test(v);

    function compareVersions(a, b) {
        const x = String(a).split('.').map((n) => parseInt(n, 10) || 0);
        const y = String(b).split('.').map((n) => parseInt(n, 10) || 0);
        for (let i = 0; i < Math.max(x.length, y.length); i++) {
            if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
        }
        return 0;
    }

    function renderAnnouncementsTab() {
        const app = getSelectedApp();
        const ann = openForm('announcements', app.id);
        setTitle('annAppTitle', app, 'Duyuru, Bakım ve Güncelleme');
        $('annEnabledToggle').checked = Boolean(ann.announcement_enabled);
        $('annIdInput').value = ann.announcement_id || '';
        $('annTitleInput').value = ann.title || '';
        $('annMessageInput').value = ann.message || '';
        $('annBtnTextInput').value = ann.button_text || '';
        $('annBtnUrlInput').value = ann.button_url || '';
        $('maintModeToggle').checked = Boolean(ann.maintenance_mode);
        $('maintMessageInput').value = ann.maintenance_message || '';
        $('forceUpdateToggle').checked = Boolean(ann.force_update_enabled);
        $('minVersionInput').value = ann.min_required_version || '1.0.0';
        $('forceUpdateMsgInput').value = ann.force_update_message || '';
        $('storeRedirectUrlInput').value = ann.store_redirect_url || app.store_url || '';
        updateAnnouncementPhonePreview();
    }

    function updateAnnouncementPhonePreview() {
        const app = getSelectedApp();
        const show = (badge, badgeBg, ...texts) => {
            const [title, message, button, buttonBg] = texts.map((t) => window.GameProfiles.previewText(app, t));
            $('previewPopupBadge').textContent = badge;
            $('previewPopupBadge').style.background = badgeBg;
            $('previewPopupTitle').textContent = title;
            $('previewPopupMsg').textContent = message;
            $('previewPopupBtn').textContent = button;
            $('previewPopupBtn').style.background = buttonBg;
        };
        if ($('maintModeToggle').checked) {
            show('🛠️ BAKIM MODU AÇIK', '#be123c', 'Küçük bir bakım molası', $('maintMessageInput').value || 'Kısa süreli bakım yapılıyor.', 'Tekrar Dene', '#be123c');
        } else if ($('forceUpdateToggle').checked) {
            show(`🚀 ZORUNLU GÜNCELLEME (${$('minVersionInput').value.trim() || '?'} altı)`, '#b45309', 'Yeni sürüm hazır!', $('forceUpdateMsgInput').value || 'Oyuna devam etmek için güncelleyin.', 'Güncelle', '#15803d');
        } else if ($('annEnabledToggle').checked) {
            show('📣 DUYURU', '#4f46e5', $('annTitleInput').value || 'Haberler', $('annMessageInput').value, $('annBtnTextInput').value || 'Tamam', '#4338ca');
        } else {
            show('✅ PENCERE YOK', '#047857', 'Oyuncular doğrudan oyuna girer', 'Şu anda bakım, zorunlu güncelleme veya duyuru açık değil.', 'Oyna', '#334155');
        }
    }

    /** Oyunun açabileceği bağlantılar: https:// veya market:// */
    const isSafeUrl = (u) => /^(https:\/\/[^\s]+\.[^\s]+|market:\/\/[^\s]+)$/i.test(u);

    /** duyuru_v1 -> duyuru_v2 */
    function nextAnnouncementId(id) {
        const m = /^(.*?)(\d{1,6})$/.exec(id);
        return m ? `${m[1]}${Number(m[2]) + 1}` : `${id}_v2`;
    }

    async function saveAnnouncementsSettings(e) {
        e.preventDefault();
        const app = getSelectedApp();
        if (!app) return;
        const before = formBase('announcements', app.id);
        const live = state.mode === 'cloud';
        const stop = (id, text) => {
            showToast(`Kaydedilmedi. ${text}`, 'error');
            $(id).focus();
        };

        const payload = {
            app_id: app.id,
            announcement_enabled: $('annEnabledToggle').checked,
            announcement_id: $('annIdInput').value.trim() || before.announcement_id || 'duyuru_v1',
            title: $('annTitleInput').value.trim(),
            message: $('annMessageInput').value.trim(),
            button_text: $('annBtnTextInput').value.trim() || 'Tamam',
            button_url: $('annBtnUrlInput').value.trim(),
            maintenance_mode: $('maintModeToggle').checked,
            maintenance_message: $('maintMessageInput').value.trim(),
            force_update_enabled: $('forceUpdateToggle').checked,
            min_required_version: $('minVersionInput').value.trim().replace(/^v/i, ''),
            force_update_message: $('forceUpdateMsgInput').value.trim(),
            store_redirect_url: $('storeRedirectUrlInput').value.trim()
        };

        if (payload.announcement_enabled && !payload.title && !payload.message) return stop('annTitleInput', 'Duyuru açık ama başlığı ve mesajı boş.');
        if (payload.button_url && payload.button_url !== before.button_url && !isSafeUrl(payload.button_url)) return stop('annBtnUrlInput', 'Buton linki https:// ile başlamalı.');
        if (payload.store_redirect_url && payload.store_redirect_url !== before.store_redirect_url && !isSafeUrl(payload.store_redirect_url)) return stop('storeRedirectUrlInput', 'Mağaza linki https:// ile başlamalı.');
        const versionMatters = payload.force_update_enabled || payload.min_required_version !== before.min_required_version;
        if (versionMatters && !isVersion(payload.min_required_version)) return stop('minVersionInput', 'Minimum sürümü 4.1.2 gibi yazın. Sürüm kodu (45 gibi) ya da virgül kabul edilmez.');

        const forceTouched = payload.force_update_enabled && (!before.force_update_enabled || before.min_required_version !== payload.min_required_version);
        if (forceTouched) {
            const latest = app.active_version || '';
            const tooHigh = isVersion(latest) && compareVersions(payload.min_required_version, latest) > 0;
            const text = tooHigh
                ? `DİKKAT: ${payload.min_required_version}, panelde kayıtlı mağaza sürümünden (${latest}) yüksek. Mağazada bu sürüm yoksa BÜTÜN oyuncular oyuna giremez.\n\nMağazadaki son sürüm gerçekten ${payload.min_required_version} veya üstü mü?`
                : `Sürümü ${payload.min_required_version} değerinden düşük olan oyuncular güncellemeden oyuna giremeyecek. Kaydedilsin mi?`;
            if (!window.confirm(text)) return;
        }
        if (live && payload.maintenance_mode && !before.maintenance_mode && !window.confirm('Bakım modu açılınca siz kapatana kadar hiçbir oyuncu oyuna giremez. Açılsın mı?')) return;

        const textChanged = payload.title !== before.title || payload.message !== before.message;
        if (payload.announcement_enabled && textChanged && payload.announcement_id === before.announcement_id) {
            const nextId = nextAnnouncementId(payload.announcement_id);
            if (window.confirm(`Duyurunun metni değişti. Eski duyuruyu görmüş oyuncular da yenisini görsün mü?\n\nTamam: herkese gösterilir (kimlik "${nextId}" olur)\nİptal: yalnızca henüz görmeyenlere gösterilir`)) {
                payload.announcement_id = nextId;
            }
        }
        await saveForm(e, 'announcements', app, payload, 'Duyuru ve sürüm ayarları');
    }

    // -------------------------------------------------------------------------
    // SEKME 5: UYGULAMALAR
    // -------------------------------------------------------------------------
    function renderAppsManagementTab() {
        const tbody = $('appsListTbody');
        tbody.innerHTML = state.db.apps.map((a) => `
            <tr>
                <td>
                    <div style="display:flex; align-items:center; gap:10px;">
                        ${renderAppIconHtml(a, 'app-table-icon')}
                        <div class="app-name-cell">
                            <strong>${escapeHtml(a.name)}</strong>
                            ${a.id === state.selectedAppId ? '<span class="badge badge-emerald">Seçili</span>' : ''}
                            <div class="form-hint" style="margin-top:0;">${escapeHtml(a.package_name)}</div>
                        </div>
                    </div>
                </td>
                <td><span class="badge badge-accent">${escapeHtml(a.platform)}</span></td>
                <td><code>v${escapeHtml(a.active_version)}</code></td>
                <td>
                    <div style="display:flex; align-items:center; gap:6px;">
                        <code class="key-code">${escapeHtml(a.app_key)}</code>
                        <button type="button" class="btn btn-secondary btn-sm" data-act="copy" data-id="${escapeHtml(a.id)}">Kopyala</button>
                    </div>
                </td>
                <td>
                    <div style="display:flex; gap:6px; flex-wrap:wrap;">
                        <button type="button" class="btn btn-primary btn-sm" data-act="select" data-id="${escapeHtml(a.id)}">Yönet</button>
                        <button type="button" class="btn btn-secondary btn-sm" data-act="edit" data-id="${escapeHtml(a.id)}">Düzenle</button>
                        <button type="button" class="btn btn-secondary btn-sm" data-act="key" data-id="${escapeHtml(a.id)}">Anahtar Yenile</button>
                        ${state.db.apps.length > 1 ? `<button type="button" class="btn btn-danger btn-sm" data-act="delete" data-id="${escapeHtml(a.id)}">Sil</button>` : ''}
                    </div>
                </td>
            </tr>`).join('') || '<tr><td colspan="5" class="empty-text" style="text-align:center;">Kayıtlı uygulama yok.</td></tr>';

        const actions = {
            copy: (id) => copyText(getSelectedApp(id).app_key, 'App Key panoya kopyalandı!'),
            select: (id) => { onAppSelectionChange(id); showTab('analytics'); },
            edit: (id) => openAppModal(id),
            key: (id) => regenerateAppKey(id),
            delete: (id) => deleteAppById(id)
        };
        tbody.querySelectorAll('[data-act]').forEach((btn) => btn.addEventListener('click', () => actions[btn.getAttribute('data-act')](btn.getAttribute('data-id'))));

        const app = getSelectedApp();
        const cfg = getCloudConfig();
        const cloud = state.mode === 'cloud';
        $('sdkInspectorUrl').value = cloud ? cfg.projectUrl : (window.location.protocol === 'file:' ? 'Önce Paneli_Baslat.bat ile açın' : window.location.origin);
        $('sdkInspectorAppKey').value = app ? app.app_key : '';
        $('sdkInspectorAnonKey').value = cloud ? cfg.apiKey : '(yerel denemede boş kalır)';
    }

    /** appId verilirse düzenleme, verilmezse yeni uygulama penceresi. */
    function openAppModal(appId) {
        const app = appId ? getSelectedApp(appId) : null;
        state.editingAppId = app ? app.id : null;
        $('newAppModalTitle').innerHTML = app ? `${ic('edit')} ${escapeHtml(app.name)} Bilgilerini Düzenle` : `${ic('phone')} Yeni Uygulama / Oyun Ekle`;
        $('btnSubmitNewApp').textContent = app ? 'Kaydet' : '+ Uygulamayı Oluştur';
        $('newAppKeyGroup').classList.toggle('hidden', Boolean(app));
        $('newAppName').value = app ? app.name : '';
        $('newAppPackage').value = app ? app.package_name : '';
        $('newAppPlatform').value = app ? app.platform : 'Android';
        $('newAppVersion').value = app ? app.active_version : '1.0.0';
        const emoji = app ? app.icon_emoji : '🎮';
        const select = $('newAppEmoji');
        if (emoji && ![...select.options].some((o) => o.value === emoji)) select.add(new Option(`${emoji} Şimdiki ikon`, emoji));
        select.value = emoji || '🎮';
        // Gerçek simgesi olan oyunda (game-profiles.js) emoji seçimi bir şeyi değiştirmez.
        const profile = app && window.GameProfiles.get(app);
        select.closest('.form-group').classList.toggle('hidden', Boolean(profile && profile.icon));
        $('newAppStoreUrl').value = app ? app.store_url || '' : '';
        $('newAppKeyPreview').value = window.PanelDefaults.generateAppKey('game');
        $('newAppModal').classList.remove('hidden');
        $('newAppName').focus();
    }

    function closeAppModal() {
        $('newAppModal').classList.add('hidden');
    }

    /** Kullanıcı kapatınca: kayıt sürüyorsa pencere açık kalır. */
    function dismissAppModal() {
        if (!$('btnSubmitNewApp').disabled) closeAppModal();
    }

    async function handleAppFormSubmit(e) {
        e.preventDefault();
        const editing = state.editingAppId ? getSelectedApp(state.editingAppId) : null;
        const form = {
            name: $('newAppName').value.trim(),
            package_name: $('newAppPackage').value.trim(),
            platform: $('newAppPlatform').value,
            active_version: $('newAppVersion').value.trim().replace(/^v/i, ''),
            icon_emoji: $('newAppEmoji').value || '🎮',
            store_url: $('newAppStoreUrl').value.trim()
        };
        if (!form.name || !form.package_name) return showToast('Uygulama adını ve paket adını doldurun.', 'error');
        if (!/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_-]*)+$/.test(form.package_name)) return showToast('Paket adı com.studyo.oyun gibi olmalı (Türkçe harf ve boşluk olmaz).', 'error');
        if (!isVersion(form.active_version)) return showToast('Sürümü 4.1.2 gibi yazın.', 'error');
        if (form.store_url && !isSafeUrl(form.store_url)) return showToast('Mağaza linki https:// ile başlamalı.', 'error');
        if (!form.store_url && form.platform !== 'iOS') form.store_url = `https://play.google.com/store/apps/details?id=${form.package_name}`;
        const twin = state.db.apps.find((a) => a.package_name === form.package_name && (!editing || a.id !== editing.id));
        if (twin && !window.confirm(`Bu paket adı "${twin.name}" için zaten kayıtlı. Yine de kaydedilsin mi?`)) return;

        await withBusy($('btnSubmitNewApp'), 'Kaydediliyor...', async () => {
            try {
                if (editing) await saveEditedApp(editing, form);
                else await createApp(form);
            } catch (err) {
                if (err && err.code === 'SESSION') closeAppModal();
                showError(err, 'Uygulama kaydedilemedi.');
            }
        });
    }

    async function saveEditedApp(app, form) {
        const patch = {};
        Object.keys(form).forEach((k) => { if (!sameValue(app[k], form[k])) patch[k] = form[k]; });
        if (Object.keys(patch).length > 0) {
            if (state.mode === 'cloud') {
                Object.assign(app, await window.SupabaseCloud.updateApp(app.id, patch));
            } else {
                await changeLocalDb((db) => {
                    Object.assign(db.apps.find((a) => a.id === app.id) || {}, patch, { updated_at: new Date().toISOString() });
                });
            }
        }
        closeAppModal();
        renderAppSelectorAndHeader();
        if (state.activeTab === 'apps') renderAppsManagementTab();
        showToast(`"${form.name}" bilgileri kaydedildi.`);
    }

    async function createApp(form) {
        const app_key = $('newAppKeyPreview').value.trim();
        let newId;
        if (state.mode === 'cloud') {
            const created = await window.SupabaseCloud.createApp(Object.assign({ app_key }, form));
            newId = created.id;
            state.db.apps.push(created); // yeniden okuma başarısız olsa bile uygulama listede görünür
            const [ads, cfg, ann] = await Promise.all(['ad_settings', 'remote_configs', 'announcements'].map((t) => window.SupabaseCloud.readRow(t, newId).catch(() => null)));
            if (ads && cfg && ann) {
                state.db.ad_settings[newId] = ads;
                state.db.remote_configs[newId] = cfg;
                state.db.announcements[newId] = ann;
            } else {
                state.selectedAppId = newId;
                writeStore(STORAGE_KEYS.SELECTED_APP, newId);
                closeAppModal();
                showToast(`"${form.name}" eklendi ama ayarları okunamadı. Sayfa yenileniyor.`, 'info');
                state.dirty = false;
                setTimeout(() => window.location.reload(), 1800);
                return;
            }
        } else {
            const bundle = window.PanelDefaults.createDefaultAppBundle(Object.assign({ app_key }, form));
            newId = bundle.app.id;
            await changeLocalDb((db) => {
                db.apps.push(bundle.app);
                db.ad_settings[newId] = bundle.ad_settings;
                db.remote_configs[newId] = bundle.remote_config;
                db.announcements[newId] = bundle.announcement;
            });
        }
        state.selectedAppId = newId;
        writeStore(STORAGE_KEYS.SELECTED_APP, newId);
        closeAppModal();
        renderAppSelectorAndHeader();
        renderActiveTabContent();
        showToast(`"${form.name}" eklendi, App Key üretildi.`);
    }

    async function regenerateAppKey(appId) {
        const app = getSelectedApp(appId);
        if (!app) return;
        const typed = window.prompt(`"${app.name}" için yeni App Key üretilirse, telefonlarda yüklü BÜTÜN sürümlerin panelle bağı kopar: ayar, duyuru ve zorunlu güncelleme artık onlara ulaşmaz. Eski anahtar geri getirilemez.\n\nYine de istiyorsanız YENİLE yazın:`, '');
        if (typed === null) return;
        if (typed.trim().toLocaleUpperCase('tr-TR') !== 'YENİLE') return showToast('Anahtar değiştirilmedi.', 'info');
        const nextKey = window.PanelDefaults.generateAppKey(app.name);
        try {
            if (state.mode === 'cloud') Object.assign(app, await holdPage(() => window.SupabaseCloud.updateApp(appId, { app_key: nextKey })));
            else await changeLocalDb((db) => { db.apps.find((a) => a.id === appId).app_key = nextKey; });
            renderAppSelectorAndHeader();
            renderAppsManagementTab();
            showToast(`"${app.name}" için yeni App Key üretildi.`);
        } catch (err) {
            showError(err, 'App Key yenilenemedi.');
        }
    }

    async function deleteAppById(appId) {
        const app = getSelectedApp(appId);
        if (!app || state.db.apps.length <= 1) return;
        const typed = window.prompt(`"${app.name}", bütün ayarları ve bütün istatistikleriyle birlikte kalıcı olarak silinecek. Geri alınamaz.\n\nSilmek için uygulamanın adını aynen yazın:`, '');
        if (typed === null) return;
        if (typed.trim() !== app.name.trim()) return showToast('Ad uyuşmadı, uygulama silinmedi.', 'info');
        try {
            const remove = (db) => {
                db.apps = db.apps.filter((a) => a.id !== appId);
                delete db.ad_settings[appId];
                delete db.remote_configs[appId];
                delete db.announcements[appId];
                db.analytics_events = db.analytics_events.filter((ev) => ev.app_id !== appId);
            };
            if (state.mode === 'cloud') {
                await holdPage(() => window.SupabaseCloud.deleteApp(appId));
                remove(state.db);
            } else {
                await changeLocalDb(remove);
            }
            ensureSelectedApp();
            renderAppSelectorAndHeader();
            renderAppsManagementTab();
            showToast(`"${app.name}" silindi.`, 'info');
        } catch (err) {
            showError(err, 'Uygulama silinemedi.');
        }
    }

    // -------------------------------------------------------------------------
    // SEKME 6: BAĞLANTI & AYARLAR
    // -------------------------------------------------------------------------
    function populateSettingsTabInputs() {
        const cfg = getCloudConfig();
        $('supabaseUrlInput').value = cfg.projectUrl || '';
        $('supabaseKeyInput').value = cfg.apiKey || '';
        $('supabaseAdminEmail').value = state.session && state.session.mode === 'cloud' ? state.session.email : '';
        $('supabaseAdminPass').value = '';
        $('localAdminEmailInput').value = getLocalAdminCreds().email;
        $('localAdminPassInput').value = '';
    }

    /** service_role anahtarı tarayıcıya konmaz: JWT içindeki rol veya sb_secret_ ön eki kontrol edilir. */
    function isSecretKey(key) {
        if (/^sb_secret_/i.test(key)) return true;
        try {
            return JSON.parse(atob(key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).role === 'service_role';
        } catch (_) {
            return false;
        }
    }

    async function connectSupabaseFromSettings(e) {
        e.preventDefault();
        const projectUrl = $('supabaseUrlInput').value.trim().replace(/\/+$/, '');
        const apiKey = $('supabaseKeyInput').value.trim();
        const email = $('supabaseAdminEmail').value.trim();
        const password = $('supabaseAdminPass').value;
        if (!projectUrl || !apiKey || !email || !password) return showToast('Adres, anahtar, e-posta ve şifrenin hepsini doldurun.', 'error');
        if (isSecretKey(apiKey)) return showToast('Bu gizli (secret / service_role) anahtar. Buraya Publishable veya anon anahtarı yazın.', 'error');

        await withBusy($('btnConnectSupabase'), 'Bağlanılıyor...', () => holdPage(async () => {
            try {
                // Önce ayrı bir bağlantıyla denenir; olmazsa şimdiki oturum bozulmaz.
                const trial = window.createSupabaseAdapter();
                trial.configure(projectUrl, apiKey, null);
                const tokens = await trial.signInWithPassword(email, password);
                const db = await trial.fetchAllDashboardData();

                writeStore(STORAGE_KEYS.CLOUD_CFG, JSON.stringify({ enabled: true, projectUrl, apiKey }));
                state.mode = 'cloud';
                state.session = Object.assign({ email, mode: 'cloud', loginAt: new Date().toISOString() }, tokens);
                window.SupabaseCloud.configure(projectUrl, apiKey, tokens);
                storeSession();
                state.db = db;
                state.selectedAppId = null;
                state.stats.appId = null;
                ensureSelectedApp();
                enterDashboardUI(false);
                showToast(db.apps.length ? 'Projeye bağlanıldı.' : 'Projeye bağlanıldı ama kayıtlı uygulama yok.', db.apps.length ? 'success' : 'info');
            } catch (err) {
                if (err && err.code === 'SESSION') err.code = '';
                showError(err, 'Bağlantı kurulamadı.');
            }
        }));
    }

    async function switchToLocalMode() {
        if (!isLocalPlace() || !mayLeaveForm()) return;
        try {
            await loadLocalDatabase();
            await window.SupabaseCloud.signOut();
            setCloudEnabled(false);
            state.mode = 'local';
            state.session = { email: getLocalAdminCreds().email, mode: 'local', loginAt: new Date().toISOString() };
            storeSession();
            state.selectedAppId = null;
            state.stats.appId = null;
            ensureSelectedApp();
            enterDashboardUI(false);
            showToast('Yerel moda geçildi. Buradaki değişiklikler canlı oyunu etkilemez.', 'info');
        } catch (err) {
            showError(err);
        }
    }

    function saveLocalAdminCredentials(e) {
        e.preventDefault();
        const email = $('localAdminEmailInput').value.trim();
        const password = $('localAdminPassInput').value;
        if (!email || password.length < 6) return showToast('Geçerli bir e-posta ve en az 6 karakterli şifre girin.', 'error');
        if (!writeStore(STORAGE_KEYS.LOCAL_ADMIN, JSON.stringify({ email, password }))) return showToast('Tarayıcı kaydetmeye izin vermedi.', 'error');
        $('localAdminPassInput').value = '';
        if (state.mode === 'local' && state.session) {
            state.session.email = email;
            storeSession();
            updateSessionChip();
        }
        state.dirty = false;
        showToast('Yerel mod giriş bilgileri değişti. Canlı panel şifreniz aynı.');
    }

    function exportBackupJson() {
        const blob = new Blob([JSON.stringify(state.db, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `UygulamaYonetimPaneli_Yedek_${window.PanelStats.dayKey(new Date())}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        showToast('Yedek dosyası indirildi.');
    }

    // -------------------------------------------------------------------------
    // Olay Dinleyicileri & Başlatma
    // -------------------------------------------------------------------------
    function bindEvents() {
        const on = (id, type, fn) => $(id).addEventListener(type, fn);
        on('themeToggleLogin', 'click', toggleTheme);
        on('themeToggleTop', 'click', toggleTheme);

        // Giriş ekranı
        on('loginForm', 'submit', handleLoginSubmit);
        on('btnTogglePass', 'click', () => {
            const show = $('loginPassword').type === 'password';
            $('loginPassword').type = show ? 'text' : 'password';
            $('btnTogglePass').textContent = show ? 'Gizle' : 'Göster';
        });
        on('btnFillDemoCreds', 'click', () => {
            const creds = getLocalAdminCreds();
            $('loginEmail').value = creds.email;
            $('loginPassword').value = creds.password;
        });
        on('btnQuickLocalFallback', 'click', () => {
            setCloudEnabled(false);
            state.mode = 'local';
            $('loginError').classList.add('hidden');
            updateModeBadges();
            $('loginEmail').value = getLocalAdminCreds().email;
            $('loginPassword').value = '';
        });
        on('btnLogoutTop', 'click', handleLogout);

        // Menü
        on('mobileMenuBtn', 'click', () => {
            $('sidebar').classList.toggle('open');
            $('sidebarOverlay').classList.toggle('open');
        });
        on('sidebarOverlay', 'click', closeMobileMenu);
        document.querySelectorAll('.nav-btn[data-tab]').forEach((btn) => btn.addEventListener('click', () => switchTab(btn.getAttribute('data-tab'))));
        on('topAppSelect', 'change', (e) => onAppSelectionChange(e.target.value));
        on('btnCopyCtxKey', 'click', () => { if (getSelectedApp()) copyText(getSelectedApp().app_key, 'App Key panoya kopyalandı!'); });

        // Uygulama penceresi
        const openNew = () => {
            if (state.dirty) {
                if (!mayLeaveForm()) return;
                renderActiveTabContent();
            }
            openAppModal(null);
        };
        on('btnOpenNewAppTop', 'click', openNew);
        on('btnOpenNewAppTab', 'click', openNew);
        on('btnCloseNewAppModal', 'click', dismissAppModal);
        on('btnCancelNewApp', 'click', dismissAppModal);
        on('newAppForm', 'submit', handleAppFormSubmit);
        on('newAppName', 'change', (e) => { $('newAppKeyPreview').value = window.PanelDefaults.generateAppKey(e.target.value || 'game'); });
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { dismissAppModal(); closeMobileMenu(); } });

        // İstatistik
        on('btnRefreshStats', 'click', refreshStats);
        on('btnSimulateEvent', 'click', simulateLocalEvent);
        setInterval(autoRefreshStats, 5000);
        document.addEventListener('visibilitychange', autoRefreshStats);
        let resizeTimer = 0;
        window.addEventListener('resize', () => {
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout(() => { if (state.session && state.activeTab === 'analytics' && state.stats.data && getSelectedApp()) renderStats(); }, 200);
        });

        // Formlar
        ['adsForm', 'remoteConfigForm', 'announcementsForm'].forEach((id) => ['input', 'change'].forEach((type) => on(id, type, () => { state.dirty = true; })));
        on('adsForm', 'submit', saveAdsSettings);
        on('adsForm', 'input', () => { updateAdModeUI(); updateVipLivePreview(); });
        on('btnFillTestAdmob', 'click', fillGoogleTestAdIds);
        on('remoteConfigForm', 'submit', saveRemoteConfig);
        on('btnAddKvRow', 'click', () => {
            let n = 1;
            while (state.kvRows.some((r) => r.key === `yeni_ayar_${n}`)) n++;
            addKvRow(`yeni_ayar_${n}`, '');
        });
        on('rcCustomJson', 'input', syncKvFromRawJson);
        on('announcementsForm', 'submit', saveAnnouncementsSettings);
        on('announcementsForm', 'input', updateAnnouncementPhonePreview);

        // Bağlantı & ayarlar
        on('btnCopySdkUrl', 'click', () => copyText($('sdkInspectorUrl').value, 'Adres kopyalandı!'));
        on('btnCopySdkAppKey', 'click', () => copyText($('sdkInspectorAppKey').value, 'App Key kopyalandı!'));
        on('supabaseSettingsForm', 'submit', connectSupabaseFromSettings);
        on('btnSwitchLocalMode', 'click', switchToLocalMode);
        on('localAdminForm', 'submit', saveLocalAdminCredentials);
        on('btnExportBackup', 'click', exportBackupJson);

        window.addEventListener('beforeunload', (e) => {
            if (!state.dirty) return;
            e.preventDefault();
            e.returnValue = '';
        });
    }

    document.addEventListener('DOMContentLoaded', async () => {
        applyTheme(state.theme);
        bindEvents();
        connectAdapterToSession();
        let flash = null;
        try {
            flash = sessionStorage.getItem(STORAGE_KEYS.FLASH);
            sessionStorage.removeItem(STORAGE_KEYS.FLASH);
        } catch (_) {}
        if (flash) showToast(flash, 'info');
        await restoreSessionOnBoot();
    });
})(window, document);
