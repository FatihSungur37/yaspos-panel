/**
 * Uygulama Yönetim Paneli — İstatistik hesabı
 * Veritabanındaki panel_stats fonksiyonuyla aynı sonucu verir (yerel mod ve yedek yol için).
 * Günler Türkiye saatine göre gece yarısında değişir.
 */
(function (window) {
    const TIME_ZONE = 'Europe/Istanbul';
    const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });

    /** Bir anın Türkiye saatine göre günü: "2026-12-30" */
    function dayKey(value) {
        const d = value instanceof Date ? value : new Date(value);
        return Number.isNaN(d.getTime()) ? '' : dayFormat.format(d);
    }

    function addDays(key, n) {
        const d = new Date(key + 'T00:00:00Z');
        d.setUTCDate(d.getUTCDate() + n);
        return d.toISOString().slice(0, 10);
    }

    /** Kurulum örnekleri ile "test" işaretli kayıtlar canlı istatistiğe girmez. */
    function isTestEvent(e) {
        const dev = String(e.device_id || '');
        return /^dev_tr_0[1-7]$/.test(dev) || /^canli_oyuncu_\d+$/.test(dev) || String((e.payload || {}).test || '') === 'true';
    }

    function compute(events, options) {
        const opts = options || {};
        const today = dayKey(opts.now || new Date());
        const list = opts.keepTests ? events : events.filter((e) => !isTestEvent(e));

        const days = [];
        const dayMap = new Map();
        for (let i = 6; i >= 0; i--) {
            const day = { day: addDays(today, -i), devices: new Set(), opens: 0, ads: 0, vip: 0 };
            days.push(day);
            dayMap.set(day.day, day);
        }
        const thisWeek = [addDays(today, -7), addDays(today, -1)];
        const lastWeek = [addDays(today, -14), addDays(today, -8)];

        const out = { today, players_today: 0, devices: 0, opens: 0, opens_last7: 0, opens_prev7: 0, ads: 0, ads_rewarded: 0, ads_interstitial: 0, ads_banner: 0, vip: 0, vip_devices: 0, vip_revenue: 0, ignored: events.length - list.length };
        const devices = new Set();
        const vipDevices = new Set();
        const levels = new Map();

        list.forEach((e) => {
            const key = dayKey(e.created_at);
            const day = dayMap.get(key);
            const dev = e.device_id || 'anonymous';
            devices.add(dev);
            if (day) day.devices.add(dev);

            if (e.event_name === 'app_open') {
                out.opens++;
                if (day) day.opens++;
                if (key >= thisWeek[0] && key <= thisWeek[1]) out.opens_last7++;
                if (key >= lastWeek[0] && key <= lastWeek[1]) out.opens_prev7++;
            } else if (e.event_name === 'ad_impression') {
                out.ads++;
                if (day) day.ads++;
                if (e.ad_type === 'rewarded') out.ads_rewarded++;
                else if (e.ad_type === 'interstitial') out.ads_interstitial++;
                else if (e.ad_type === 'banner') out.ads_banner++;
            } else if (e.event_name === 'vip_purchase') {
                out.vip++;
                if (day) day.vip++;
                vipDevices.add(dev);
                out.vip_revenue += Number(e.revenue) || 0;
            } else if (e.event_name === 'level_fail' || e.event_name === 'level_complete') {
                const no = Number(e.level_number);
                if (!(no > 0)) return;
                if (!levels.has(no)) levels.set(no, { level: no, fails: 0, wins: 0, reasons: new Map() });
                const lv = levels.get(no);
                if (e.event_name === 'level_complete') {
                    lv.wins++;
                } else {
                    lv.fails++;
                    const why = String((e.payload || {}).reason || '');
                    if (why) lv.reasons.set(why, (lv.reasons.get(why) || 0) + 1);
                }
            }
        });

        out.devices = devices.size;
        out.vip_devices = vipDevices.size;
        out.vip_revenue = Math.round(out.vip_revenue * 100) / 100;
        out.days = days.map((d) => ({ day: d.day, players: d.devices.size, opens: d.opens, ads: d.ads, vip: d.vip }));
        out.players_today = out.days[6].players;
        out.levels = [...levels.values()]
            .filter((x) => x.fails > 0)
            .sort((a, b) => b.fails - a.fails || a.level - b.level)
            .slice(0, 5)
            .map((x) => {
                const top = [...x.reasons.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
                return { level: x.level, fails: x.fails, wins: x.wins, reason: top ? top[0] : '' };
            });
        out.recent = list.slice().sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, 8);
        return out;
    }

    const REASONS = {
        thorns: 'Diken', bee: 'Arı', crow: 'Karga', crate: 'Kutu düştü', sky: 'Yukarı uçup gitti',
        pond: 'Suya düştü', stuck: 'Takıldı', time: 'Süre bitti',
        near: 'Az kalmıştı (1-2 taş)', left: 'Çok taş kaldı'
    };

    /** Oyunun gönderdiği "crow crow1" gibi kodları Türkçe yazar. */
    function reasonText(code) {
        const text = String(code || '').trim();
        const first = text.split(' ')[0].toLowerCase();
        return Object.prototype.hasOwnProperty.call(REASONS, first) ? REASONS[first] : text;
    }

    window.PanelStats = { compute, dayKey, addDays, isTestEvent, reasonText };
})(window);
