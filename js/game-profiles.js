/**
 * Uygulama Yönetim Paneli — Oyuna özel ekran tanımları
 * Her oyunun kendi ayar adları, açıklamaları ve kullanmadığı alanlar burada yazılır.
 * Tanımı olmayan uygulama, sayfadaki genel yazıları görür.
 */
(function (window, document) {
    const PROFILES = {
        'com.popandsavestudio.poptosave': {
            icon: 'icon.png',
            unknownText: 'Yeni Pop & Save bu ayarı kullanmıyor.',
            known: new Map([
                ['free_tries', [3, 'Bir bölümde kaç deneme can götürmez']],
                ['hearts_from_level', [26, 'Can sistemi kaçıncı bölümde başlar']],
                ['hint_free_until', [25, 'İpucu kaçıncı bölüme kadar bedava']],
                ['slow_from_level', [12, 'Ağır çekim kaçıncı bölümde açılır']],
                ['boss_bonus_coins', [25, 'Boss bölümünü ilk geçişte verilen altın']],
                ['daily_wheel_enabled', [true, 'Günlük şans çarkı açık mı']],
                ['interstitial_min_seconds', [60, 'İki geçiş reklamı arası en az saniye']]
            ])
        },

        // Oyundaki karşılığı: Assets/_Game/Remote/PanelData.cs ve Tuning.cs
        'com.yassoftware.yaspiko': {
            icon: 'icons/yaspiko.png',
            unknownText: 'Yaspiko bu ayarı kullanmıyor.',
            bilingual: true,
            keepOrder: true, // özel ayarlar aşağıdaki sırayla listelenir
            known: new Map([
                ['starting_hints', [3, 'Yeni oyuncuya verilen ipucu']],
                ['starting_spares', [2, 'Yeni oyuncuya verilen yedek kıvılcım']],
                ['reward_normal', [20, 'Normal ve nefes bölümünün ödülü (altın)']],
                ['reward_hard', [60, 'ZOR bölümün ödülü (altın)']],
                ['reward_superhard', [100, 'SÜPER ZOR bölümün ödülü (altın)']],
                ['gift_after_fails', [3, 'Aynı bölümde kaç kayıptan sonra ipucu hediye edilir (0 = hediye yok)']],
                ['interstitial_min_seconds', [60, 'İki geçiş reklamı arası en az saniye']]
            ]),
            hidden: ['rcStartingLives', 'rcHeartRegen'],
            texts: {
                '#tab-remote .page-header p': 'Fiyatları, bölüm ödüllerini ve yeni oyuncuya verilenleri değiştirin. Oyuncular bir sonraki açılışta görür.',
                'label[for="rcStartingCoins"]': 'Yeni Oyuncunun Başlangıç Altını',
                '#rcStartingCoins ~ .form-hint': 'Yalnızca oyunu ilk kez açanlara verilir. Varsayılan 100.',
                '#rcRewardMultiplier ~ .form-hint': 'Bütün bölüm ödüllerini çarpar. Hafta sonu iki kat altın için 2 yazın.',
                'label[for="rcHintCost"]': 'İpucu Fiyatı (Altın)',
                '#rcHintCost ~ .form-hint': 'Hakkı biten oyuncu bu fiyata alır. Varsayılan 60.',
                'label[for="rcBonusPinCost"]': 'Yedek Kıvılcım Fiyatı (Altın)',
                '#rcBonusPinCost ~ .form-hint': 'Son 1-2 taşı tamamlayan hak. Varsayılan 90.',
                '#adsRewardedInfo': 'Oyuncu isteyerek izler: ipucu, yedek kıvılcım ya da iki kat altın kazandırır.',
                '#adsLegacySummary': 'Yaspiko\'nun kullanmadığı alanlar',
                '#adsLegacyInfo': 'Banner, Unity Ads ve App ID alanları Yaspiko\'da bir şeyi değiştirmez.',
                '#adsProfileNote': 'Yaspiko reklamları Google AdMob\'a bağlı. Oyun Google Play\'de yayına çıkana kadar Test Modu\'nda kalsın, yayından sonra Canlı Yayın\'ı seçin. Reklamsız paket Google Play satın almasına bağlı: ürün Play Console\'da aynı ID ile açılınca çalışır. Oyunda Google\'daki fiyat görünür, buradaki fiyat ve etiket görünmez.',
                '#adsUnitIdsInfo': 'Oyun, Canlı Yayın modunda buradaki kimlikleri kullanır. Boş ya da hatalı yazılırsa oyunun içindeki kendi kimlikleri geçerli olur. Test APK\'sı burada ne yazarsa yazsın gerçek reklam göstermez.',
                '#hardestLevelsInfo': 'Oyuncuların en çok takıldığı bölümler',
                '#annLanguageNote': 'Yaspiko Türkçe ve İngilizce oynanır. Başlık, mesaj ve buton yazılarında iki dili || ile ayırın: "Yeni bölümler geldi! || New levels are here!". Tek dil yazarsanız herkes onu görür. Oyunda yazılar büyük harfle çıkar, emojiler görünmez.'
            },
            placeholders: {
                annTitleInput: 'Yeni bölümler geldi! || New levels are here!',
                annBtnTextInput: 'Oyna || Play',
                minVersionInput: '1.1',
                vipProductId: 'com.yassoftware.yaspiko.removeads'
            }
        }
    };

    const get = (app) => (app && Object.prototype.hasOwnProperty.call(PROFILES, app.package_name) ? PROFILES[app.package_name] : null);

    // Sayfanın kendi yazıları saklanır; başka oyuna geçince aynen geri gelir.
    const restore = [];

    /** Seçili oyunun yazılarını sayfaya uygular. */
    function apply(app) {
        while (restore.length) restore.pop()();
        const profile = get(app);
        if (!profile) return;

        Object.entries(profile.texts || {}).forEach(([selector, text]) => {
            document.querySelectorAll(selector).forEach((el) => {
                const old = el.innerHTML;
                const wasHidden = el.classList.contains('hidden');
                restore.push(() => { el.innerHTML = old; el.classList.toggle('hidden', wasHidden); });
                el.textContent = text;
                el.classList.remove('hidden');
            });
        });
        Object.entries(profile.placeholders || {}).forEach(([id, text]) => {
            const el = document.getElementById(id);
            const old = el.placeholder;
            restore.push(() => { el.placeholder = old; });
            el.placeholder = text;
        });
        (profile.hidden || []).forEach((id) => {
            const group = document.getElementById(id).closest('.form-group');
            restore.push(() => group.classList.remove('hidden'));
            group.classList.add('hidden');
        });
    }

    /** Telefon önizlemesi iki dilli metnin Türkçesini gösterir. */
    function previewText(app, text) {
        const profile = get(app);
        const raw = String(text || '');
        if (!profile || !profile.bilingual || !raw.includes('||')) return raw;
        const [tr, en] = [raw.slice(0, raw.indexOf('||')).trim(), raw.slice(raw.indexOf('||') + 2).trim()];
        return tr || en;
    }

    window.GameProfiles = { get, apply, previewText };
})(window, document);
