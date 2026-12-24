/**
 * Uygulama Yönetim Paneli — Doğrudan Supabase Bulut İstemcisi (Zero-CDN Dependency)
 * Hem Anon Key + Admin Giriş Oturumu (JWT) hem de Service Role Key ile canlı çalışır.
 */
(function (window) {
    class SupabaseCloudAdapter {
        constructor() {
            this.projectUrl = '';
            this.apiKey = '';
            this.accessToken = '';
        }

        configure(projectUrl, apiKey, accessToken) {
            this.projectUrl = (projectUrl || '').trim().replace(/\/+$/, '');
            this.apiKey = (apiKey || '').trim();
            if (typeof accessToken === 'string') {
                this.accessToken = accessToken;
            }
        }

        isConfigured() {
            return Boolean(this.projectUrl && this.apiKey);
        }

        headers(extra) {
            const headers = Object.assign({
                'Content-Type': 'application/json',
                'apikey': this.apiKey
            }, extra || {});
            // Yeni sb_publishable_... anahtarları JWT değildir; Authorization Bearer yalnızca
            // oturum access_token'ı veya klasik eyJ... JWT anahtarı varsa gönderilmelidir.
            if (this.accessToken) {
                headers['Authorization'] = `Bearer ${this.accessToken}`;
            } else if (this.apiKey && this.apiKey.startsWith('eyJ')) {
                headers['Authorization'] = `Bearer ${this.apiKey}`;
            }
            return headers;
        }

        async signInWithPassword(email, password) {
            const res = await fetch(`${this.projectUrl}/auth/v1/token?grant_type=password`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'apikey': this.apiKey
                },
                body: JSON.stringify({ email, password })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                throw new Error(data.error_description || data.msg || data.message || 'Supabase yönetici girişi başarısız oldu.');
            }
            this.accessToken = data.access_token || '';
            return data;
        }

        async signOut() {
            if (!this.isConfigured() || !this.accessToken) return;
            try {
                await fetch(`${this.projectUrl}/auth/v1/logout`, {
                    method: 'POST',
                    headers: this.headers()
                });
            } catch (_) {
                // Ağ kesintisinde yerel oturum yine temizlenir
            }
            this.accessToken = '';
        }

        async testConnection() {
            if (!this.isConfigured()) {
                throw new Error('Lütfen Supabase Project URL ve Anon / Service Key alanlarını doldurun.');
            }
            const res = await fetch(`${this.projectUrl}/rest/v1/apps?select=id,name&limit=5`, {
                method: 'GET',
                headers: this.headers()
            });
            if (!res.ok) {
                const err = await res.json().catch(() => ({}));
                if (res.status === 404 || err.code === 'PGRST205') {
                    throw new Error('Supabase projesine ulaşıldı ancak tablolar henüz kurulmamış (PGRST205). Lütfen panodaki supabase_schema.sql metnini Supabase SQL Editor ekranında yapıştırıp Run butonuna basın.');
                }
                throw new Error(err.message || `Supabase bağlantı hatası (HTTP ${res.status}). supabase_schema.sql çalıştırıldığından emin olun.`);
            }
            return await res.json();
        }

        async fetchAllDashboardData() {
            const [appsRes, adsRes, cfgRes, annRes, evtRes] = await Promise.all([
                fetch(`${this.projectUrl}/rest/v1/apps?select=*&order=created_at.asc`, { headers: this.headers() }),
                fetch(`${this.projectUrl}/rest/v1/ad_settings?select=*`, { headers: this.headers() }),
                fetch(`${this.projectUrl}/rest/v1/remote_configs?select=*`, { headers: this.headers() }),
                fetch(`${this.projectUrl}/rest/v1/announcements?select=*`, { headers: this.headers() }),
                fetch(`${this.projectUrl}/rest/v1/analytics_events?select=*&order=created_at.desc&limit=1500`, { headers: this.headers() })
            ]);

            if (!appsRes.ok) {
                const err = await appsRes.json().catch(() => ({}));
                throw new Error(err.message || 'Supabase tabloları okunamadı. Önce supabase_schema.sql dosyasını çalıştırın.');
            }

            const apps = await appsRes.json();
            const adsArr = adsRes.ok ? await adsRes.json() : [];
            const cfgArr = cfgRes.ok ? await cfgRes.json() : [];
            const annArr = annRes.ok ? await annRes.json() : [];
            const events = evtRes.ok ? await evtRes.json() : [];

            const ad_settings = {};
            adsArr.forEach((r) => { ad_settings[r.app_id] = r; });

            const remote_configs = {};
            cfgArr.forEach((r) => { remote_configs[r.app_id] = r; });

            const announcements = {};
            annArr.forEach((r) => { announcements[r.app_id] = r; });

            return { apps, ad_settings, remote_configs, announcements, analytics_events: events };
        }

        async createApp(appPayload) {
            const res = await fetch(`${this.projectUrl}/rest/v1/apps`, {
                method: 'POST',
                headers: this.headers({ 'Prefer': 'return=representation' }),
                body: JSON.stringify({
                    name: appPayload.name,
                    package_name: appPayload.package_name,
                    platform: appPayload.platform,
                    active_version: appPayload.active_version,
                    app_key: appPayload.app_key,
                    store_url: appPayload.store_url,
                    icon_emoji: appPayload.icon_emoji,
                    accent_color: appPayload.accent_color || '#6366f1',
                    is_active: true
                })
            });
            const data = await res.json().catch(() => ([]));
            if (!res.ok) throw new Error(data.message || 'Uygulama Supabase üzerinde oluşturulamadı.');
            return Array.isArray(data) ? data[0] : data;
        }

        async updateApp(appId, patch) {
            const res = await fetch(`${this.projectUrl}/rest/v1/apps?id=eq.${encodeURIComponent(appId)}`, {
                method: 'PATCH',
                headers: this.headers({ 'Prefer': 'return=representation' }),
                body: JSON.stringify(patch)
            });
            const data = await res.json().catch(() => ([]));
            if (!res.ok) throw new Error(data.message || 'Uygulama güncellenemedi.');
            return Array.isArray(data) ? data[0] : data;
        }

        async deleteApp(appId) {
            const res = await fetch(`${this.projectUrl}/rest/v1/apps?id=eq.${encodeURIComponent(appId)}`, {
                method: 'DELETE',
                headers: this.headers()
            });
            if (!res.ok) {
                const data = await res.json().catch(() => ({}));
                throw new Error(data.message || 'Uygulama silinemedi.');
            }
        }

        async upsertByAppId(table, payload) {
            const clean = Object.assign({}, payload);
            delete clean.id;
            const res = await fetch(`${this.projectUrl}/rest/v1/${table}?on_conflict=app_id`, {
                method: 'POST',
                headers: this.headers({ 'Prefer': 'resolution=merge-duplicates,return=representation' }),
                body: JSON.stringify(clean)
            });
            const data = await res.json().catch(() => ([]));
            if (!res.ok) throw new Error(data.message || `${table} kaydedilemedi.`);
            return Array.isArray(data) ? data[0] : data;
        }

        async insertEvent(eventPayload) {
            const clean = Object.assign({}, eventPayload);
            delete clean.id;
            const res = await fetch(`${this.projectUrl}/rest/v1/analytics_events`, {
                method: 'POST',
                headers: this.headers({ 'Prefer': 'return=representation' }),
                body: JSON.stringify(clean)
            });
            const data = await res.json().catch(() => ([]));
            if (!res.ok) throw new Error(data.message || 'İstatistik olayı yazılamadı.');
            return Array.isArray(data) ? data[0] : data;
        }
    }

    window.SupabaseCloud = new SupabaseCloudAdapter();
})(window);
