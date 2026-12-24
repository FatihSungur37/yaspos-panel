/**
 * Uygulama Yönetim Paneli — Ana Kontrolcü (Multi-App Admin & LiveOps Dashboard)
 * Yerel Önizleme Modu + Yerel Node Köprüsü + Canlı Supabase Bulut Modu
 */
(function (window, document) {
    const STORAGE_KEYS = {
        THEME: 'uyp_theme_v1',
        SESSION: 'uyp_session_v1',
        LOCAL_ADMIN: 'uyp_local_admin_v1',
        CLOUD_CFG: 'uyp_cloud_cfg_v1',
        LOCAL_DB: 'uyp_local_db_v1',
        SELECTED_APP: 'uyp_selected_app_v1'
    };

    const state = {
        theme: localStorage.getItem(STORAGE_KEYS.THEME) || 'dark',
        mode: 'local', // 'local' | 'cloud'
        session: null,
        activeTab: 'analytics',
        selectedAppId: null,
        db: {
            apps: [],
            ad_settings: {},
            remote_configs: {},
            announcements: {},
            analytics_events: []
        },
        kvRows: [],
        localBridgeAvailable: false
    };

    // -------------------------------------------------------------------------
    // Yardımcı Fonksiyonlar
    // -------------------------------------------------------------------------
    const $ = (id) => document.getElementById(id);

    function escapeHtml(str) {
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function showToast(message, type = 'success') {
        const container = $('toastContainer');
        if (!container) return;
        const el = document.createElement('div');
        el.className = `toast ${type}`;
        const icon = type === 'error' ? '⚠️' : (type === 'info' ? 'ℹ️' : '✅');
        el.innerHTML = `<span>${icon}</span><span>${escapeHtml(message)}</span>`;
        container.appendChild(el);
        setTimeout(() => {
            el.style.opacity = '0';
            el.style.transition = 'opacity 0.25s ease';
            setTimeout(() => el.remove(), 260);
        }, 3400);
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
                document.execCommand('copy');
                ta.remove();
            }
            showToast(`${label}`, 'info');
        } catch (_) {
            showToast('Kopyalama başarısız oldu.', 'error');
        }
    }

    function getLocalAdminCreds() {
        try {
            const raw = localStorage.getItem(STORAGE_KEYS.LOCAL_ADMIN);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && parsed.email && parsed.password) return parsed;
            }
        } catch (_) {}
        return { email: 'admin@uygulamapaneli.com', password: 'Admin2026!' };
    }

    function getCloudConfig() {
        const defaults = (window.PanelDefaults && window.PanelDefaults.DEFAULT_CLOUD_CONFIG)
            ? window.PanelDefaults.DEFAULT_CLOUD_CONFIG
            : { enabled: false, projectUrl: '', apiKey: '', useServiceKey: false };
        try {
            const raw = localStorage.getItem(STORAGE_KEYS.CLOUD_CFG);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && parsed.projectUrl && parsed.apiKey) {
                    return parsed;
                }
            }
        } catch (_) {}
        return Object.assign({}, defaults);
    }

    function saveCloudConfig(cfg) {
        localStorage.setItem(STORAGE_KEYS.CLOUD_CFG, JSON.stringify(cfg));
    }

    const GOOGLE_TEST_PREFIX = 'ca-app-pub-3940256099942544';

    function resolveAdMode(ads) {
        if (!ads || typeof ads !== 'object') return 'test';
        if (ads.ad_mode === 'off' || ads.ad_mode === 'test' || ads.ad_mode === 'live') {
            return ads.ad_mode;
        }
        return ads.ads_enabled === false ? 'off' : 'test';
    }

    function normalizeLocalDbAdModes(db) {
        if (!db || !db.ad_settings || typeof db.ad_settings !== 'object') return false;
        let changed = false;
        Object.keys(db.ad_settings).forEach((appId) => {
            const ad = db.ad_settings[appId];
            if (!ad || typeof ad !== 'object') return;
            const resolved = resolveAdMode(ad);
            if (ad.ad_mode !== resolved) {
                ad.ad_mode = resolved;
                changed = true;
            }
            const shouldEnable = resolved !== 'off';
            if (ad.ads_enabled !== shouldEnable) {
                ad.ads_enabled = shouldEnable;
                changed = true;
            }
        });
        return changed;
    }

    function isLocalNodeHost() {
        const h = window.location.hostname || '';
        return window.location.protocol.startsWith('http') &&
            (h === 'localhost' || h === '127.0.0.1' || h === '::1');
    }

    // -------------------------------------------------------------------------
    // Yerel Veritabanı & Yerel Node Sunucu Senkronizasyonu
    // -------------------------------------------------------------------------
    async function loadLocalDatabase() {
        // Yalnızca bilgisayarınızda http://localhost:3080 üzerinden çalışıyorsa yerel Node sunucusuyla senkronize ol
        // Cloudflare Pages gibi statik ortamlarda /api/* çağrısı yapılmaz (sıfır 404).
        if (isLocalNodeHost()) {
            try {
                const res = await fetch('/api/local-state', { cache: 'no-store' });
                if (res.ok) {
                    const serverDb = await res.json();
                    if (serverDb && Array.isArray(serverDb.apps) && serverDb.apps.length > 0) {
                        state.localBridgeAvailable = true;
                        state.db = serverDb;
                        normalizeLocalDbAdModes(state.db);
                        localStorage.setItem(STORAGE_KEYS.LOCAL_DB, JSON.stringify(state.db));
                        return;
                    }
                }
            } catch (_) {
                state.localBridgeAvailable = false;
            }
        }

        try {
            const saved = localStorage.getItem(STORAGE_KEYS.LOCAL_DB);
            if (saved) {
                const parsed = JSON.parse(saved);
                if (parsed && Array.isArray(parsed.apps) && parsed.apps.length > 0) {
                    state.db = parsed;
                    normalizeLocalDbAdModes(state.db);
                    localStorage.setItem(STORAGE_KEYS.LOCAL_DB, JSON.stringify(state.db));
                    await pushToLocalBridge();
                    return;
                }
            }
        } catch (_) {}

        state.db = window.PanelDefaults.createInitialDatabase();
        normalizeLocalDbAdModes(state.db);
        localStorage.setItem(STORAGE_KEYS.LOCAL_DB, JSON.stringify(state.db));
        await pushToLocalBridge();
    }

    async function pushToLocalBridge() {
        if (!isLocalNodeHost()) return;
        try {
            const res = await fetch('/api/local-sync', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(state.db)
            });
            if (res.ok) state.localBridgeAvailable = true;
        } catch (_) {}
    }

    async function persistLocalDb() {
        localStorage.setItem(STORAGE_KEYS.LOCAL_DB, JSON.stringify(state.db));
        await pushToLocalBridge();
    }

    function ensureSelectedApp() {
        const savedId = localStorage.getItem(STORAGE_KEYS.SELECTED_APP);
        if (savedId && state.db.apps.some((a) => a.id === savedId)) {
            state.selectedAppId = savedId;
        } else if (state.db.apps.length > 0) {
            state.selectedAppId = state.db.apps[0].id;
        } else {
            state.selectedAppId = null;
        }

        if (state.selectedAppId) {
            localStorage.setItem(STORAGE_KEYS.SELECTED_APP, state.selectedAppId);
            ensureChildRecordsForApp(state.selectedAppId);
        }
    }

    function ensureChildRecordsForApp(appId) {
        const app = getSelectedApp(appId);
        if (!app) return;
        const bundle = window.PanelDefaults.createDefaultAppBundle(app);
        if (!state.db.ad_settings[appId]) state.db.ad_settings[appId] = bundle.ad_settings;
        if (!state.db.remote_configs[appId]) state.db.remote_configs[appId] = bundle.remote_config;
        if (!state.db.announcements[appId]) state.db.announcements[appId] = bundle.announcement;
    }

    function getSelectedApp(customId) {
        const id = customId || state.selectedAppId;
        return state.db.apps.find((a) => a.id === id) || null;
    }

    // -------------------------------------------------------------------------
    // Tema (Koyu / Açık Mod)
    // -------------------------------------------------------------------------
    function applyTheme(theme) {
        state.theme = theme === 'light' ? 'light' : 'dark';
        document.documentElement.setAttribute('data-theme', state.theme);
        localStorage.setItem(STORAGE_KEYS.THEME, state.theme);
        const icon = state.theme === 'dark' ? '☀️' : '🌙';
        const title = state.theme === 'dark' ? 'Açık Temaya Geç' : 'Koyu Temaya Geç';
        ['themeToggleLogin', 'themeToggleTop'].forEach((id) => {
            const btn = $(id);
            if (btn) {
                btn.textContent = icon;
                btn.title = title;
            }
        });
    }

    function toggleTheme() {
        applyTheme(state.theme === 'dark' ? 'light' : 'dark');
    }

    // -------------------------------------------------------------------------
    // Güvenli Oturum (Giriş Yap / Çıkış Yap)
    // -------------------------------------------------------------------------
    function updateModeBadges() {
        const cloudCfg = getCloudConfig();
        const isCloud = state.mode === 'cloud' && cloudCfg.enabled && cloudCfg.projectUrl;
        const text = isCloud ? 'Canlı Supabase Bulut' : 'Yerel Önizleme Modu';
        const cls = isCloud ? 'mode-pill cloud' : 'mode-pill local';

        ['loginModeBadge', 'topModeBadge'].forEach((id) => {
            const el = $(id);
            if (el) {
                el.className = cls;
                el.innerHTML = `<span class="status-dot"></span><span>${text}</span>`;
            }
        });

        const demoBox = $('loginDemoBox');
        if (demoBox) {
            demoBox.classList.toggle('hidden', isCloud);
        }

        const cloudHintBox = $('loginCloudHintBox');
        if (cloudHintBox) {
            cloudHintBox.classList.toggle('hidden', !isCloud);
        }
    }

    async function handleLoginSubmit(e) {
        e.preventDefault();
        const email = ($('loginEmail').value || '').trim();
        const password = $('loginPassword').value || '';
        const errBox = $('loginError');
        const submitBtn = $('loginSubmitBtn');
        errBox.classList.add('hidden');

        if (!email || !password) {
            errBox.textContent = 'Lütfen yönetici e-posta ve şifrenizi girin.';
            errBox.classList.remove('hidden');
            return;
        }

        const cloudCfg = getCloudConfig();
        submitBtn.disabled = true;
        submitBtn.textContent = 'Doğrulanıyor...';

        try {
            if (cloudCfg.enabled && cloudCfg.projectUrl && cloudCfg.apiKey) {
                window.SupabaseCloud.configure(cloudCfg.projectUrl, cloudCfg.apiKey, '');
                let token = '';
                if (!cloudCfg.useServiceKey) {
                    const authData = await window.SupabaseCloud.signInWithPassword(email, password);
                    token = authData.access_token || '';
                } else {
                    const localAdmin = getLocalAdminCreds();
                    if (email.toLowerCase() !== localAdmin.email.toLowerCase() || password !== localAdmin.password) {
                        throw new Error('Yönetici e-posta veya şifresi hatalı.');
                    }
                    await window.SupabaseCloud.testConnection();
                }

                state.mode = 'cloud';
                state.session = {
                    email,
                    mode: 'cloud',
                    accessToken: token,
                    loginAt: new Date().toISOString()
                };
                localStorage.setItem(STORAGE_KEYS.SESSION, JSON.stringify(state.session));
                state.db = await window.SupabaseCloud.fetchAllDashboardData();
            } else {
                const localAdmin = getLocalAdminCreds();
                if (email.toLowerCase() !== localAdmin.email.toLowerCase() || password !== localAdmin.password) {
                    throw new Error('Hatalı e-posta veya şifre! Yerel önizleme bilgilerini kontrol edin.');
                }
                state.mode = 'local';
                state.session = {
                    email,
                    mode: 'local',
                    loginAt: new Date().toISOString()
                };
                localStorage.setItem(STORAGE_KEYS.SESSION, JSON.stringify(state.session));
                await loadLocalDatabase();
            }

            ensureSelectedApp();
            enterDashboardUI();
            showToast('Hoş geldiniz! Yönetim oturumu güvenli şekilde açıldı.');
        } catch (err) {
            errBox.textContent = err.message || 'Giriş yapılamadı.';
            errBox.classList.remove('hidden');
        } finally {
            submitBtn.disabled = false;
            submitBtn.textContent = 'Güvenli Giriş Yap →';
        }
    }

    async function handleLogout() {
        if (state.mode === 'cloud') {
            await window.SupabaseCloud.signOut();
        }
        state.session = null;
        localStorage.removeItem(STORAGE_KEYS.SESSION);

        $('dashboardScreen').classList.add('hidden');
        $('loginScreen').classList.remove('hidden');
        $('loginPassword').value = '';
        $('loginError').classList.add('hidden');
        updateModeBadges();
        showToast('Oturum güvenli şekilde kapatıldı.', 'info');
    }

    async function restoreSessionOnBoot() {
        const cloudCfg = getCloudConfig();
        if (cloudCfg.enabled && cloudCfg.projectUrl && cloudCfg.apiKey) {
            state.mode = 'cloud';
        } else {
            state.mode = 'local';
        }
        updateModeBadges();

        // Yerel yönetici varsayılan e-postasını sadece yerel modda doldur
        const creds = getLocalAdminCreds();
        if (state.mode === 'local' && $('loginEmail') && !$('loginEmail').value) {
            $('loginEmail').value = creds.email;
        }
        if ($('demoEmailCode')) $('demoEmailCode').textContent = creds.email;
        if ($('demoPassCode')) $('demoPassCode').textContent = creds.password;

        try {
            const rawSession = localStorage.getItem(STORAGE_KEYS.SESSION);
            if (!rawSession) return;
            const sess = JSON.parse(rawSession);
            if (!sess || !sess.email) return;

            if (sess.mode === 'cloud' && cloudCfg.enabled && cloudCfg.projectUrl && cloudCfg.apiKey) {
                window.SupabaseCloud.configure(cloudCfg.projectUrl, cloudCfg.apiKey, sess.accessToken || '');
                state.db = await window.SupabaseCloud.fetchAllDashboardData();
                state.mode = 'cloud';
                state.session = sess;
            } else {
                await loadLocalDatabase();
                state.mode = 'local';
                state.session = sess;
            }

            ensureSelectedApp();
            enterDashboardUI();
        } catch (_) {
            localStorage.removeItem(STORAGE_KEYS.SESSION);
        }
    }

    function enterDashboardUI() {
        $('loginScreen').classList.add('hidden');
        $('dashboardScreen').classList.remove('hidden');

        if (state.session) {
            $('adminEmailDisplay').textContent = state.session.email;
            $('adminAvatarInitial').textContent = (state.session.email[0] || 'A').toUpperCase();
        }
        updateModeBadges();
        populateSettingsTabInputs();
        renderAppSelectorAndHeader();
        switchTab(state.activeTab || 'analytics');
    }

    function renderAppIconHtml(app, cls = 'app-icon-img') {
        if (!app) return '<span>🎮</span>';
        const isPopSave =
            app.package_name === 'com.popandsavestudio.poptosave' ||
            app.app_key === 'pts_live_popandsave_2026_key9x4m2' ||
            app.name === 'Pop & Save';
        if (isPopSave) {
            return `<img src="icon.png" alt="${escapeHtml(app.name)}" class="${cls}">`;
        }
        return `<span>${escapeHtml(app.icon_emoji || '🎮')}</span>`;
    }

    // -------------------------------------------------------------------------
    // Üst Menü Uygulama Seçici & Bağlam Çubuğu
    // -------------------------------------------------------------------------
    function renderAppSelectorAndHeader() {
        const select = $('topAppSelect');
        select.innerHTML = '';
        state.db.apps.forEach((app) => {
            const opt = document.createElement('option');
            opt.value = app.id;
            opt.textContent = `${app.name} (${app.platform})`;
            if (app.id === state.selectedAppId) opt.selected = true;
            select.appendChild(opt);
        });

        const app = getSelectedApp();
        $('appsCountBadge').textContent = String(state.db.apps.length);

        if (!app) return;
        ensureChildRecordsForApp(app.id);

        $('topAppEmoji').innerHTML = renderAppIconHtml(app, 'app-icon-img');
        $('topPlatformBadge').textContent = app.platform || 'Android';
        $('topVersionBadge').textContent = `v${app.active_version || '1.0.0'}`;
        $('ctxPackageName').textContent = app.package_name;
        $('ctxAppKey').textContent = app.app_key;

        const ads = state.db.ad_settings[app.id];
        const ann = state.db.announcements[app.id];

        const adsNavBadge = $('adsStatusNavBadge');
        if (adsNavBadge && ads) {
            const adMode = resolveAdMode(ads);
            if (adMode === 'off') {
                adsNavBadge.textContent = 'KAPALI';
                adsNavBadge.className = 'nav-badge warn';
            } else if (adMode === 'live') {
                adsNavBadge.textContent = 'CANLI';
                adsNavBadge.className = 'nav-badge live';
            } else {
                adsNavBadge.textContent = 'TEST';
                adsNavBadge.className = 'nav-badge test';
            }
        }

        const annNavBadge = $('annStatusNavBadge');
        if (annNavBadge && ann) {
            if (ann.maintenance_mode) {
                annNavBadge.textContent = 'BAKIM';
                annNavBadge.className = 'nav-badge warn';
            } else if (ann.force_update_enabled) {
                annNavBadge.textContent = 'ZORUNLU';
                annNavBadge.className = 'nav-badge warn';
            } else if (ann.announcement_enabled) {
                annNavBadge.textContent = 'AKTİF';
                annNavBadge.className = 'nav-badge live';
            } else {
                annNavBadge.textContent = 'PASİF';
                annNavBadge.className = 'nav-badge';
            }
        }
    }

    function onAppSelectionChange(newAppId) {
        if (!newAppId) return;
        state.selectedAppId = newAppId;
        localStorage.setItem(STORAGE_KEYS.SELECTED_APP, newAppId);
        ensureChildRecordsForApp(newAppId);
        renderAppSelectorAndHeader();
        renderActiveTabContent();
        const app = getSelectedApp();
        if (app) showToast(`"${app.name}" uygulaması seçildi.`, 'info');
    }

    // -------------------------------------------------------------------------
    // Sekme (Tab) Geçişleri
    // -------------------------------------------------------------------------
    function switchTab(tabName) {
        state.activeTab = tabName;
        document.querySelectorAll('.nav-btn[data-tab]').forEach((btn) => {
            btn.classList.toggle('active', btn.getAttribute('data-tab') === tabName);
        });
        document.querySelectorAll('.tab-section').forEach((sec) => {
            sec.classList.toggle('hidden', sec.id !== `tab-${tabName}`);
        });
        // Mobil çekmeceyi kapat
        $('sidebar').classList.remove('open');
        $('sidebarOverlay').classList.remove('open');
        renderActiveTabContent();
    }

    function renderActiveTabContent() {
        const app = getSelectedApp();
        if (!app && state.activeTab !== 'apps' && state.activeTab !== 'settings') return;

        if (state.activeTab === 'analytics') renderAnalyticsTab();
        else if (state.activeTab === 'ads') renderAdsTab();
        else if (state.activeTab === 'remote') renderRemoteConfigTab();
        else if (state.activeTab === 'announcements') renderAnnouncementsTab();
        else if (state.activeTab === 'apps') renderAppsManagementTab();
        else if (state.activeTab === 'settings') populateSettingsTabInputs();
    }

    // -------------------------------------------------------------------------
    // SEKME 1: CANLI İSTATİSTİK & GÖRSEL GRAFİK KARTLARI
    // -------------------------------------------------------------------------
    function renderAnalyticsTab() {
        const app = getSelectedApp();
        if (!app) return;
        $('analyticsAppTitle').innerHTML = `${renderAppIconHtml(app, 'app-title-icon')} ${escapeHtml(app.name)} — Canlı Performans &amp; Telemetri`;

        const events = state.db.analytics_events.filter((e) => e.app_id === app.id);
        const todayKey = new Date().toISOString().slice(0, 10);

        const openEvents = events.filter((e) => e.event_name === 'app_open');
        const todayDevices = new Set();
        const allDevices = new Set();

        openEvents.forEach((e) => {
            const dev = e.device_id || 'anon';
            allDevices.add(dev);
            if ((e.created_at || '').slice(0, 10) === todayKey) {
                todayDevices.add(dev);
            }
        });

        const dau = todayDevices.size || (allDevices.size > 0 ? Math.min(allDevices.size, 12) : 0);
        const totalOpens = openEvents.length;
        const adEvents = events.filter((e) => e.event_name === 'ad_impression');
        const interCount = adEvents.filter((e) => e.ad_type === 'interstitial').length;
        const rewCount = adEvents.filter((e) => e.ad_type === 'rewarded').length;
        const bannerCount = adEvents.filter((e) => e.ad_type === 'banner').length;

        const vipEvents = events.filter((e) => e.event_name === 'vip_purchase');
        const vipRevenue = vipEvents.reduce((acc, e) => acc + (parseFloat(e.revenue) || 79.99), 0);

        $('kpiDau').textContent = dau.toLocaleString('tr-TR');
        $('kpiDauSub').textContent = `Toplam ${allDevices.size.toLocaleString('tr-TR')} tekil oyuncu cihazı`;
        $('kpiOpens').textContent = totalOpens.toLocaleString('tr-TR');
        $('kpiAds').textContent = adEvents.length.toLocaleString('tr-TR');
        $('kpiAdsSub').textContent = `${rewCount} Ödüllü • ${interCount} Geçiş${bannerCount ? ` • ${bannerCount} Banner` : ''}`;
        $('kpiVip').textContent = vipEvents.length.toLocaleString('tr-TR');
        $('kpiVipSub').textContent = `Tahmini Brüt: ₺${vipRevenue.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

        renderSevenDaySvgChart(events);
        renderSevenDayAdVipChart(events);
        renderAdBreakdownDonut(rewCount, interCount, bannerCount);
        renderHardestLevelsBars(events);
        renderRecentEventsTable(events);
    }

    function renderSevenDayAdVipChart(events) {
        const container = $('sevenDayAdVipChartBox');
        if (!container) return;

        const days = [];
        for (let i = 6; i >= 0; i--) {
            const d = new Date();
            d.setDate(d.getDate() - i);
            const key = d.toISOString().slice(0, 10);
            const label = d.toLocaleDateString('tr-TR', { day: '2-digit', month: 'short' });
            days.push({ key, label, ads: 0, vip: 0 });
        }

        const map = {};
        days.forEach((d) => { map[d.key] = d; });

        events.forEach((e) => {
            const k = (e.created_at || '').slice(0, 10);
            if (!map[k]) return;
            if (e.event_name === 'ad_impression') {
                map[k].ads++;
            } else if (e.event_name === 'vip_purchase') {
                map[k].vip++;
            }
        });

        const w = 640;
        const h = 225;
        const padL = 38;
        const padR = 34;
        const padT = 18;
        const padB = 34;
        const plotW = w - padL - padR;
        const plotH = h - padT - padB;

        const maxAds = Math.max(10, ...days.map((d) => d.ads));
        const maxVip = Math.max(4, ...days.map((d) => d.vip));
        const slotW = plotW / Math.max(1, days.length);
        const barW = Math.min(34, slotW * 0.42);

        let gridLines = '';
        for (let g = 0; g <= 4; g++) {
            const y = padT + (g / 4) * plotH;
            const valAds = Math.round(maxAds * (1 - g / 4));
            const valVip = Math.round(maxVip * (1 - g / 4));
            gridLines += `
                <line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="currentColor" stroke-opacity="0.1" stroke-dasharray="4 4"/>
                <text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="11" fill="currentColor" opacity="0.55">${valAds}</text>
                <text x="${w - padR + 8}" y="${y + 4}" text-anchor="start" font-size="10" fill="#f59e0b" opacity="0.8">${valVip}</text>
            `;
        }

        let barsAndLabels = '';
        const vipPts = [];
        days.forEach((d, idx) => {
            const cx = padL + idx * slotW + slotW / 2;
            const barH = (d.ads / maxAds) * plotH;
            const barY = padT + plotH - barH;
            const vipY = padT + plotH - (d.vip / maxVip) * plotH;
            vipPts.push(`${cx.toFixed(1)},${vipY.toFixed(1)}`);

            barsAndLabels += `
                <rect x="${(cx - barW / 2).toFixed(1)}" y="${barY.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(2, barH).toFixed(1)}" rx="6" fill="#0ea5e9" fill-opacity="0.82">
                    <title>${d.label}: ${d.ads} Reklam Gösterimi</title>
                </rect>
                <text x="${cx.toFixed(1)}" y="${h - 8}" text-anchor="middle" font-size="11" fill="currentColor" opacity="0.65">${d.label}</text>
            `;
        });

        let vipDots = '';
        days.forEach((d, idx) => {
            const cx = padL + idx * slotW + slotW / 2;
            const vipY = padT + plotH - (d.vip / maxVip) * plotH;
            vipDots += `
                <circle cx="${cx.toFixed(1)}" cy="${vipY.toFixed(1)}" r="4.5" fill="#f59e0b" stroke="#0f172a" stroke-width="1.5">
                    <title>${d.label}: ${d.vip} VIP Satış</title>
                </circle>
            `;
        });

        container.innerHTML = `
            <svg viewBox="0 0 ${w} ${h}" class="svg-chart" role="img" aria-label="Son 7 Günlük Reklam ve VIP Satış Grafiği">
                ${gridLines}
                ${barsAndLabels}
                <polyline fill="none" stroke="#f59e0b" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" points="${vipPts.join(' ')}"/>
                ${vipDots}
            </svg>
            <div style="display:flex; gap:18px; justify-content:center; font-size:0.8rem; color:var(--text-secondary); margin-top:4px;">
                <span><span class="legend-dot" style="background:#0ea5e9;"></span>Reklam Gösterimi (Sol Eksen)</span>
                <span><span class="legend-dot" style="background:#f59e0b;"></span>VIP Paket Satışı (Sağ Eksen)</span>
            </div>
        `;
    }

    function renderSevenDaySvgChart(events) {
        const container = $('sevenDayChartBox');
        const days = [];
        for (let i = 6; i >= 0; i--) {
            const d = new Date();
            d.setDate(d.getDate() - i);
            const key = d.toISOString().slice(0, 10);
            const label = d.toLocaleDateString('tr-TR', { day: '2-digit', month: 'short' });
            days.push({ key, label, opens: 0, devices: new Set(), ads: 0 });
        }

        const map = {};
        days.forEach((d) => { map[d.key] = d; });

        events.forEach((e) => {
            const k = (e.created_at || '').slice(0, 10);
            if (!map[k]) return;
            if (e.event_name === 'app_open') {
                map[k].opens++;
                map[k].devices.add(e.device_id || 'anon');
            } else if (e.event_name === 'ad_impression') {
                map[k].ads++;
            }
        });

        const w = 640;
        const h = 225;
        const padL = 38;
        const padR = 18;
        const padT = 18;
        const padB = 34;
        const plotW = w - padL - padR;
        const plotH = h - padT - padB;

        const maxVal = Math.max(10, ...days.map((d) => Math.max(d.opens, d.ads, d.devices.size)));

        const ptX = (idx) => padL + (idx / Math.max(1, days.length - 1)) * plotW;
        const ptY = (val) => padT + plotH - (val / maxVal) * plotH;

        const openPts = days.map((d, idx) => `${ptX(idx).toFixed(1)},${ptY(d.opens).toFixed(1)}`).join(' ');
        const dauPts = days.map((d, idx) => `${ptX(idx).toFixed(1)},${ptY(d.devices.size).toFixed(1)}`).join(' ');
        const areaOpen = `${padL},${padT + plotH} ${openPts} ${ptX(days.length - 1).toFixed(1)},${padT + plotH}`;

        let gridLines = '';
        for (let g = 0; g <= 4; g++) {
            const y = padT + (g / 4) * plotH;
            const val = Math.round(maxVal * (1 - g / 4));
            gridLines += `
                <line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="currentColor" stroke-opacity="0.1" stroke-dasharray="4 4"/>
                <text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="11" fill="currentColor" opacity="0.55">${val}</text>
            `;
        }

        let dotsAndLabels = '';
        days.forEach((d, idx) => {
            const x = ptX(idx);
            const yOpen = ptY(d.opens);
            const yDau = ptY(d.devices.size);
            dotsAndLabels += `
                <text x="${x}" y="${h - 8}" text-anchor="middle" font-size="11" fill="currentColor" opacity="0.65">${d.label}</text>
                <circle cx="${x}" cy="${yOpen}" r="4.5" fill="#6366f1">
                    <title>${d.label}: ${d.opens} Açılış</title>
                </circle>
                <circle cx="${x}" cy="${yDau}" r="4" fill="#10b981">
                    <title>${d.label}: ${d.devices.size} Aktif Oyuncu (DAU)</title>
                </circle>
            `;
        });

        container.innerHTML = `
            <svg viewBox="0 0 ${w} ${h}" class="svg-chart" role="img" aria-label="Son 7 Günlük Aktiflik Grafiği">
                <defs>
                    <linearGradient id="gradOpens" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stop-color="#6366f1" stop-opacity="0.36"/>
                        <stop offset="100%" stop-color="#6366f1" stop-opacity="0.0"/>
                    </linearGradient>
                </defs>
                ${gridLines}
                <polygon points="${areaOpen}" fill="url(#gradOpens)"/>
                <polyline fill="none" stroke="#6366f1" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" points="${openPts}"/>
                <polyline fill="none" stroke="#10b981" stroke-width="2.6" stroke-dasharray="6 4" stroke-linecap="round" stroke-linejoin="round" points="${dauPts}"/>
                ${dotsAndLabels}
            </svg>
            <div style="display:flex; gap:18px; justify-content:center; font-size:0.8rem; color:var(--text-secondary); margin-top:4px;">
                <span><span class="legend-dot" style="background:#6366f1;"></span>Toplam Açılış (Oturum)</span>
                <span><span class="legend-dot" style="background:#10b981;"></span>Günlük Tekil Oyuncu (DAU)</span>
            </div>
        `;
    }

    function renderAdBreakdownDonut(rewCount, interCount, bannerCount) {
        const box = $('adBreakdownBox');
        const total = rewCount + interCount + bannerCount;
        const r = 54;
        const c = 2 * Math.PI * r;

        const pRew = total > 0 ? rewCount / total : 0.6;
        const pInt = total > 0 ? interCount / total : 0.4;
        const pBan = total > 0 ? bannerCount / total : 0;

        const lenRew = pRew * c;
        const lenInt = pInt * c;
        const lenBan = pBan * c;

        box.innerHTML = `
            <div class="ad-donut-wrap">
                <svg width="146" height="146" viewBox="0 0 146 146">
                    <circle cx="73" cy="73" r="${r}" fill="none" stroke="currentColor" stroke-opacity="0.1" stroke-width="16"/>
                    <circle cx="73" cy="73" r="${r}" fill="none" stroke="#a855f7" stroke-width="16"
                        stroke-dasharray="${lenRew} ${c}" transform="rotate(-90 73 73)"/>
                    <circle cx="73" cy="73" r="${r}" fill="none" stroke="#0ea5e9" stroke-width="16"
                        stroke-dasharray="${lenInt} ${c}" stroke-dashoffset="${-lenRew}" transform="rotate(-90 73 73)"/>
                    <circle cx="73" cy="73" r="${r}" fill="none" stroke="#f59e0b" stroke-width="16"
                        stroke-dasharray="${lenBan} ${c}" stroke-dashoffset="${-(lenRew + lenInt)}" transform="rotate(-90 73 73)"/>
                    <text x="73" y="69" text-anchor="middle" font-size="20" font-weight="800" fill="currentColor">${total}</text>
                    <text x="73" y="87" text-anchor="middle" font-size="10" fill="currentColor" opacity="0.65">GÖSTERİM</text>
                </svg>
                <div class="ad-legend">
                    <div class="legend-item">
                        <span><span class="legend-dot" style="background:#a855f7;"></span>Ödüllü Video</span>
                        <strong>${rewCount} (%${total ? Math.round(pRew * 100) : 0})</strong>
                    </div>
                    <div class="legend-item">
                        <span><span class="legend-dot" style="background:#0ea5e9;"></span>Geçiş (Interstitial)</span>
                        <strong>${interCount} (%${total ? Math.round(pInt * 100) : 0})</strong>
                    </div>
                    <div class="legend-item">
                        <span><span class="legend-dot" style="background:#f59e0b;"></span>Banner Reklam</span>
                        <strong>${bannerCount} (%${total ? Math.round(pBan * 100) : 0})</strong>
                    </div>
                </div>
            </div>
        `;
    }

    function renderHardestLevelsBars(events) {
        const container = $('hardestLevelsBox');
        const statsByLevel = {};

        events.forEach((e) => {
            if (!e.level_number) return;
            if (e.event_name !== 'level_fail' && e.event_name !== 'level_complete') return;
            if (!statsByLevel[e.level_number]) {
                statsByLevel[e.level_number] = { level: e.level_number, fails: 0, wins: 0, reason: '' };
            }
            if (e.event_name === 'level_fail') {
                statsByLevel[e.level_number].fails++;
                if (e.payload && e.payload.reason) statsByLevel[e.level_number].reason = e.payload.reason;
            } else {
                statsByLevel[e.level_number].wins++;
            }
        });

        const ranked = Object.values(statsByLevel)
            .filter((x) => x.fails > 0)
            .sort((a, b) => b.fails - a.fails)
            .slice(0, 5);

        if (ranked.length === 0) {
            container.innerHTML = `<p style="color:var(--text-muted); font-size:0.86rem;">Henüz bölüm başarısızlık kaydı bulunmuyor. Üstteki "Test Olayı Simüle Et" butonuyla test edebilirsiniz.</p>`;
            return;
        }

        const maxFails = Math.max(1, ranked[0].fails);
        container.innerHTML = `<div class="level-bars">` + ranked.map((item) => {
            const totalAttempts = item.fails + item.wins;
            const failRate = Math.round((item.fails / Math.max(1, totalAttempts)) * 100);
            const widthPct = Math.max(12, Math.round((item.fails / maxFails) * 100));
            const reasonBadge = item.reason ? ` • <span style="color:var(--text-secondary); font-weight:500;">${escapeHtml(item.reason)}</span>` : '';
            return `
                <div class="level-bar-item">
                    <div class="level-bar-top">
                        <span>Bölüm ${item.level}${reasonBadge}</span>
                        <span style="color:var(--rose);">${item.fails} Takılma (%${failRate} Zorluk)</span>
                    </div>
                    <div class="level-bar-track">
                        <div class="level-bar-fill" style="width:${widthPct}%;"></div>
                    </div>
                </div>
            `;
        }).join('') + `</div>`;
    }

    function renderRecentEventsTable(events) {
        const tbody = $('recentEventsTbody');
        const sorted = events.slice().sort((a, b) => (b.created_at || '').localeCompare(a.created_at || '')).slice(0, 8);
        if (sorted.length === 0) {
            tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; color:var(--text-muted);">Henüz olay kaydı yok.</td></tr>`;
            return;
        }

        const labels = {
            app_open: ['Oyun Açılışı', 'badge-sky'],
            ad_impression: ['Reklam Gösterimi', 'badge-accent'],
            vip_purchase: ['VIP Satın Alma', 'badge-emerald'],
            level_fail: ['Bölüm Başarısız', 'badge-rose'],
            level_complete: ['Bölüm Geçildi', 'badge-emerald']
        };

        tbody.innerHTML = sorted.map((e) => {
            const [lbl, cls] = labels[e.event_name] || [e.event_name, 'badge-amber'];
            const detail = e.event_name === 'ad_impression'
                ? `Tür: ${e.ad_type || 'rewarded'}`
                : (e.event_name === 'vip_purchase' ? `Gelir: ₺${Number(e.revenue || 79.99).toFixed(2)}` : (e.level_number ? `Bölüm ${e.level_number}` : '-'));
            const dt = e.created_at ? new Date(e.created_at).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '-';
            return `
                <tr>
                    <td><span class="badge ${cls}">${escapeHtml(lbl)}</span></td>
                    <td><code>${escapeHtml(e.device_id || 'anon')}</code></td>
                    <td>${escapeHtml(detail)}</td>
                    <td>v${escapeHtml(e.app_version || '1.0.0')}</td>
                    <td style="color:var(--text-secondary);">${escapeHtml(dt)}</td>
                </tr>
            `;
        }).join('');
    }

    async function simulateLiveTelemetryEvent() {
        const app = getSelectedApp();
        if (!app) return;

        const choices = [
            { event_name: 'app_open', level_number: 24, ad_type: null, revenue: 0 },
            { event_name: 'ad_impression', level_number: 27, ad_type: 'rewarded', revenue: 0 },
            { event_name: 'ad_impression', level_number: 30, ad_type: 'interstitial', revenue: 0 },
            { event_name: 'level_fail', level_number: 24, ad_type: null, revenue: 0, payload: { reason: 'Dikenli Kaya Zamanlaması' } },
            { event_name: 'vip_purchase', level_number: 35, ad_type: null, revenue: 79.99 }
        ];
        const pick = choices[Math.floor(Math.random() * choices.length)];
        const newEvt = {
            id: 'evt_live_' + Date.now(),
            app_id: app.id,
            event_name: pick.event_name,
            device_id: 'canli_oyuncu_' + Math.floor(10 + Math.random() * 89),
            platform: app.platform,
            app_version: app.active_version,
            level_number: pick.level_number,
            ad_type: pick.ad_type,
            revenue: pick.revenue,
            payload: pick.payload || {},
            created_at: new Date().toISOString()
        };

        try {
            if (state.mode === 'cloud') {
                const saved = await window.SupabaseCloud.insertEvent(newEvt);
                state.db.analytics_events.unshift(saved || newEvt);
            } else {
                state.db.analytics_events.unshift(newEvt);
                await persistLocalDb();
            }
            renderAnalyticsTab();
            showToast(`Canlı telemetri olayı işlendi (${newEvt.event_name})!`);
        } catch (err) {
            showToast(err.message || 'Test olayı gönderilemedi.', 'error');
        }
    }

    // -------------------------------------------------------------------------
    // SEKME 2: REKLAM & GELİR (ADMOB / UNITY ADS & VIP PAKETİ)
    // -------------------------------------------------------------------------
    function getSelectedAdMode() {
        const checked = document.querySelector('input[name="adModeRadio"]:checked');
        return checked ? checked.value : 'test';
    }

    function setSelectedAdMode(mode) {
        const safe = (mode === 'off' || mode === 'live' || mode === 'test') ? mode : 'test';
        const radio = document.querySelector(`input[name="adModeRadio"][value="${safe}"]`);
        if (radio) radio.checked = true;
        updateAdModeUI();
    }

    function updateAdModeUI() {
        const mode = getSelectedAdMode();
        document.querySelectorAll('.ad-mode-card').forEach((card) => {
            const cardMode = card.getAttribute('data-mode');
            card.classList.toggle('is-off', cardMode === 'off' && mode === 'off');
            card.classList.toggle('is-test', cardMode === 'test' && mode === 'test');
            card.classList.toggle('is-live', cardMode === 'live' && mode === 'live');
        });

        const banner = $('adModeGuardBanner');
        if (!banner) return;

        const interId = ($('admobInterstitialId').value || '').trim();
        const rewId = ($('admobRewardedId').value || '').trim();
        const hasMissingOrTestIds = !interId || !rewId || interId.startsWith(GOOGLE_TEST_PREFIX) || rewId.startsWith(GOOGLE_TEST_PREFIX);

        banner.className = `ad-mode-banner mode-${mode}`;
        if (mode === 'off') {
            banner.innerHTML = '⛔ <strong>Reklamlar Kapalı:</strong> Oyunda hiçbir geçiş, ödüllü veya banner reklam çağrılmaz (0 gösterim). Mağaza incelemesi veya acil durumlar için idealdir.';
        } else if (mode === 'test') {
            banner.innerHTML = '🧪 <strong>Güvenli Test Modu Aktif:</strong> Gerçek AdMob ID\'leriniz girili olsa bile Unity oyunu yalnızca <em>Google resmi test reklam ID\'lerini</em> kullanır. Kendi cihazınızda test ederken ban riski sıfırdır.';
        } else if (hasMissingOrTestIds) {
            banner.classList.add('has-warning');
            banner.innerHTML = '⚠️ <strong>Dikkat — Canlı Yayın Uyarısı:</strong> Interstitial veya Rewarded AdMob ID alanı boş ya da hâlâ Google Test ID (<code>ca-app-pub-3940256099942544</code>) içeriyor! Mağaza yayını öncesi kendi gerçek AdMob ID\'lerinizi girin; boş alanlarda güvenlik için otomatik test ID kullanılır.';
        } else {
            banner.innerHTML = '🚀 <strong>Canlı Yayın Modu Hazır:</strong> Oyun aşağıda tanımladığınız gerçek Google AdMob reklam ID\'lerini kullanır. Kendi cihazınızda reklamlara tıklamayın!';
        }
    }

    function renderAdsTab() {
        const app = getSelectedApp();
        if (!app) return;
        const ads = state.db.ad_settings[app.id];
        $('adsAppTitle').innerHTML = `${renderAppIconHtml(app, 'app-title-icon')} ${escapeHtml(app.name)} — Uzaktan Reklam &amp; VIP Gelir Kontrolü`;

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
        $('vipPriceInput').value = ads.vip_price || '₺79,99';
        $('vipBonusCoinsInput').value = ads.vip_bonus_coins ?? 250;
        $('vipCampaignTagInput').value = ads.vip_campaign_tag || '';

        setSelectedAdMode(resolveAdMode(ads));
        updateVipLivePreview();
    }

    function updateVipLivePreview() {
        const tag = ($('vipCampaignTagInput').value || '').trim() || 'ÖZEL TEKLİF';
        const price = ($('vipPriceInput').value || '').trim() || '₺79,99';
        const bonus = parseInt($('vipBonusCoinsInput').value, 10) || 0;
        const adMode = getSelectedAdMode();
        const everyN = $('adsInterstitialEvery').value || 3;

        $('previewVipTag').textContent = tag;
        $('previewVipBonus').textContent = `+${bonus.toLocaleString('tr-TR')} Hediye Altın & %100 Reklamsız VIP Oyun!`;
        $('previewVipPriceBtn').textContent = `Tek Dokunuşla Satın Al (${price})`;

        const stateEl = $('previewAdsMasterState');
        if (adMode === 'off') {
            stateEl.textContent = 'REKLAMLAR KAPALI (0 Gösterim • Güvenli)';
            stateEl.style.color = '#fda4af';
        } else if (adMode === 'live') {
            stateEl.textContent = `CANLI YAYIN • ${everyN} Bölümde Bir Gerçek Reklam`;
            stateEl.style.color = '#4ade80';
        } else {
            stateEl.textContent = `TEST MODU (Güvenli) • ${everyN} Bölümde Bir Test Reklamı`;
            stateEl.style.color = '#fde047';
        }
    }

    function fillGoogleTestAdIds() {
        $('admobAppId').value = 'ca-app-pub-3940256099942544~3347511713';
        $('admobBannerId').value = 'ca-app-pub-3940256099942544/6300978111';
        $('admobInterstitialId').value = 'ca-app-pub-3940256099942544/1033173712';
        $('admobRewardedId').value = 'ca-app-pub-3940256099942544/5224354917';
        updateAdModeUI();
        showToast('Resmi Google AdMob Test ID değerleri dolduruldu.', 'info');
    }

    async function saveAdsSettings(e) {
        if (e) e.preventDefault();
        const app = getSelectedApp();
        if (!app) return;

        const adMode = getSelectedAdMode();
        const payload = {
            app_id: app.id,
            ad_mode: adMode,
            ads_enabled: adMode !== 'off',
            interstitial_every_n_levels: Math.max(1, parseInt($('adsInterstitialEvery').value, 10) || 3),
            interstitial_start_level: Math.max(0, parseInt($('adsInterstitialStart').value, 10) || 0),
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
            vip_price: $('vipPriceInput').value.trim() || '₺79,99',
            vip_bonus_coins: Math.max(0, parseInt($('vipBonusCoinsInput').value, 10) || 0),
            vip_campaign_tag: $('vipCampaignTagInput').value.trim(),
            updated_at: new Date().toISOString()
        };

        try {
            if (state.mode === 'cloud') {
                await window.SupabaseCloud.upsertByAppId('ad_settings', payload);
            }
            state.db.ad_settings[app.id] = payload;
            if (state.mode === 'local') await persistLocalDb();
            renderAppSelectorAndHeader();
            updateAdModeUI();
            updateVipLivePreview();
            const modeLabel = adMode === 'off' ? 'Kapalı' : (adMode === 'live' ? 'Canlı Yayın' : 'Güvenli Test Modu');
            showToast(`"${app.name}" reklam ayarları (${modeLabel}) ve VIP paketi yayınlandı!`);
        } catch (err) {
            showToast(err.message || 'Reklam ayarları kaydedilemedi.', 'error');
        }
    }

    // -------------------------------------------------------------------------
    // SEKME 3: OYUN AYARLARI (REMOTE CONFIG & ESNEK JSON / KEY-VALUE)
    // -------------------------------------------------------------------------
    function renderRemoteConfigTab() {
        const app = getSelectedApp();
        if (!app) return;
        const cfg = state.db.remote_configs[app.id];
        $('remoteAppTitle').innerHTML = `${renderAppIconHtml(app, 'app-title-icon')} ${escapeHtml(app.name)} — Uzaktan Oyun Ekonomisi (Remote Config)`;

        $('rcStartingLives').value = cfg.starting_lives ?? 5;
        $('rcStartingCoins').value = cfg.starting_coins ?? 25;
        $('rcRewardMultiplier').value = cfg.level_reward_multiplier ?? 1.0;
        $('rcHintCost').value = cfg.hint_cost ?? 45;
        $('rcBonusPinCost').value = cfg.bonus_pin_cost ?? 60;
        $('rcHeartRegen').value = cfg.heart_regen_seconds ?? 120;

        const customObj = (cfg.custom_config && typeof cfg.custom_config === 'object') ? cfg.custom_config : {};
        state.kvRows = Object.keys(customObj).map((k) => {
            const v = customObj[k];
            let type = 'string';
            if (typeof v === 'boolean') type = 'boolean';
            else if (typeof v === 'number') type = 'number';
            return { key: k, type, value: String(v) };
        });

        renderKvRows();
        syncRawJsonFromKv();
    }

    function renderKvRows() {
        const list = $('kvRowsContainer');
        if (state.kvRows.length === 0) {
            list.innerHTML = `<p style="color:var(--text-muted); font-size:0.83rem;">Özel parametre bulunmuyor. "+ Yeni Parametre Ekle" butonuyla esnek ayar ekleyebilirsiniz.</p>`;
            return;
        }

        list.innerHTML = state.kvRows.map((row, idx) => `
            <div class="kv-row" data-idx="${idx}">
                <input type="text" class="form-control kv-key" placeholder="anahtar_adi" value="${escapeHtml(row.key)}">
                <select class="form-control kv-type">
                    <option value="string" ${row.type === 'string' ? 'selected' : ''}>Metin</option>
                    <option value="number" ${row.type === 'number' ? 'selected' : ''}>Sayı</option>
                    <option value="boolean" ${row.type === 'boolean' ? 'selected' : ''}>Mantıksal (true/false)</option>
                </select>
                <input type="text" class="form-control kv-val" placeholder="Değer" value="${escapeHtml(row.value)}">
                <button type="button" class="btn btn-danger btn-sm kv-del-btn" title="Parametreyi Sil">✕</button>
            </div>
        `).join('');

        list.querySelectorAll('.kv-row').forEach((rowEl) => {
            const idx = parseInt(rowEl.getAttribute('data-idx'), 10);
            rowEl.querySelector('.kv-key').addEventListener('input', (ev) => {
                state.kvRows[idx].key = ev.target.value;
                syncRawJsonFromKv();
            });
            rowEl.querySelector('.kv-type').addEventListener('change', (ev) => {
                state.kvRows[idx].type = ev.target.value;
                if (ev.target.value === 'boolean' && !['true', 'false'].includes(state.kvRows[idx].value)) {
                    state.kvRows[idx].value = 'true';
                    renderKvRows();
                }
                syncRawJsonFromKv();
            });
            rowEl.querySelector('.kv-val').addEventListener('input', (ev) => {
                state.kvRows[idx].value = ev.target.value;
                syncRawJsonFromKv();
            });
            rowEl.querySelector('.kv-del-btn').addEventListener('click', () => {
                state.kvRows.splice(idx, 1);
                renderKvRows();
                syncRawJsonFromKv();
            });
        });
    }

    function buildCustomObjectFromKv() {
        const obj = {};
        state.kvRows.forEach((r) => {
            const k = (r.key || '').trim();
            if (!k) return;
            if (r.type === 'number') {
                const n = Number(r.value);
                obj[k] = Number.isFinite(n) ? n : 0;
            } else if (r.type === 'boolean') {
                obj[k] = String(r.value).toLowerCase() === 'true' || r.value === '1';
            } else {
                obj[k] = r.value;
            }
        });
        return obj;
    }

    function syncRawJsonFromKv() {
        const obj = buildCustomObjectFromKv();
        $('rcCustomJson').value = JSON.stringify(obj, null, 2);
        $('jsonStatusHint').textContent = '✓ Geçerli JSON formatı';
        $('jsonStatusHint').style.color = 'var(--emerald)';
    }

    function syncKvFromRawJson() {
        try {
            const parsed = JSON.parse($('rcCustomJson').value || '{}');
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                throw new Error('JSON kök nesnesi { ... } olmalıdır.');
            }
            state.kvRows = Object.keys(parsed).map((k) => {
                const v = parsed[k];
                let type = 'string';
                if (typeof v === 'boolean') type = 'boolean';
                else if (typeof v === 'number') type = 'number';
                return { key: k, type, value: typeof v === 'object' ? JSON.stringify(v) : String(v) };
            });
            renderKvRows();
            $('jsonStatusHint').textContent = '✓ Geçerli JSON formatı';
            $('jsonStatusHint').style.color = 'var(--emerald)';
            return parsed;
        } catch (err) {
            $('jsonStatusHint').textContent = '⚠️ JSON Hatası: ' + err.message;
            $('jsonStatusHint').style.color = 'var(--rose)';
            return null;
        }
    }

    async function saveRemoteConfig(e) {
        if (e) e.preventDefault();
        const app = getSelectedApp();
        if (!app) return;

        let customJson;
        try {
            customJson = JSON.parse($('rcCustomJson').value || '{}');
        } catch (err) {
            showToast('Özel JSON alanında yazım hatası var: ' + err.message, 'error');
            return;
        }

        const payload = {
            app_id: app.id,
            starting_lives: Math.max(1, parseInt($('rcStartingLives').value, 10) || 5),
            starting_coins: Math.max(0, parseInt($('rcStartingCoins').value, 10) || 0),
            level_reward_multiplier: Math.max(0.1, parseFloat($('rcRewardMultiplier').value) || 1.0),
            hint_cost: Math.max(0, parseInt($('rcHintCost').value, 10) || 0),
            bonus_pin_cost: Math.max(0, parseInt($('rcBonusPinCost').value, 10) || 0),
            heart_regen_seconds: Math.max(5, parseInt($('rcHeartRegen').value, 10) || 120),
            custom_config: customJson,
            updated_at: new Date().toISOString()
        };

        try {
            if (state.mode === 'cloud') {
                await window.SupabaseCloud.upsertByAppId('remote_configs', payload);
            }
            state.db.remote_configs[app.id] = payload;
            if (state.mode === 'local') await persistLocalDb();
            showToast(`"${app.name}" oyun ekonomisi ve Remote Config ayarları yayınlandı!`);
        } catch (err) {
            showToast(err.message || 'Oyun ayarları kaydedilemedi.', 'error');
        }
    }

    // -------------------------------------------------------------------------
    // SEKME 4: DUYURU, BAKIM MODU & ZORUNLU GÜNCELLEME
    // -------------------------------------------------------------------------
    function renderAnnouncementsTab() {
        const app = getSelectedApp();
        if (!app) return;
        const ann = state.db.announcements[app.id];
        $('annAppTitle').innerHTML = `${renderAppIconHtml(app, 'app-title-icon')} ${escapeHtml(app.name)} — Duyuru, Bakım &amp; Zorunlu Güncelleme`;

        $('annEnabledToggle').checked = Boolean(ann.announcement_enabled);
        $('annIdInput').value = ann.announcement_id || 'duyuru_v1';
        $('annTitleInput').value = ann.title || '';
        $('annMessageInput').value = ann.message || '';
        $('annBtnTextInput').value = ann.button_text || 'Tamam';
        $('annBtnUrlInput').value = ann.button_url || '';

        $('maintModeToggle').checked = Boolean(ann.maintenance_mode);
        $('maintMessageInput').value = ann.maintenance_message || '';

        $('forceUpdateToggle').checked = Boolean(ann.force_update_enabled);
        $('minVersionInput').value = ann.min_required_version || app.active_version || '1.0.0';
        $('forceUpdateMsgInput').value = ann.force_update_message || '';
        $('storeRedirectUrlInput').value = ann.store_redirect_url || app.store_url || '';

        updateAnnouncementPhonePreview();
    }

    function updateAnnouncementPhonePreview() {
        const isMaint = $('maintModeToggle').checked;
        const isForce = $('forceUpdateToggle').checked;
        const isAnn = $('annEnabledToggle').checked;

        const badgeEl = $('previewPopupBadge');
        const titleEl = $('previewPopupTitle');
        const msgEl = $('previewPopupMsg');
        const btnEl = $('previewPopupBtn');

        if (isMaint) {
            badgeEl.textContent = '🛠️ BAKIM MODU AKTİF';
            badgeEl.style.background = 'linear-gradient(90deg, #f43f5e, #e11d48)';
            titleEl.textContent = 'Sunucu Bakım Çalışması';
            msgEl.textContent = $('maintMessageInput').value || 'Kısa süreli bakım yapılmaktadır.';
            btnEl.textContent = 'Tekrar Dene';
            btnEl.style.background = 'linear-gradient(180deg, #f43f5e, #be123c)';
        } else if (isForce) {
            badgeEl.textContent = `🚀 ZORUNLU GÜNCELLEME (Min v${$('minVersionInput').value || '1.0.0'})`;
            badgeEl.style.background = 'linear-gradient(90deg, #f59e0b, #ea580c)';
            titleEl.textContent = 'Yeni Sürüm Gerekli!';
            msgEl.textContent = $('forceUpdateMsgInput').value || 'Lütfen Google Play üzerinden güncelleyin.';
            btnEl.textContent = 'Google Play\'de Güncelle';
            btnEl.style.background = 'linear-gradient(180deg, #22c55e, #15803d)';
        } else if (isAnn) {
            badgeEl.textContent = '📣 OYUN İÇİ DUYURU';
            badgeEl.style.background = 'linear-gradient(90deg, #6366f1, #8b5cf6)';
            titleEl.textContent = $('annTitleInput').value || 'Yeni Duyuru';
            msgEl.textContent = $('annMessageInput').value || '';
            btnEl.textContent = $('annBtnTextInput').value || 'Tamam';
            btnEl.style.background = 'linear-gradient(180deg, #6366f1, #4338ca)';
        } else {
            badgeEl.textContent = '✅ NORMAL AKIŞ (AÇILIR PENCERE YOK)';
            badgeEl.style.background = 'rgba(16, 185, 129, 0.25)';
            titleEl.textContent = 'Oyuncular Doğrudan Oyuna Girer';
            msgEl.textContent = 'Şu anda aktif bir bakım modu, zorunlu güncelleme veya açılış duyurusu açık değil.';
            btnEl.textContent = 'Oyuna Başla';
            btnEl.style.background = 'linear-gradient(180deg, #334155, #1e293b)';
        }
    }

    async function saveAnnouncementsSettings(e) {
        if (e) e.preventDefault();
        const app = getSelectedApp();
        if (!app) return;

        const payload = {
            app_id: app.id,
            announcement_enabled: $('annEnabledToggle').checked,
            announcement_id: $('annIdInput').value.trim() || 'duyuru_v1',
            title: $('annTitleInput').value.trim(),
            message: $('annMessageInput').value.trim(),
            button_text: $('annBtnTextInput').value.trim() || 'Tamam',
            button_url: $('annBtnUrlInput').value.trim(),
            maintenance_mode: $('maintModeToggle').checked,
            maintenance_message: $('maintMessageInput').value.trim(),
            force_update_enabled: $('forceUpdateToggle').checked,
            min_required_version: $('minVersionInput').value.trim() || '1.0.0',
            force_update_message: $('forceUpdateMsgInput').value.trim(),
            store_redirect_url: $('storeRedirectUrlInput').value.trim(),
            updated_at: new Date().toISOString()
        };

        try {
            if (state.mode === 'cloud') {
                await window.SupabaseCloud.upsertByAppId('announcements', payload);
            }
            state.db.announcements[app.id] = payload;
            if (state.mode === 'local') await persistLocalDb();
            renderAppSelectorAndHeader();
            updateAnnouncementPhonePreview();
            showToast(`"${app.name}" duyuru, bakım ve sürüm ayarları kaydedildi!`);
        } catch (err) {
            showToast(err.message || 'Duyuru ayarları kaydedilemedi.', 'error');
        }
    }

    // -------------------------------------------------------------------------
    // SEKME 5: ÇOKLU UYGULAMA YÖNETİMİ & UNITY BAĞLANTI BİLGİLERİ
    // -------------------------------------------------------------------------
    function renderAppsManagementTab() {
        const tbody = $('appsListTbody');
        tbody.innerHTML = state.db.apps.map((a) => {
            const isSel = a.id === state.selectedAppId;
            return `
                <tr>
                    <td>
                        <div style="display:flex; align-items:center; gap:10px;">
                            ${renderAppIconHtml(a, 'app-table-icon')}
                            <div>
                                <strong>${escapeHtml(a.name)}</strong>
                                ${isSel ? '<span class="badge badge-emerald" style="margin-left:6px;">Seçili</span>' : ''}
                                <div style="font-size:0.77rem; color:var(--text-muted);">${escapeHtml(a.package_name)}</div>
                            </div>
                        </div>
                    </td>
                    <td><span class="badge badge-accent">${escapeHtml(a.platform)}</span></td>
                    <td><code>v${escapeHtml(a.active_version)}</code></td>
                    <td>
                        <div style="display:flex; align-items:center; gap:6px;">
                            <code>${escapeHtml(a.app_key)}</code>
                            <button type="button" class="btn btn-secondary btn-sm btn-copy-key" data-key="${escapeHtml(a.app_key)}">Kopyala</button>
                        </div>
                    </td>
                    <td>
                        <div style="display:flex; gap:6px; flex-wrap:wrap;">
                            <button type="button" class="btn btn-primary btn-sm btn-select-app" data-id="${escapeHtml(a.id)}">Yönet</button>
                            <button type="button" class="btn btn-secondary btn-sm btn-regen-key" data-id="${escapeHtml(a.id)}" title="Yeni API Anahtarı Üret">Anahtar Yenile</button>
                            ${state.db.apps.length > 1 ? `<button type="button" class="btn btn-danger btn-sm btn-delete-app" data-id="${escapeHtml(a.id)}">Sil</button>` : ''}
                        </div>
                    </td>
                </tr>
            `;
        }).join('');

        tbody.querySelectorAll('.btn-copy-key').forEach((btn) => {
            btn.addEventListener('click', () => copyText(btn.getAttribute('data-key'), 'App Key panoya kopyalandı!'));
        });
        tbody.querySelectorAll('.btn-select-app').forEach((btn) => {
            btn.addEventListener('click', () => {
                onAppSelectionChange(btn.getAttribute('data-id'));
                switchTab('analytics');
            });
        });
        tbody.querySelectorAll('.btn-regen-key').forEach((btn) => {
            btn.addEventListener('click', () => regenerateAppKey(btn.getAttribute('data-id')));
        });
        tbody.querySelectorAll('.btn-delete-app').forEach((btn) => {
            btn.addEventListener('click', () => deleteAppById(btn.getAttribute('data-id')));
        });

        // Seçili uygulama için Unity Inspector bilgi kartını doldur
        const app = getSelectedApp();
        const cloudCfg = getCloudConfig();
        const apiUrl = (cloudCfg && cloudCfg.projectUrl)
            ? cloudCfg.projectUrl
            : (isLocalNodeHost() ? window.location.origin : 'https://wfiunrqoyjehtuinynta.supabase.co');
        const anonHint = (state.mode === 'cloud' && cloudCfg.apiKey)
            ? cloudCfg.apiKey
            : '(Yerel testte boş bırakılabilir; Supabase modunda Project Anon Key girilir)';

        $('sdkInspectorUrl').value = apiUrl;
        $('sdkInspectorAppKey').value = app ? app.app_key : '';
        $('sdkInspectorAnonKey').value = anonHint;
    }

    function openNewAppModal() {
        $('newAppName').value = '';
        $('newAppPackage').value = '';
        $('newAppPlatform').value = 'Android';
        $('newAppVersion').value = '1.0.0';
        $('newAppEmoji').value = '🎮';
        $('newAppStoreUrl').value = '';
        $('newAppKeyPreview').value = window.PanelDefaults.generateAppKey('game');
        $('newAppModal').classList.remove('hidden');
    }

    function closeNewAppModal() {
        $('newAppModal').classList.add('hidden');
    }

    async function handleCreateNewApp(e) {
        e.preventDefault();
        const name = $('newAppName').value.trim();
        const pkg = $('newAppPackage').value.trim();
        const platform = $('newAppPlatform').value;
        const active_version = $('newAppVersion').value.trim() || '1.0.0';
        const icon_emoji = $('newAppEmoji').value || '🎮';
        const store_url = $('newAppStoreUrl').value.trim() || `https://play.google.com/store/apps/details?id=${pkg}`;
        const app_key = $('newAppKeyPreview').value.trim() || window.PanelDefaults.generateAppKey(name);

        if (!name || !pkg) {
            showToast('Lütfen uygulama adı ve paket adını doldurun.', 'error');
            return;
        }

        try {
            if (state.mode === 'cloud') {
                const createdApp = await window.SupabaseCloud.createApp({
                    name, package_name: pkg, platform, active_version, app_key, store_url, icon_emoji
                });
                state.db = await window.SupabaseCloud.fetchAllDashboardData();
                state.selectedAppId = createdApp.id;
            } else {
                const bundle = window.PanelDefaults.createDefaultAppBundle({
                    name, package_name: pkg, platform, active_version, app_key, store_url, icon_emoji
                });
                state.db.apps.push(bundle.app);
                state.db.ad_settings[bundle.app.id] = bundle.ad_settings;
                state.db.remote_configs[bundle.app.id] = bundle.remote_config;
                state.db.announcements[bundle.app.id] = bundle.announcement;
                state.selectedAppId = bundle.app.id;
                await persistLocalDb();
            }

            localStorage.setItem(STORAGE_KEYS.SELECTED_APP, state.selectedAppId);
            closeNewAppModal();
            renderAppSelectorAndHeader();
            renderActiveTabContent();
            showToast(`"${name}" başarıyla eklendi ve benzersiz App Key üretildi!`);
        } catch (err) {
            showToast(err.message || 'Yeni uygulama eklenemedi.', 'error');
        }
    }

    async function regenerateAppKey(appId) {
        const app = getSelectedApp(appId);
        if (!app) return;
        if (!window.confirm(`"${app.name}" için yeni bir App Key üretmek istediğinize emin misiniz? Eski anahtarı kullanan oyun derlemeleri yeni anahtarla güncellenmelidir.`)) {
            return;
        }
        const nextKey = window.PanelDefaults.generateAppKey(app.name);
        try {
            if (state.mode === 'cloud') {
                await window.SupabaseCloud.updateApp(appId, { app_key: nextKey });
            }
            app.app_key = nextKey;
            if (state.mode === 'local') await persistLocalDb();
            renderAppSelectorAndHeader();
            renderAppsManagementTab();
            showToast(`"${app.name}" için yeni App Key üretildi.`);
        } catch (err) {
            showToast(err.message || 'App Key yenilenemedi.', 'error');
        }
    }

    async function deleteAppById(appId) {
        if (state.db.apps.length <= 1) {
            showToast('Panelde en az 1 uygulama bulunmalıdır.', 'error');
            return;
        }
        const app = getSelectedApp(appId);
        if (!app) return;
        if (!window.confirm(`"${app.name}" uygulamasını ve tüm ayarlarını silmek istediğinize emin misiniz?`)) return;

        try {
            if (state.mode === 'cloud') {
                await window.SupabaseCloud.deleteApp(appId);
            }
            state.db.apps = state.db.apps.filter((a) => a.id !== appId);
            delete state.db.ad_settings[appId];
            delete state.db.remote_configs[appId];
            delete state.db.announcements[appId];
            state.db.analytics_events = state.db.analytics_events.filter((e) => e.app_id !== appId);

            if (state.mode === 'local') await persistLocalDb();
            ensureSelectedApp();
            renderAppSelectorAndHeader();
            renderAppsManagementTab();
            showToast(`"${app.name}" silindi.`, 'info');
        } catch (err) {
            showToast(err.message || 'Uygulama silinemedi.', 'error');
        }
    }

    // -------------------------------------------------------------------------
    // SEKME 6: BULUT VERİTABANI (SUPABASE) & YÖNETİCİ AYARLARI
    // -------------------------------------------------------------------------
    function populateSettingsTabInputs() {
        const cfg = getCloudConfig();
        $('supabaseUrlInput').value = cfg.projectUrl || '';
        $('supabaseKeyInput').value = cfg.apiKey || '';
        $('supabaseKeyTypeSelect').value = cfg.useServiceKey ? 'service' : 'anon';

        const creds = getLocalAdminCreds();
        $('localAdminEmailInput').value = creds.email;
        $('localAdminPassInput').value = '';
    }

    async function connectSupabaseFromSettings(e) {
        if (e) e.preventDefault();
        const projectUrl = $('supabaseUrlInput').value.trim().replace(/\/+$/, '');
        const apiKey = $('supabaseKeyInput').value.trim();
        const useServiceKey = $('supabaseKeyTypeSelect').value === 'service';
        const adminEmail = ($('supabaseAdminEmail').value || '').trim();
        const adminPass = $('supabaseAdminPass').value || '';

        if (!projectUrl || !apiKey) {
            showToast('Lütfen Supabase Project URL ve Key alanlarını girin.', 'error');
            return;
        }

        const btn = $('btnConnectSupabase');
        btn.disabled = true;
        btn.textContent = 'Supabase Bağlantısı Kuruluyor...';

        try {
            window.SupabaseCloud.configure(projectUrl, apiKey, '');
            let accessToken = '';

            if (!useServiceKey && adminEmail && adminPass) {
                const auth = await window.SupabaseCloud.signInWithPassword(adminEmail, adminPass);
                accessToken = auth.access_token || '';
            }

            await window.SupabaseCloud.testConnection();
            const cloudData = await window.SupabaseCloud.fetchAllDashboardData();

            saveCloudConfig({
                enabled: true,
                projectUrl,
                apiKey,
                useServiceKey
            });

            state.mode = 'cloud';
            state.session = {
                email: adminEmail || (state.session ? state.session.email : 'admin@supabase'),
                mode: 'cloud',
                accessToken,
                loginAt: new Date().toISOString()
            };
            localStorage.setItem(STORAGE_KEYS.SESSION, JSON.stringify(state.session));

            state.db = cloudData;
            ensureSelectedApp();
            updateModeBadges();
            renderAppSelectorAndHeader();
            renderActiveTabContent();
            showToast('Canlı Supabase bulut veritabanına başarıyla bağlanıldı!');
        } catch (err) {
            showToast(err.message || 'Supabase bağlantısı kurulamadı.', 'error');
        } finally {
            btn.disabled = false;
            btn.textContent = 'Bağlantıyı Test Et & Canlı Buluta Geç';
        }
    }

    async function switchBackToLocalMode() {
        const cfg = getCloudConfig();
        cfg.enabled = false;
        saveCloudConfig(cfg);
        state.mode = 'local';
        await loadLocalDatabase();
        ensureSelectedApp();
        updateModeBadges();
        renderAppSelectorAndHeader();
        renderActiveTabContent();
        showToast('Yerel Önizleme Moduna geçildi.', 'info');
    }

    function saveLocalAdminCredentials(e) {
        e.preventDefault();
        const email = $('localAdminEmailInput').value.trim();
        const password = $('localAdminPassInput').value;
        if (!email || password.length < 6) {
            showToast('Geçerli bir e-posta ve en az 6 karakterli yeni şifre girin.', 'error');
            return;
        }
        localStorage.setItem(STORAGE_KEYS.LOCAL_ADMIN, JSON.stringify({ email, password }));
        $('localAdminPassInput').value = '';
        if ($('demoEmailCode')) $('demoEmailCode').textContent = email;
        if ($('demoPassCode')) $('demoPassCode').textContent = password;
        showToast('Yerel yönetici giriş bilgileri güncellendi!');
    }

    function exportBackupJson() {
        const blob = new Blob([JSON.stringify(state.db, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `UygulamaYonetimPaneli_Yedek_${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
        showToast('Panel yedek dosyası indirildi.');
    }

    // -------------------------------------------------------------------------
    // Olay Dinleyicileri (Event Listeners) & Başlatma
    // -------------------------------------------------------------------------
    function bindEvents() {
        // Tema değiştirme
        $('themeToggleLogin').addEventListener('click', toggleTheme);
        $('themeToggleTop').addEventListener('click', toggleTheme);

        // Giriş ekranı
        $('loginForm').addEventListener('submit', handleLoginSubmit);
        $('btnTogglePass').addEventListener('click', () => {
            const inp = $('loginPassword');
            const isPass = inp.type === 'password';
            inp.type = isPass ? 'text' : 'password';
            $('btnTogglePass').textContent = isPass ? 'Gizle' : 'Göster';
        });
        $('btnFillDemoCreds').addEventListener('click', () => {
            const creds = getLocalAdminCreds();
            $('loginEmail').value = creds.email;
            $('loginPassword').value = creds.password;
        });
        const quickLocalBtn = $('btnQuickLocalFallback');
        if (quickLocalBtn) {
            quickLocalBtn.addEventListener('click', () => {
                const cfg = getCloudConfig();
                cfg.enabled = false;
                saveCloudConfig(cfg);
                state.mode = 'local';
                updateModeBadges();
                const creds = getLocalAdminCreds();
                $('loginEmail').value = creds.email;
                $('loginPassword').value = '';
                $('loginError').classList.add('hidden');
                showToast('Yerel önizleme moduna geçildi. Otomatik Doldur ile giriş yapabilirsiniz.', 'info');
            });
        }

        // Çıkış Yap butonu
        $('btnLogoutTop').addEventListener('click', handleLogout);

        // Mobil menü
        $('mobileMenuBtn').addEventListener('click', () => {
            $('sidebar').classList.toggle('open');
            $('sidebarOverlay').classList.toggle('open');
        });
        $('sidebarOverlay').addEventListener('click', () => {
            $('sidebar').classList.remove('open');
            $('sidebarOverlay').classList.remove('open');
        });

        // Sol menü sekmeleri
        document.querySelectorAll('.nav-btn[data-tab]').forEach((btn) => {
            btn.addEventListener('click', () => switchTab(btn.getAttribute('data-tab')));
        });

        // Üst menü uygulama seçimi & Yeni Uygulama modalı
        $('topAppSelect').addEventListener('change', (e) => onAppSelectionChange(e.target.value));
        $('btnOpenNewAppTop').addEventListener('click', openNewAppModal);
        $('btnOpenNewAppTab').addEventListener('click', openNewAppModal);
        $('btnCloseNewAppModal').addEventListener('click', closeNewAppModal);
        $('btnCancelNewApp').addEventListener('click', closeNewAppModal);
        $('newAppName').addEventListener('input', (e) => {
            $('newAppKeyPreview').value = window.PanelDefaults.generateAppKey(e.target.value || 'game');
        });
        $('newAppForm').addEventListener('submit', handleCreateNewApp);

        // Bağlam çubuğu hızlı kopyalama
        $('btnCopyCtxKey').addEventListener('click', () => {
            const app = getSelectedApp();
            if (app) copyText(app.app_key, 'App Key panoya kopyalandı!');
        });

        // Canlı İstatistik
        $('btnSimulateEvent').addEventListener('click', simulateLiveTelemetryEvent);

        // Reklam & Gelir (3 Kademeli Ban Korumalı Mod)
        $('adsForm').addEventListener('submit', saveAdsSettings);
        $('btnFillTestAdmob').addEventListener('click', fillGoogleTestAdIds);
        document.querySelectorAll('input[name="adModeRadio"]').forEach((radio) => {
            radio.addEventListener('change', () => {
                updateAdModeUI();
                updateVipLivePreview();
            });
        });
        ['admobInterstitialId', 'admobRewardedId'].forEach((id) => {
            $(id).addEventListener('input', updateAdModeUI);
        });
        ['adsInterstitialEvery', 'vipPriceInput', 'vipBonusCoinsInput', 'vipCampaignTagInput'].forEach((id) => {
            $(id).addEventListener('input', updateVipLivePreview);
            $(id).addEventListener('change', updateVipLivePreview);
        });

        // Oyun Ayarları (Remote Config)
        $('remoteConfigForm').addEventListener('submit', saveRemoteConfig);
        $('btnAddKvRow').addEventListener('click', () => {
            state.kvRows.push({ key: 'yeni_ayar', type: 'string', value: 'aktif' });
            renderKvRows();
            syncRawJsonFromKv();
        });
        $('rcCustomJson').addEventListener('input', syncKvFromRawJson);

        // Duyuru & Zorunlu Güncelleme
        $('announcementsForm').addEventListener('submit', saveAnnouncementsSettings);
        [
            'annEnabledToggle', 'annTitleInput', 'annMessageInput', 'annBtnTextInput',
            'maintModeToggle', 'maintMessageInput', 'forceUpdateToggle', 'minVersionInput', 'forceUpdateMsgInput'
        ].forEach((id) => {
            $(id).addEventListener('input', updateAnnouncementPhonePreview);
            $(id).addEventListener('change', updateAnnouncementPhonePreview);
        });

        // Unity Inspector Kopyalama butonları
        $('btnCopySdkUrl').addEventListener('click', () => copyText($('sdkInspectorUrl').value, 'Panel API URL kopyalandı!'));
        $('btnCopySdkAppKey').addEventListener('click', () => copyText($('sdkInspectorAppKey').value, 'App Key kopyalandı!'));

        // Ayarlar & Supabase
        $('supabaseSettingsForm').addEventListener('submit', connectSupabaseFromSettings);
        $('btnSwitchLocalMode').addEventListener('click', switchBackToLocalMode);
        $('localAdminForm').addEventListener('submit', saveLocalAdminCredentials);
        $('btnExportBackup').addEventListener('click', exportBackupJson);
    }

    document.addEventListener('DOMContentLoaded', async () => {
        applyTheme(state.theme);
        bindEvents();
        await restoreSessionOnBoot();
    });
})(window, document);
