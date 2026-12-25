import type { CallType, Lang, LineStatus } from '../functions/src/shared';

const en = {
  menu: 'Menu', orders: 'My orders', bill: 'Table bill', help: 'Help', search: 'Search the menu', categories: 'Categories', allCategories: 'All categories', clear: 'Clear',
  language: 'Language', noMatch: 'Nothing matches that search.', menuMissing: 'The menu is not available right now.',
  loading: 'Loading', soldOut: 'Sold out', add: 'Add to order', close: 'Close', quantity: 'Quantity', less: 'One less', more: 'One more',
  none: 'None', required: 'Choose one', note: 'Preparation note', noteHint: 'Short request for the kitchen',
  allergens: 'Allergens', allergensUnknown: 'Ask our staff about allergens.', portion: 'Portion',
  joinTitle: 'Order from your table', joinText: 'Enter the 6-digit visit code our staff gave you.', code: 'Visit code', join: 'Join table',
  askText: 'Sit down, tell us your table, and our staff will open ordering on this phone.', tableName: 'Table name', tableHint: 'For example G04',
  guests: 'Guests', fewer: 'One guest less', another: 'One guest more', start: 'Start ordering', haveCode: 'I have a visit code', noCode: 'I have no code',
  waitTitle: 'Our staff are opening your table', waitText: 'Stay on this page. Ordering starts by itself. You can read the menu meanwhile.', change: 'Change table',
  declined: 'We could not open that table. Check the name or speak to our staff.', seatedNow: 'Your table is open. You can order now.',
  review: 'Review order', cart: 'Your order', table: 'Table', total: 'Total', place: 'Place order', sending: 'Sending',
  remove: 'Remove', unsent: 'Not sent yet', recheck: 'Check and send again',
  priceWas: 'Price changed. It was', gone: 'No longer available', optionsChanged: 'Options changed. Add it again.', accept: 'Accept new prices',
  sent: 'Order received. The total is updated.', arrived: 'Your last order was received.',
  noOrders: 'You have not ordered yet.', round: 'Round', again: 'Order again', byStaff: 'Added by staff', yours: 'Yours',
  emptyBill: 'Nothing on the bill yet.', askBill: 'Request the bill', resume: 'Keep ordering',
  billAsked: 'Bill requested. Ordering is paused for the table.',
  payCashier: 'Pay at the cashier', billRef: 'Bill', notInvoice: 'This is not an official invoice.',
  helpIntro: 'Tap what you need. Our staff see it right away.', callOpen: 'Sent', callAccepted: 'On the way',
  offline: 'No connection. Your bill is hidden and ordering is off until you are back online.',
  ended: 'This visit has ended. Thank you for coming.', openCart: 'items', oneItem: 'item', staff: 'Staff sign in', install: 'Install app', iosInstall: 'To install: tap Share, then Add to Home Screen.',
};
const tr: typeof en = {
  menu: 'Menü', orders: 'Siparişlerim', bill: 'Hesap', help: 'Yardım', search: 'Menüde ara', categories: 'Kategoriler', allCategories: 'Tüm kategoriler', clear: 'Temizle',
  language: 'Dil', noMatch: 'Aramanızla eşleşen ürün yok.', menuMissing: 'Menü şu anda görüntülenemiyor.',
  loading: 'Yükleniyor', soldOut: 'Tükendi', add: 'Siparişe ekle', close: 'Kapat', quantity: 'Adet', less: 'Bir azalt', more: 'Bir artır',
  none: 'Yok', required: 'Birini seçin', note: 'Hazırlama notu', noteHint: 'Mutfak için kısa bir istek',
  allergens: 'Alerjenler', allergensUnknown: 'Alerjenler için personelimize sorun.', portion: 'Porsiyon',
  joinTitle: 'Masanızdan sipariş verin', joinText: 'Personelimizin verdiği 6 haneli ziyaret kodunu girin.', code: 'Ziyaret kodu', join: 'Masaya katıl',
  askText: 'Oturun, masanızı yazın, personelimiz bu telefonda siparişi açsın.', tableName: 'Masa adı', tableHint: 'Örneğin G04',
  guests: 'Kişi', fewer: 'Bir kişi azalt', another: 'Bir kişi artır', start: 'Siparişe başla', haveCode: 'Ziyaret kodum var', noCode: 'Kodum yok',
  waitTitle: 'Personelimiz masanızı açıyor', waitText: 'Bu sayfada kalın. Sipariş kendiliğinden açılır. Bu sırada menüye bakabilirsiniz.', change: 'Masayı değiştir',
  declined: 'Bu masayı açamadık. Masa adını kontrol edin veya personelimizle konuşun.', seatedNow: 'Masanız açıldı. Sipariş verebilirsiniz.',
  review: 'Siparişi incele', cart: 'Siparişiniz', table: 'Masa', total: 'Toplam', place: 'Siparişi gönder', sending: 'Gönderiliyor',
  remove: 'Çıkar', unsent: 'Henüz gönderilmedi', recheck: 'Kontrol et ve tekrar gönder',
  priceWas: 'Fiyat değişti. Önceki fiyat', gone: 'Artık mevcut değil', optionsChanged: 'Seçenekler değişti. Yeniden ekleyin.', accept: 'Yeni fiyatları kabul et',
  sent: 'Siparişiniz alındı. Toplam güncellendi.', arrived: 'Son siparişiniz alınmıştı.',
  noOrders: 'Henüz sipariş vermediniz.', round: 'Sipariş', again: 'Tekrar sipariş ver', byStaff: 'Personel ekledi', yours: 'Sizin',
  emptyBill: 'Hesapta henüz ürün yok.', askBill: 'Hesabı iste', resume: 'Siparişe devam et',
  billAsked: 'Hesap istendi. Masa için sipariş durduruldu.',
  payCashier: 'Kasada ödeyin', billRef: 'Hesap no', notInvoice: 'Bu belge resmi fatura değildir.',
  helpIntro: 'İhtiyacınıza dokunun. Personelimiz hemen görür.', callOpen: 'İletildi', callAccepted: 'Geliyor',
  offline: 'Bağlantı yok. Yeniden bağlanana kadar hesap gizli, sipariş kapalı.',
  ended: 'Bu ziyaret sona erdi. Geldiğiniz için teşekkürler.', openCart: 'ürün', oneItem: 'ürün', staff: 'Personel girişi', install: 'Uygulamayı yükle', iosInstall: 'Yüklemek için Paylaş, ardından Ana Ekrana Ekle.',
};
export const strings: Record<Lang, typeof en> = { en, tr };

export const calls: Record<Lang, Record<CallType, string>> = {
  en: {
    waiter: 'Call a waiter', water: 'Table water', napkins: 'Napkins', cutlery: 'Cutlery', condiments: 'Condiments',
    cleaning: 'Clean the table', takeaway: 'Takeaway box', equipment: 'Game equipment', manager: 'Speak to the manager', change: 'Correct an order',
  },
  tr: {
    waiter: 'Garson çağır', water: 'Masa suyu', napkins: 'Peçete', cutlery: 'Çatal bıçak', condiments: 'Sos ve baharat',
    cleaning: 'Masayı temizleyin', takeaway: 'Paket kutusu', equipment: 'Oyun takımı', manager: 'Yetkiliyle görüş', change: 'Sipariş düzelt',
  },
};
export const statuses: Record<Lang, Record<LineStatus, string>> = {
  en: { queued: 'Waiting', preparing: 'Preparing', ready: 'Ready', served: 'Served', held: 'Staff will check with you', unavailable: 'Not available', void: 'Cancelled' },
  tr: { queued: 'Sırada', preparing: 'Hazırlanıyor', ready: 'Hazır', served: 'Servis edildi', held: 'Personel size soracak', unavailable: 'Mevcut değil', void: 'İptal' },
};

const errors: Record<Lang, Record<string, string>> = {
  en: {
    bad_code: 'That code does not match this table. Check it with our staff.',
    too_many_tries: 'Too many wrong codes. Ask our staff to help you.',
    bad_table: 'There is no table with that name. It is printed on your table.',
    ordering_paused: 'The bill was requested, so ordering is paused.',
    review_cart: 'Something on the menu changed. Review your order and send it again.',
    slow_down: 'That is a lot of requests at once. Wait a few minutes or call a waiter in person.',
    too_many_devices: 'This table has reached its device limit. Order from another phone at the table.',
    unknown: 'No answer from the restaurant yet. Your order may have arrived, so check before ordering again.',
    offline: 'No answer. Check your connection and try again.',
  },
  tr: {
    bad_code: 'Bu kod masayla eşleşmiyor. Personelimize sorun.',
    too_many_tries: 'Çok fazla yanlış kod girildi. Personelimizden yardım isteyin.',
    bad_table: 'Bu adda bir masa yok. Masa adı masanızın üzerinde yazar.',
    ordering_paused: 'Hesap istendiği için sipariş durduruldu.',
    review_cart: 'Menüde değişiklik oldu. Siparişinizi inceleyip tekrar gönderin.',
    slow_down: 'Çok sayıda istek gönderildi. Birkaç dakika bekleyin veya garsona seslenin.',
    too_many_devices: 'Bu masanın cihaz sınırı doldu. Masadaki başka bir telefondan sipariş verin.',
    unknown: 'Restorandan henüz yanıt yok. Siparişiniz ulaşmış olabilir, yeniden sipariş vermeden önce kontrol edin.',
    offline: 'Yanıt yok. Bağlantınızı kontrol edip tekrar deneyin.',
  },
};
export const errorText = (lang: Lang, reason: string | null, fallback: string) =>
  errors[lang][reason ?? 'offline'] ?? fallback;
