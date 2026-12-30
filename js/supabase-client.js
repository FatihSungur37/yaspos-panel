/**
 * Uygulama Yönetim Paneli — Supabase Bulut İstemcisi (harici kütüphane yok)
 * Giriş: Supabase yönetici hesabı (e-posta + şifre). Oturum süresi dolmadan kendiliğinden yenilenir.
 */
(function (window) {
    const TIMEOUT_MS = 20000;
    const REFRESH_EARLY_MS = 90 * 1000;
    const EVENT_PAGE = 1000;
    const EVENT_MAX = 10000;

    class PanelError extends Error {
        constructor(message, code) {
            super(message);
            this.code = code || '';
        }
    }

    /** Sunucudan gelen İngilizce hataları anlaşılır Türkçeye çevirir. */
    function toPanelError(status, data, fallback) {
        const raw = String((data && (data.error_description || data.msg || data.message)) || '');
        const code = String((data && (data.code || data.error_code)) || '');
        if (/invalid login credentials/i.test(raw)) return new PanelError('E-posta veya şifre hatalı.', 'LOGIN');
        if (/email not confirmed/i.test(raw)) return new PanelError('Bu hesabın e-postası onaylanmamış. Supabase > Authentication > Users bölümünden onaylayın.', 'LOGIN');
        if (/invalid api key/i.test(raw)) return new PanelError('Supabase anahtarı geçersiz.', 'KEY');
        if (/jwt|token/i.test(raw) && status === 401) return new PanelError('Oturum süreniz doldu. Lütfen yeniden giriş yapın.', 'SESSION');
        if (code === 'PGRST205' || /schema cache/i.test(raw) && /table/i.test(raw)) return new PanelError('Supabase projesine ulaşıldı ama tablolar kurulu değil. supabase_schema.sql dosyasını SQL Editor\'de çalıştırın.', 'TABLES');
        if (code === '23505') return new PanelError(/app_key/.test(raw) ? 'Bu App Key zaten kullanılıyor. Uygulama az önce eklenmiş olabilir, listeyi kontrol edin.' : 'Bu kayıt zaten var.', 'DUPLICATE');
        if (code === '23503') return new PanelError('Bu uygulama artık kayıtlı değil. Sayfayı yenileyin.', 'GONE');
        if (code === '23514' || code === '22003') return new PanelError('Girilen değerlerden biri izin verilen aralığın dışında.', 'RANGE');
        if (status === 401 || status === 403 || code === '42501') return new PanelError('Bu hesabın bu işlem için yetkisi yok.', 'FORBIDDEN');
        if (status === 429) return new PanelError('Çok fazla deneme yapıldı. Biraz bekleyip yeniden deneyin.', 'BUSY');
        if (status >= 500) return new PanelError(`Sunucu şu an yanıt vermiyor (${status}). Biraz sonra yeniden deneyin.`, 'SERVER');
        return new PanelError(`${fallback || 'İşlem yapılamadı.'}${raw ? ` (${raw})` : ''}`, code);
    }

    async function timedFetch(url, options) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
        try {
            return await fetch(url, Object.assign({ cache: 'no-store', signal: ctrl.signal }, options));
        } catch (_) {
            throw new PanelError('Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edin.', 'NETWORK');
        } finally {
            clearTimeout(timer);
        }
    }

    const readJson = (res) => res.json().catch(() => null);

    class SupabaseCloudAdapter {
        constructor() {
            this.projectUrl = '';
            this.apiKey = '';
            this.session = null;            // { accessToken, refreshToken, expiresAt }
            this.onSessionChanged = null;   // yenilenen oturumu saklamak için
            this.readStoredSession = null;  // başka sekmenin yenilediği oturumu almak için
            this._refreshing = null;
        }

        configure(projectUrl, apiKey, session) {
            this.projectUrl = (projectUrl || '').trim().replace(/\/+$/, '');
            this.apiKey = (apiKey || '').trim();
            this.session = session && session.accessToken ? session : null;
        }

        isConfigured() {
            return Boolean(this.projectUrl && this.apiKey);
        }

        headers(extra) {
            const headers = Object.assign({ 'Content-Type': 'application/json', 'apikey': this.apiKey }, extra || {});
            if (this.session) headers['Authorization'] = `Bearer ${this.session.accessToken}`;
            return headers;
        }

        _adoptSession(data) {
            this.session = {
                accessToken: data.access_token,
                refreshToken: data.refresh_token || '',
                expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000
            };
            if (this.onSessionChanged) this.onSessionChanged(this.session);
            return this.session;
        }

        async signInWithPassword(email, password) {
            const res = await timedFetch(`${this.projectUrl}/auth/v1/token?grant_type=password`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'apikey': this.apiKey },
                body: JSON.stringify({ email, password })
            });
            const data = await readJson(res);
            if (!res.ok || !data || !data.access_token) throw toPanelError(res.status, data, 'Giriş yapılamadı.');
            return this._adoptSession(data);
        }

        async signOut() {
            if (!this.isConfigured() || !this.session) return;
            try {
                // yalnızca bu cihazdaki oturum kapanır; telefondaki oturum açık kalır
                await timedFetch(`${this.projectUrl}/auth/v1/logout?scope=local`, { method: 'POST', headers: this.headers() });
            } catch (_) {
                // Ağ kesintisinde yerel oturum yine temizlenir
            }
            this.session = null;
        }

        /** Oturumu yeniler. Aynı anda tek istek gider; başka sekme yenilediyse onunki kullanılır. */
        async refreshSession(rejectedToken) {
            if (!this._refreshing) {
                const work = () => this._refreshOnce(rejectedToken);
                const locks = window.navigator && window.navigator.locks;
                this._refreshing = (locks ? locks.request('uyp_oturum_yenile', work) : work()).finally(() => { this._refreshing = null; });
            }
            return this._refreshing;
        }

        async _refreshOnce(rejectedToken) {
            const stored = this.readStoredSession ? this.readStoredSession() : null;
            if (stored && stored.accessToken && stored.accessToken !== rejectedToken && stored.expiresAt - Date.now() > REFRESH_EARLY_MS) {
                this.session = stored;
                return;
            }
            const refreshToken = (stored && stored.refreshToken) || (this.session && this.session.refreshToken);
            if (!refreshToken) throw new PanelError('Oturum süreniz doldu. Lütfen yeniden giriş yapın.', 'SESSION');
            const res = await timedFetch(`${this.projectUrl}/auth/v1/token?grant_type=refresh_token`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'apikey': this.apiKey },
                body: JSON.stringify({ refresh_token: refreshToken })
            });
            const data = await readJson(res);
            if (res.ok && data && data.access_token) {
                this._adoptSession(data);
                return;
            }
            if (res.status >= 500 || res.status === 429) throw toPanelError(res.status, data);
            throw new PanelError('Oturum süreniz doldu. Lütfen yeniden giriş yapın.', 'SESSION');
        }

        async request(path, options) {
            const opts = options || {};
            const s = this.session;
            if (s && s.refreshToken && s.expiresAt && s.expiresAt - Date.now() < REFRESH_EARLY_MS) await this.refreshSession(s.accessToken);
            const send = () => timedFetch(`${this.projectUrl}/rest/v1/${path}`, {
                method: opts.method || 'GET',
                headers: this.headers(opts.headers),
                body: opts.body === undefined ? undefined : JSON.stringify(opts.body)
            });
            let res = await send();
            if (res.status === 401 && this.session) {
                await this.refreshSession(this.session.accessToken);
                res = await send();
            }
            return res;
        }

        async requestJson(path, options, fallback) {
            const res = await this.request(path, options);
            const data = await readJson(res);
            if (!res.ok) throw toPanelError(res.status, data, fallback);
            return data;
        }

        /** Hesap panel yöneticisi mi? (Veritabanı güncellemesi henüz yapılmadıysa null) */
        async checkAdmin() {
            const res = await this.request('rpc/is_panel_admin', { method: 'POST', body: {} });
            if (res.status === 404) return null;
            const data = await readJson(res);
            if (!res.ok) throw toPanelError(res.status, data);
            return data === true;
        }

        /** Ayar tablolarının hepsi okunamazsa hata verir: eksik ayarın yerine varsayılan konulmaz. */
        async fetchAllDashboardData() {
            const isAdmin = await this.checkAdmin();
            if (isAdmin === false) throw new PanelError('Bu hesabın panelde yönetici yetkisi yok.', 'FORBIDDEN');

            const [apps, adsArr, cfgArr, annArr] = await Promise.all([
                this.requestJson('apps?select=*&order=created_at.asc'),
                this.requestJson('ad_settings?select=*'),
                this.requestJson('remote_configs?select=*'),
                this.requestJson('announcements?select=*')
            ]);
            if (![apps, adsArr, cfgArr, annArr].every(Array.isArray)) {
                throw new PanelError('Ayarlar okunamadı. Sayfayı yenileyip yeniden deneyin.', 'SERVER');
            }
            const byApp = (rows) => {
                const map = {};
                rows.forEach((r) => { map[r.app_id] = r; });
                return map;
            };
            return {
                apps,
                ad_settings: byApp(adsArr),
                remote_configs: byApp(cfgArr),
                announcements: byApp(annArr),
                analytics_events: []
            };
        }

        /** Hazır istatistik özeti. Veritabanı güncellemesi yapılmadıysa null döner. */
        async fetchStats(appId) {
            const res = await this.request('rpc/panel_stats', { method: 'POST', body: { p_app_id: appId } });
            if (res.status === 404) return null;
            const data = await readJson(res);
            if (!res.ok) throw toPanelError(res.status, data, 'İstatistikler okunamadı.');
            return data;
        }

        /** Yedek yol: bir uygulamanın kayıtlarını sayfa sayfa indirir. */
        async fetchEvents(appId) {
            const events = [];
            let page = [];
            do {
                page = await this.requestJson(`analytics_events?select=*&app_id=eq.${encodeURIComponent(appId)}&order=created_at.desc,id.desc&limit=${EVENT_PAGE}&offset=${events.length}`, null, 'İstatistikler okunamadı.');
                events.push(...page);
            } while (page.length === EVENT_PAGE && events.length < EVENT_MAX);
            return { events, truncated: events.length >= EVENT_MAX };
        }

        async createApp(app) {
            const rows = await this.requestJson('apps', {
                method: 'POST',
                headers: { 'Prefer': 'return=representation' },
                body: {
                    name: app.name,
                    package_name: app.package_name,
                    platform: app.platform,
                    active_version: app.active_version,
                    app_key: app.app_key,
                    store_url: app.store_url,
                    icon_emoji: app.icon_emoji,
                    accent_color: app.accent_color || '#6366f1',
                    is_active: true
                }
            }, 'Uygulama oluşturulamadı.');
            if (!Array.isArray(rows) || !rows[0]) throw new PanelError('Uygulama oluşturulamadı.');
            return rows[0];
        }

        async updateApp(appId, patch) {
            const rows = await this.requestJson(`apps?id=eq.${encodeURIComponent(appId)}`, {
                method: 'PATCH',
                headers: { 'Prefer': 'return=representation' },
                body: patch
            }, 'Uygulama güncellenemedi.');
            if (!Array.isArray(rows) || !rows[0]) throw new PanelError('Bu uygulama artık kayıtlı değil. Sayfayı yenileyin.', 'GONE');
            return rows[0];
        }

        async deleteApp(appId) {
            const rows = await this.requestJson(`apps?id=eq.${encodeURIComponent(appId)}`, {
                method: 'DELETE',
                headers: { 'Prefer': 'return=representation' }
            }, 'Uygulama silinemedi.');
            if (!Array.isArray(rows) || !rows[0]) throw new PanelError('Uygulama silinemedi: kayıt bulunamadı. Sayfayı yenileyin.', 'GONE');
        }

        async readRow(table, appId) {
            const rows = await this.requestJson(`${table}?select=*&app_id=eq.${encodeURIComponent(appId)}`);
            return Array.isArray(rows) && rows[0] ? rows[0] : null;
        }

        /** Yalnızca değişen alanları yazar; başka yerden değiştirilen diğer alanlara dokunmaz. */
        async saveFields(table, appId, changed, fullRow) {
            const rows = await this.requestJson(`${table}?app_id=eq.${encodeURIComponent(appId)}`, {
                method: 'PATCH',
                headers: { 'Prefer': 'return=representation' },
                body: changed
            }, 'Ayarlar kaydedilemedi.');
            if (Array.isArray(rows) && rows[0]) return rows[0];
            const clean = Object.assign({}, fullRow, { app_id: appId });
            delete clean.id;
            const made = await this.requestJson(table, {
                method: 'POST',
                headers: { 'Prefer': 'return=representation' },
                body: clean
            }, 'Ayarlar kaydedilemedi.');
            if (!Array.isArray(made) || !made[0]) throw new PanelError('Ayarlar kaydedilemedi.');
            return made[0];
        }
    }

    window.PanelError = PanelError;
    window.createSupabaseAdapter = () => new SupabaseCloudAdapter();
    window.SupabaseCloud = new SupabaseCloudAdapter();
})(window);
