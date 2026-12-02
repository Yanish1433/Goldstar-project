// What the help chat may say about Goldstar, besides the live product list. Plain data: the prompt builder turns it
// into text. Source: goldstarshoes.com plus the captain's decisions of 2026-12-02 (concept site, not official).
// Change facts here, never in the prompt wording.

export const CONTACT = {
  phone: '+977-9801235097',
  whatsapp: '+977-9801235097',
  email: 'inquiries@goldstarshoes.com',
  tel: 'tel:+9779801235097',
  whatsappUrl: 'https://wa.me/9779801235097',
  mailto: 'mailto:inquiries@goldstarshoes.com',
};

export const SOCIAL = [
  { name: 'Facebook', url: 'https://www.facebook.com/Goldstarnepal/' },
  { name: 'Instagram', url: 'https://www.instagram.com/goldstar_shoes/' },
  { name: 'TikTok', url: 'https://www.tiktok.com/@goldstarshoes.official' },
];

export const STORE_FACTS = {
  brand: {
    name: 'Goldstar Shoes',
    tagline: 'Made with love in Nepal',
    established: 1990,
    origin:
      'Carries on the legacy of Kiran Shoes Manufacturers Pvt. Ltd (KSM) and Modern Slipper Industries Pvt. Ltd (MSI), the makers of HATHI slippers.',
    range: 'Hiking shoes, sneakers, formal shoes, sandals and slippers.',
    lines: ['G10 Series', 'Goldstar Classic', 'PU shoes', 'HATHI Hawaii slippers', 'EVA sandals'],
    scale: '3500+ workforce, 1500+ SKUs, 12 million+ happy customers, about 75,000 pairs a day, five units in Kathmandu.',
    mission: 'Quality footwear at competitive prices, with innovative technology.',
  },
  headOffice: {
    addresses: ['Sankha Park, Ringroad, Kathmandu', 'Main office listed at Maharajgunj, Kathmandu'],
    phones: ['+977 (01) 4015586', '+977 (01) 4015552'],
  },
  outlets: {
    hours: 'Monday to Friday, 10am to 6pm. Weekend hours are not listed: ask the customer to call the outlet first.',
    list: [
      { name: 'Goldstar World', area: 'New Road, Kathmandu', phone: '+977 9801246944' },
      { name: 'Trilokyabijaya Enterprises', area: 'Koteshwor, Kathmandu', phone: '+977 9802344525' },
      { name: 'Velvet Trading P. Ltd', area: 'Jamal, Kathmandu', phone: '01-5342621' },
    ],
  },
  contact: CONTACT,
  social: SOCIAL,
  chat: 'This chat assistant is available 24/7.',
  delivery: [
    'Delivery fee starts from Rs 65 and varies by location.',
    'Outside Kathmandu Valley: pre-paid orders only.',
    'Inside Kathmandu Valley: usually within 24 hours (sometimes 2 to 3 days).',
    'Outside Kathmandu Valley: 3 to 4 business days.',
  ],
  exchange: [
    'Exchange only for a manufacturing defect or a wrong/misplaced order, within 7 days of delivery.',
    'The shoes must be unused and in the original packaging.',
    'No refunds.',
    'No exchange on sale or clearance items.',
  ],
  payment: 'eSewa, cash on delivery, and other options (contact us for details).',
  ordering: [
    'Browse the shop, pick a colour and size on the product page, add to the bag, then check out (an account is needed to check out).',
    'Order status: log in and open the Account page (Track Order).',
  ],
};

// The site pages the chat may link to (exact paths; product pages are added from the live catalogue).
export const SITE_PAGES = [
  { path: '/', label: 'Home' },
  { path: '/shop', label: 'Shop all shoes' },
  { path: '/g10', label: 'The G10 story' },
  { path: '/account', label: 'Account / Track Order' },
  { path: '/login', label: 'Log in' },
];

// External links the chat may use, exactly as written here.
export const EXTERNAL_LINKS = [CONTACT.tel, CONTACT.mailto, CONTACT.whatsappUrl, ...SOCIAL.map((s) => s.url)];
