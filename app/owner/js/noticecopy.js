// The member notices exactly as CONTRACT-v1.3 2.3 writes them (the copy is final). Used for the live previews on the
// Member messages page, so a change of timing or offer text shows at once; the server renders the real ones.
export const COPY = {
  renew_soon: {
    ar: '{name}، اشتراكك ينتهي يوم {day}. جدّد قبلها وكمّل على نفس الحماس 💪',
    en: '{name}, your membership ends on {day}. Renew early and keep the momentum going 💪',
  },
  ends_today: {
    ar: 'اليوم آخر يوم في اشتراكك يا {name}. نشوفك في التمرين، والتجديد ياخد دقيقة عند الاستقبال.',
    en: 'Today is the last day of your membership, {name}. See you at training, renewing takes a minute at the front desk.',
  },
  after: {
    ar: 'وحشتنا يا {name}! مكانك في {gym} محفوظ، جدّد وارجع لتمرينك.',
    en: 'We miss you, {name}! Your spot at {gym} is waiting. Renew and get back to it.',
  },
  winback: {
    ar: '{name}، جسمك فاكر كل تمرين عملته. خطوة صغيرة وترجع، وإحنا مستنيينك.',
    en: '{name}, your body remembers every session. One small step and you\'re back. We\'re waiting for you.',
  },
  last: {
    ar: 'آخر تذكير مننا يا {name}. وقت ما تكون جاهز، باب {gym} مفتوح لك.',
    en: 'Last reminder from us, {name}. Whenever you\'re ready, {gym}\'s door is open.',
  },
  renewed: {
    ar: 'تم التجديد ✅ اشتراكك ساري لحد {date}. يلا بينا!',
    en: 'Renewed ✅ Your membership runs until {date}. Let\'s go!',
  },
  visits_low: {
    ar: 'فاضل لك {n} حصص في باقتك. جدّد بدري عشان تضمن مكانك.',
    en: '{n} sessions left in your package. Renew early to keep your spot.',
  },
  freeze_end: {
    ar: 'التجميد بيخلص بكرة، وأيام اشتراكك هترجع تتحسب. جاهز؟',
    en: 'Your freeze ends tomorrow and your days start counting again. Ready?',
  },
  installment: {
    ar: 'تذكير بسيط: قسط {amount} مستحق النهارده. تقدر تدفعه عند الاستقبال.',
    en: 'Friendly reminder: an installment of {amount} is due today. You can pay at the front desk.',
  },
  miss_you: {
    ar: '{name}، تمرينك الجاي ممكن يكون أحسن تمرين ليك. نشوفك النهارده؟',
    en: '{name}, your next workout could be your best one. See you today?',
  },
};
export const KINDS = Object.keys(COPY);
export const OFFER_KINDS = ['winback', 'last'];

/** Body text of a notice. v: {name, gym, day, date, n, amount, offer}. */
export function render(kind, lang, v) {
  const L = lang === 'ar' ? 'ar' : 'en';
  let s = (COPY[kind] || {})[L] || '';
  if (kind === 'visits_low') {
    const n = Number(v.n);
    // Arabic counts: 1 = حصة واحدة, 2 = حصتين, else {n} حصص (2.3)
    if (L === 'ar') s = s.replace('{n} حصص', n === 1 ? 'حصة واحدة' : n === 2 ? 'حصتين' : '{n} حصص');
    else if (n === 1) s = s.replace('{n} sessions', '1 session');
  }
  for (const k of ['name', 'gym', 'day', 'date', 'n', 'amount']) s = s.split('{' + k + '}').join(v[k] == null ? '' : String(v[k]));
  if (OFFER_KINDS.includes(kind) && v.offer && String(v.offer).trim()) s += '\n🎁 ' + String(v.offer).trim();
  return s;
}
