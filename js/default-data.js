/**
 * Uygulama Yönetim Paneli — Başlangıç / Yerel Önizleme Veri Seti
 * İlk uygulama olarak "Pop & Save" (com.popandsavestudio.poptosave) tam tanımlı gelir.
 */
(function (window) {
    function generateAppKey(prefix) {
        const plain = { 'ç': 'c', 'ğ': 'g', 'ı': 'i', 'ö': 'o', 'ş': 's', 'ü': 'u' };
        const clean = (prefix || 'app').toLocaleLowerCase('tr-TR').replace(/[çğıöşü]/g, (h) => plain[h]).replace(/[^a-z0-9]/g, '').slice(0, 10) || 'app';
        const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
        // sunucuda da (Node) çalıştığı için crypto yoksa Math.random kullanılır
        const secure = typeof crypto !== 'undefined' && crypto.getRandomValues ? crypto.getRandomValues(new Uint32Array(18)) : null;
        let rand = '';
        for (let i = 0; i < 18; i++) {
            rand += chars.charAt(secure ? secure[i] % chars.length : Math.floor(Math.random() * chars.length));
        }
        return `${clean}_live_${rand}`;
    }

    function isoDaysAgo(daysAgo, hourOffset) {
        const d = new Date();
        d.setDate(d.getDate() - daysAgo);
        if (typeof hourOffset === 'number') d.setHours(Math.max(0, Math.min(23, hourOffset)), 15, 0, 0);
        return d.toISOString();
    }

    function buildPopToSaveSeedEvents(appId) {
        const events = [];
        // Son 7 gün için gerçekçi DAU, açılış, reklam ve VIP satın alma olayları
        const dailyPlan = [
            { daysAgo: 6, users: 18, opens: 29, inter: 11, rew: 16, vip: 1 },
            { daysAgo: 5, users: 24, opens: 38, inter: 14, rew: 22, vip: 1 },
            { daysAgo: 4, users: 29, opens: 47, inter: 18, rew: 27, vip: 2 },
            { daysAgo: 3, users: 34, opens: 56, inter: 21, rew: 31, vip: 1 },
            { daysAgo: 2, users: 42, opens: 71, inter: 26, rew: 39, vip: 3 },
            { daysAgo: 1, users: 49, opens: 86, inter: 32, rew: 48, vip: 3 },
            { daysAgo: 0, users: 57, opens: 98, inter: 37, rew: 56, vip: 4 }
        ];

        let idCounter = 1;
        dailyPlan.forEach((day) => {
            for (let o = 0; o < day.opens; o++) {
                const devIdx = (o % day.users) + 1;
                events.push({
                    id: `evt_seed_${idCounter++}`,
                    app_id: appId,
                    event_name: 'app_open',
                    device_id: `oyuncu_tr_${devIdx}`,
                    platform: 'Android',
                    app_version: '4.1.2',
                    level_number: 1 + ((devIdx * 3) % 85),
                    ad_type: null,
                    revenue: 0,
                    created_at: isoDaysAgo(day.daysAgo, 9 + (o % 13))
                });
            }
            for (let i = 0; i < day.inter; i++) {
                events.push({
                    id: `evt_seed_${idCounter++}`,
                    app_id: appId,
                    event_name: 'ad_impression',
                    device_id: `oyuncu_tr_${(i % day.users) + 1}`,
                    platform: 'Android',
                    app_version: '4.1.2',
                    level_number: 21 + ((i * 3) % 60),
                    ad_type: 'interstitial',
                    revenue: 0,
                    created_at: isoDaysAgo(day.daysAgo, 11 + (i % 10))
                });
            }
            for (let r = 0; r < day.rew; r++) {
                events.push({
                    id: `evt_seed_${idCounter++}`,
                    app_id: appId,
                    event_name: 'ad_impression',
                    device_id: `oyuncu_tr_${(r % day.users) + 1}`,
                    platform: 'Android',
                    app_version: '4.1.2',
                    level_number: 8 + ((r * 2) % 75),
                    ad_type: 'rewarded',
                    revenue: 0,
                    created_at: isoDaysAgo(day.daysAgo, 12 + (r % 11))
                });
            }
            for (let v = 0; v < day.vip; v++) {
                events.push({
                    id: `evt_seed_${idCounter++}`,
                    app_id: appId,
                    event_name: 'vip_purchase',
                    device_id: `oyuncu_vip_${day.daysAgo}_${v + 1}`,
                    platform: 'Android',
                    app_version: '4.1.2',
                    level_number: 24 + v * 11,
                    ad_type: null,
                    revenue: 79.99,
                    created_at: isoDaysAgo(day.daysAgo, 18 + (v % 5))
                });
            }
        });

        // En çok zorlanılan bölümler için level_fail & level_complete istatistikleri
        const hotspots = [
            { level: 24, fails: 38, wins: 22, reason: 'thorns' },
            { level: 35, fails: 31, wins: 24, reason: 'bee' },
            { level: 48, fails: 27, wins: 25, reason: 'stuck' },
            { level: 65, fails: 22, wins: 26, reason: 'crate' },
            { level: 80, fails: 19, wins: 28, reason: 'crow' }
        ];

        hotspots.forEach((h) => {
            for (let f = 0; f < h.fails; f++) {
                events.push({
                    id: `evt_seed_${idCounter++}`,
                    app_id: appId,
                    event_name: 'level_fail',
                    device_id: `oyuncu_tr_${(f % 35) + 1}`,
                    platform: 'Android',
                    app_version: '4.1.2',
                    level_number: h.level,
                    ad_type: null,
                    revenue: 0,
                    payload: { reason: h.reason },
                    created_at: isoDaysAgo(f % 5, 14 + (f % 8))
                });
            }
            for (let w = 0; w < h.wins; w++) {
                events.push({
                    id: `evt_seed_${idCounter++}`,
                    app_id: appId,
                    event_name: 'level_complete',
                    device_id: `oyuncu_tr_${(w % 35) + 1}`,
                    platform: 'Android',
                    app_version: '4.1.2',
                    level_number: h.level,
                    ad_type: null,
                    revenue: 0,
                    payload: { stars: 2 + (w % 2) },
                    created_at: isoDaysAgo(w % 5, 15 + (w % 7))
                });
            }
        });

        return events;
    }

    function createDefaultAppBundle(params) {
        const id = params.id || ('app_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7));
        const pkg = params.package_name || 'com.studyo.yeniuygulama';
        const ver = params.active_version || '1.0.0';
        const storeUrl = params.store_url || (params.platform === 'iOS' ? '' : `https://play.google.com/store/apps/details?id=${pkg}`);

        return {
            app: {
                id: id,
                name: params.name || 'Yeni Oyun',
                package_name: pkg,
                platform: params.platform || 'Android',
                active_version: ver,
                app_key: params.app_key || generateAppKey(params.name || 'app'),
                store_url: storeUrl,
                icon_emoji: params.icon_emoji || '🎮',
                accent_color: params.accent_color || '#6366f1',
                is_active: true,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString()
            },
            ad_settings: {
                app_id: id,
                ad_mode: 'test',
                ads_enabled: true,
                interstitial_every_n_levels: 3,
                interstitial_start_level: 20,
                rewarded_enabled: true,
                banner_enabled: false,
                ad_network: 'AdMob',
                admob_app_id: 'ca-app-pub-3940256099942544~3347511713',
                admob_banner_id: 'ca-app-pub-3940256099942544/6300978111',
                admob_interstitial_id: 'ca-app-pub-3940256099942544/1033173712',
                admob_rewarded_id: 'ca-app-pub-3940256099942544/5224354917',
                unity_game_id: '',
                unity_banner_id: 'Banner_Android',
                unity_interstitial_id: 'Interstitial_Android',
                unity_rewarded_id: 'Rewarded_Android',
                vip_product_id: `${pkg}.removeads`,
                vip_price: '₺79,99',
                vip_bonus_coins: 250,
                vip_campaign_tag: 'VIP PAKET',
                updated_at: new Date().toISOString()
            },
            remote_config: {
                app_id: id,
                starting_lives: 5,
                starting_coins: 25,
                level_reward_multiplier: 1.0,
                hint_cost: 45,
                bonus_pin_cost: 60,
                heart_regen_seconds: 120,
                custom_config: {},
                updated_at: new Date().toISOString()
            },
            announcement: {
                app_id: id,
                announcement_enabled: false,
                announcement_id: 'duyuru_v1',
                title: 'Hoş geldiniz!',
                message: 'Yeni etkinlikler ve ödüller aktif edildi. İyi oyunlar!',
                button_text: 'Tamam',
                button_url: '',
                maintenance_mode: false,
                maintenance_message: 'Sunucularımızda kısa süreli bakım çalışması yapılıyor. Lütfen birazdan tekrar deneyin.',
                force_update_enabled: false,
                min_required_version: '1.0.0',
                force_update_message: 'Devam etmek için lütfen mağazadan en güncel sürümü indirin.',
                store_redirect_url: storeUrl,
                updated_at: new Date().toISOString()
            }
        };
    }

    function createInitialDatabase() {
        const popId = 'app_poptosave_default_01';
        return {
            apps: [
                {
                    id: popId,
                    name: 'Pop & Save',
                    package_name: 'com.popandsavestudio.poptosave',
                    platform: 'Android',
                    active_version: '4.1.2',
                    app_key: 'pts_live_popandsave_2026_key9x4m2',
                    store_url: 'https://play.google.com/store/apps/details?id=com.popandsavestudio.poptosave',
                    icon_emoji: '🐱',
                    accent_color: '#6366f1',
                    is_active: true,
                    created_at: new Date().toISOString(),
                    updated_at: new Date().toISOString()
                }
            ],
            ad_settings: {
                [popId]: {
                    app_id: popId,
                    ad_mode: 'test',
                    ads_enabled: true,
                    interstitial_every_n_levels: 3,
                    interstitial_start_level: 20,
                    rewarded_enabled: true,
                    banner_enabled: false,
                    ad_network: 'AdMob',
                    admob_app_id: 'ca-app-pub-2888637265250733~9583493196',
                    admob_banner_id: '',
                    admob_interstitial_id: 'ca-app-pub-2888637265250733/2829373422',
                    admob_rewarded_id: 'ca-app-pub-2888637265250733/5013692796',
                    unity_game_id: '5729401',
                    unity_banner_id: 'Banner_Android',
                    unity_interstitial_id: 'Interstitial_Android',
                    unity_rewarded_id: 'Rewarded_Android',
                    vip_product_id: 'com.popandsave.removeads',
                    vip_price: '₺79,99',
                    vip_bonus_coins: 250,
                    vip_campaign_tag: '%40 İNDİRİM • BAŞLANGIÇ VIP',
                    updated_at: new Date().toISOString()
                }
            },
            remote_configs: {
                [popId]: {
                    app_id: popId,
                    starting_lives: 5,
                    starting_coins: 25,
                    level_reward_multiplier: 1.0,
                    hint_cost: 45,
                    bonus_pin_cost: 60,
                    heart_regen_seconds: 120,
                    custom_config: {
                        daily_wheel_enabled: true,
                        boss_bonus_coins: 25
                    },
                    updated_at: new Date().toISOString()
                }
            },
            announcements: {
                [popId]: {
                    app_id: popId,
                    announcement_enabled: false,
                    announcement_id: 'duyuru_v1',
                    title: 'Pop & Save Yeni Sezon Başladı!',
                    message: '1.000 bulmaca bölümü, günlük şans çarkı ve VIP ayrıcalıkları seni bekliyor. Kediyi kurtarmaya hazır mısın?',
                    button_text: 'Hemen Oyna',
                    button_url: '',
                    maintenance_mode: false,
                    maintenance_message: 'Sunucularımızda kısa süreli planlı bakım çalışması yapılıyor. Lütfen biraz sonra tekrar deneyin.',
                    force_update_enabled: false,
                    min_required_version: '1.0.0',
                    force_update_message: 'Yeni bölümler ve performans iyileştirmeleri için lütfen Google Play üzerinden son sürüme güncelleyin.',
                    store_redirect_url: 'https://play.google.com/store/apps/details?id=com.popandsavestudio.poptosave',
                    updated_at: new Date().toISOString()
                }
            },
            analytics_events: buildPopToSaveSeedEvents(popId)
        };
    }

    const DEFAULT_CLOUD_CONFIG = {
        enabled: true,
        projectUrl: 'https://wfiunrqoyjehtuinynta.supabase.co',
        apiKey: 'sb_publishable_hiEj4LmoYxr8vyLparNMuQ_EFL4jW61'
    };

    // Yalnızca bu bilgisayardaki yerel denemede geçerlidir; canlı panele bununla girilemez.
    const LOCAL_DEMO_LOGIN = { email: 'admin@uygulamapaneli.com', password: 'Admin2026!' };

    // Google'ın herkese açık test reklam kimlikleri
    const GOOGLE_TEST_PREFIX = 'ca-app-pub-3940256099942544';
    const GOOGLE_TEST_IDS = {
        app: 'ca-app-pub-3940256099942544~3347511713',
        banner: 'ca-app-pub-3940256099942544/6300978111',
        interstitial: 'ca-app-pub-3940256099942544/1033173712',
        rewarded: 'ca-app-pub-3940256099942544/5224354917'
    };

    window.PanelDefaults = {
        DEFAULT_CLOUD_CONFIG,
        LOCAL_DEMO_LOGIN,
        GOOGLE_TEST_PREFIX,
        GOOGLE_TEST_IDS,
        generateAppKey,
        createDefaultAppBundle,
        createInitialDatabase
    };
})(window);
