// Resets and fills the local emulators with a rehearsal venue. It refuses to touch a real project.
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:8080';
process.env.FIREBASE_AUTH_EMULATOR_HOST ??= '127.0.0.1:9099';
initializeApp({ projectId: 'demo-venue' });

export const PASSWORD = 'rehearsal-only';
const t = (en, tr) => ({ en, tr });
const none = t('', '');
const sugar = {
  id: 'sugar', name: t('Sugar', 'Şeker'), required: true,
  choices: [
    { id: 'none', name: t('No sugar', 'Şekersiz'), delta: 0 },
    { id: 'side', name: t('Sugar on the side', 'Şeker yanında'), delta: 0 },
  ],
};
const item = (id, station, category, name, price, more = {}) => ({
  id, station, category, name, price, desc: none, allergens: none, portion: none, options: [], photo: '', internal: false, ...more,
});
const BREAKFAST = t('Breakfast', 'Kahvaltı');
const HOT = t('Hot drinks', 'Sıcak içecekler');
const COLD = t('Cold drinks', 'Soğuk içecekler');
const TOAST = t('Toasted sandwiches', 'Tostlar');
const PLATES = t('Plates', 'Tabaklar');
const SWEET = t('Sweets', 'Tatlılar');
const SNACKS = t('For the table', 'Masaya ortaya');
const add = (...choices) => ({
  id: 'extra', name: t('Add', 'Ekle'), required: false,
  choices: choices.map(([id, en, tr, delta]) => ({ id, name: t(en, tr), delta })),
});
const sweetness = {
  id: 'sweetness', name: t('Sweetness', 'Şeker'), required: true,
  choices: [
    { id: 'plain', name: t('Plain', 'Sade'), delta: 0 },
    { id: 'medium', name: t('Medium', 'Orta'), delta: 0 },
    { id: 'sweet', name: t('Sweet', 'Şekerli'), delta: 0 },
  ],
};
// Example dishes, prices and allergens. The venue has to replace and check them before opening.
export const CATALOG = [
  item('serpme', 'kitchen', BREAKFAST, t('Breakfast spread', 'Serpme kahvaltı'), 78000, { portion: t('For 2 people', '2 kişilik'), desc: t('Cheeses, olives, honey and clotted cream, jams, eggs, tomato, cucumber and warm bread.', 'Peynirler, zeytin, bal kaymak, reçeller, yumurta, domates, salatalık ve sıcak ekmek.'), allergens: t('Milk, egg, gluten', 'Süt, yumurta, gluten') }),
  item('menemen', 'kitchen', BREAKFAST, t('Menemen', 'Menemen'), 21000, { desc: t('Eggs with tomato and green pepper, served in the pan with bread.', 'Domates ve biberli yumurta, sahanda, ekmek ile.'), allergens: t('Egg, gluten', 'Yumurta, gluten'), options: [add(['cheese', 'Kaşar cheese', 'Kaşar', 3500], ['sucuk', 'Sucuk', 'Sucuk', 4500])] }),
  item('sucuk-eggs', 'kitchen', BREAKFAST, t('Eggs with sucuk', 'Sucuklu yumurta'), 24000, { desc: t('Two fried eggs with spiced beef sausage.', 'İki sahanda yumurta, dana sucuk ile.'), allergens: t('Egg', 'Yumurta') }),
  item('simit', 'kitchen', BREAKFAST, t('Simit plate', 'Simit tabağı'), 14000, { desc: t('Sesame ring with white cheese, tomato and olives.', 'Simit, beyaz peynir, domates ve zeytin.'), allergens: t('Gluten, sesame, milk', 'Gluten, susam, süt') }),

  item('toast', 'kitchen', TOAST, t('Toasted sandwich', 'Tost'), 18000, { desc: t('Kaşar cheese in pressed bread, with tomato and pickles.', 'Kaşarlı tost, domates ve turşu ile.'), allergens: t('Gluten, milk', 'Gluten, süt'), options: [add(['sucuk', 'Sucuk', 'Sucuk', 4500])] }),
  item('ayvalik', 'kitchen', TOAST, t('Ayvalık toast', 'Ayvalık tostu'), 26000, { desc: t('Large toast with sucuk, sausage, cheese, tomato and pickles.', 'Sucuk, sosis, kaşar, domates ve turşulu büyük tost.'), allergens: t('Gluten, milk', 'Gluten, süt') }),
  item('chicken-wrap', 'kitchen', TOAST, t('Chicken wrap', 'Tavuk dürüm'), 25000, { desc: t('Grilled chicken, lettuce, tomato and yoghurt sauce in flatbread.', 'Izgara tavuk, marul, domates ve yoğurt sosu, lavaşta.'), allergens: t('Gluten, milk', 'Gluten, süt') }),

  item('kofte', 'kitchen', PLATES, t('Grilled meatballs', 'Izgara köfte'), 36000, { desc: t('Beef meatballs with rice, grilled pepper and tomato.', 'Dana köfte, pilav, közlenmiş biber ve domates.'), allergens: t('Gluten', 'Gluten') }),
  item('chicken-skewer', 'kitchen', PLATES, t('Chicken skewers', 'Tavuk şiş'), 34000, { desc: t('Marinated chicken with rice and salad.', 'Marine tavuk, pilav ve salata ile.'), allergens: t('Milk', 'Süt') }),
  item('manti', 'kitchen', PLATES, t('Mantı', 'Mantı'), 31000, { desc: t('Small beef dumplings with garlic yoghurt and butter.', 'Kıymalı mantı, sarımsaklı yoğurt ve tereyağı ile.'), allergens: t('Gluten, milk, egg', 'Gluten, süt, yumurta') }),
  item('lentil', 'kitchen', PLATES, t('Lentil soup', 'Mercimek çorbası'), 12000, { desc: t('Red lentils with lemon and bread.', 'Kırmızı mercimek, limon ve ekmek ile.'), allergens: t('Gluten', 'Gluten') }),
  item('salad', 'kitchen', PLATES, t('Shepherd salad', 'Çoban salata'), 14000, { desc: t('Tomato, cucumber, onion, parsley and lemon.', 'Domates, salatalık, soğan, maydanoz ve limon.') }),

  item('fries', 'kitchen', SNACKS, t('Fries', 'Patates kızartması'), 13000, { options: [add(['cheese', 'Melted cheese', 'Eritilmiş peynir', 4000])] }),
  item('borek', 'kitchen', SNACKS, t('Cheese rolls', 'Sigara böreği'), 16000, { portion: t('6 pieces', '6 adet'), desc: t('Crisp pastry filled with white cheese and parsley.', 'Beyaz peynir ve maydanozlu çıtır börek.'), allergens: t('Gluten, milk', 'Gluten, süt') }),
  item('snack-basket', 'kitchen', SNACKS, t('Snack basket', 'Çıtır sepeti'), 32000, { portion: t('For 3 to 4 people', '3-4 kişilik'), desc: t('Fries, cheese rolls, onion rings and chicken pieces, with two sauces.', 'Patates, sigara böreği, soğan halkası ve tavuk parçaları, iki sos ile.'), allergens: t('Gluten, milk, egg', 'Gluten, süt, yumurta') }),
  item('nuts', 'kitchen', SNACKS, t('Mixed nuts', 'Karışık kuruyemiş'), 15000, { portion: t('150 g', '150 g'), allergens: t('Nuts, peanuts', 'Kabuklu yemişler, yer fıstığı') }),
  item('fruit', 'kitchen', SNACKS, t('Fruit plate', 'Meyve tabağı'), 24000, { portion: t('For 2 to 3 people', '2-3 kişilik'), desc: t('Seasonal fruit, sliced to share.', 'Dilimlenmiş mevsim meyveleri.') }),

  item('tea', 'drinks', HOT, t('Tea', 'Çay'), 4000, { options: [sugar], desc: t('Black tea from Rize in a tulip glass.', 'İnce belli bardakta Rize çayı.') }),
  item('tea-pot', 'drinks', HOT, t('Pot of tea', 'Demlik çay'), 18000, { portion: t('About 6 glasses', 'Yaklaşık 6 bardak'), desc: t('Kept warm at your table. Good for a long game.', 'Masanızda sıcak kalır. Uzun oyunlar için.') }),
  item('coffee', 'drinks', HOT, t('Turkish coffee', 'Türk kahvesi'), 9000, { desc: t('Cooked in a copper pot, served with water.', 'Bakır cezvede pişer, su ile gelir.'), options: [sweetness] }),
  item('latte', 'drinks', HOT, t('Latte', 'Latte'), 12000, { desc: t('Espresso with steamed milk.', 'Espresso ve sıcak süt.'), allergens: t('Milk', 'Süt') }),
  item('apple-tea', 'drinks', HOT, t('Apple tea', 'Elma çayı'), 6000),
  item('salep', 'drinks', HOT, t('Salep', 'Salep'), 11000, { desc: t('Hot milk and orchid root, with cinnamon.', 'Sıcak süt ve salep, üzerinde tarçın.'), allergens: t('Milk', 'Süt') }),

  item('water', 'drinks', COLD, t('Water', 'Su'), 2500, { portion: t('330 ml', '330 ml') }),
  item('soda', 'drinks', COLD, t('Mineral water', 'Maden suyu'), 4000, { portion: t('200 ml', '200 ml') }),
  item('ayran', 'drinks', COLD, t('Ayran', 'Ayran'), 5000, { portion: t('300 ml', '300 ml'), allergens: t('Milk', 'Süt') }),
  item('lemonade', 'drinks', COLD, t('Lemonade', 'Limonata'), 8500, { desc: t('Pressed in the morning, with mint.', 'Sabah sıkılır, naneli.') }),
  item('orange', 'drinks', COLD, t('Fresh orange juice', 'Taze portakal suyu'), 11000, { portion: t('300 ml', '300 ml') }),
  item('iced-coffee', 'drinks', COLD, t('Iced coffee', 'Soğuk kahve'), 13000, { desc: t('Double espresso with cold milk and ice.', 'Çift espresso, soğuk süt ve buz.'), allergens: t('Milk', 'Süt') }),

  item('kunefe', 'kitchen', SWEET, t('Künefe', 'Künefe'), 22000, { desc: t('Hot shredded pastry with cheese and syrup.', 'Sıcak, peynirli ve şerbetli.'), allergens: t('Gluten, milk, pistachio', 'Gluten, süt, Antep fıstığı') }),
  item('baklava', 'kitchen', SWEET, t('Pistachio baklava', 'Fıstıklı baklava'), 24000, { portion: t('4 pieces', '4 dilim'), allergens: t('Gluten, milk, pistachio', 'Gluten, süt, Antep fıstığı') }),
  item('sutlac', 'kitchen', SWEET, t('Rice pudding', 'Fırın sütlaç'), 14000, { desc: t('Baked until the top browns, served cold.', 'Üzeri fırında kızarır, soğuk gelir.'), allergens: t('Milk', 'Süt') }),
  item('private-setup', 'drinks', t('Internal', 'Dahili'), t('Internal service', 'Dahili hizmet'), 50000, { internal: true }),
].map((x, sort) => ({ ...x, sort, photo: x.internal ? '' : `/photos/${x.id}.webp` }));

export const STAFF = [
  ['admin', 'Selin', ['admin'], []],
  ['host', 'Ece', ['host'], []],
  ['lead', 'Murat', ['lead'], []],
  ['waiter', 'Deniz', ['waiter'], []],
  ['waiter2', 'Can', ['waiter'], []],
  ['kitchen', 'Emine', ['station'], ['kitchen']],
  ['drinks', 'Baran', ['station'], ['drinks']],
  ['cashier', 'Leyla', ['cashier'], []],
  ['cashier2', 'Onur', ['cashier', 'waiter'], []],
];

export async function seed() {
  const db = getFirestore();
  const venue = db.doc('venues/main');
  await db.recursiveDelete(venue);
  const batch = db.batch();
  batch.set(venue.collection('config').doc('venue'), { stations: ['kitchen', 'drinks'] });
  for (const i of CATALOG) batch.set(venue.collection('catalog').doc(i.id), i);
  batch.set(venue.collection('menu').doc('current'), {
    version: 1, publishedAt: Timestamp.now(), items: CATALOG.filter((i) => !i.internal).map(({ internal, ...i }) => i),
  });
  batch.set(venue.collection('menu').doc('availability'), { unavailable: {} });
  const table = (id, section, type) => batch.set(venue.collection('tables').doc(id), {
    label: id.toUpperCase(), section, type, state: 'available', sessionId: null, covers: 0, waiterId: null, waiterName: '',
    total: 0, openedAt: null, lastOrderAt: null, ready: 0, readySince: null, issues: 0,
  });
  for (let n = 1; n <= 8; n++) table(`g0${n}`, 'Game hall', 'game');
  for (let n = 1; n <= 6; n++) table(`d0${n}`, 'Dining room', 'dining');
  for (let n = 1; n <= 4; n++) table(`t0${n}`, 'Terrace', 'dining');
  for (const [uid, name, roles, stations] of STAFF) {
    const email = `${uid}@venue.test`;
    await getAuth().createUser({ uid, email, password: PASSWORD, displayName: name })
      .catch((e) => { if (!/already/.test(e.code)) throw e; });
    batch.set(venue.collection('members').doc(uid), { name, email, active: true, roles, stations });
  }
  await batch.commit();
}

if (process.argv[1]?.endsWith('seed.mjs')) {
  await seed();
  console.log(`Seeded. Staff sign-in: ${STAFF.map((s) => `${s[0]}@venue.test`).join(', ')}\nPassword: ${PASSWORD}`);
}
