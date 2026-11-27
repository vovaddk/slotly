const en = {
  locale: 'en-GB',
  tabBook: 'Book',
  tabMine: 'My bookings',
  chooseService: 'Choose a service',
  chooseStaff: 'Choose a specialist',
  anyStaff: 'Any available',
  anyStaffHint: 'First free specialist',
  chooseDate: 'Pick a day',
  chooseTime: 'Pick a time',
  noSlots: 'No free time on this day.',
  joinWaitlist: 'Notify me if a slot frees up',
  waitlistJoined: 'You are on the waitlist. We will message you in Telegram.',
  minutes: (n: number) => `${n} min`,
  deposit: (n: number) => `${n} ⭐ deposit`,
  summary: 'Your booking',
  service: 'Service',
  specialist: 'Specialist',
  when: 'When',
  price: 'Price',
  confirm: (price: string) => `Book · ${price}`,
  payDeposit: (stars: number) => `Book and pay ${stars} ⭐`,
  holdNote: (minutes: number, stars: number) =>
    `A ${stars} ⭐ deposit holds the slot for ${minutes} min. Refunded if you cancel in time.`,
  booked: 'You are booked!',
  bookedHint: 'We will remind you in Telegram 24 h and 2 h before the visit.',
  held: 'Slot held — complete the payment to confirm.',
  noBookings: 'No upcoming bookings yet.',
  pending: 'Awaiting deposit',
  confirmed: 'Confirmed',
  paid: 'Deposit paid',
  cancel: 'Cancel',
  reschedule: 'Reschedule',
  confirmCancel: (free: boolean, hours: number) =>
    free
      ? 'Cancel this booking?'
      : `Less than ${hours} h left: a deposit will not be refunded. Cancel anyway?`,
  cancelled: (refund: boolean): string =>
    refund ? 'Cancelled. Your deposit refund is on its way.' : 'Booking cancelled.',
  rescheduleTo: 'Move to this time',
  rescheduled: 'Booking moved.',
  done: 'Done',
  error: 'Something went wrong. Please try again.',
  sessionExpired: 'Session expired. Please reopen the app from Telegram.',
};

export type Dict = typeof en;

const uk: Dict = {
  locale: 'uk-UA',
  tabBook: 'Запис',
  tabMine: 'Мої записи',
  chooseService: 'Оберіть послугу',
  chooseStaff: 'Оберіть майстра',
  anyStaff: 'Будь-хто вільний',
  anyStaffHint: 'Перший вільний майстер',
  chooseDate: 'Оберіть день',
  chooseTime: 'Оберіть час',
  noSlots: 'На цей день вільного часу немає.',
  joinWaitlist: 'Повідомити, якщо звільниться',
  waitlistJoined: 'Ви в черзі очікування. Ми напишемо вам у Telegram.',
  minutes: (n) => `${n} хв`,
  deposit: (n) => `депозит ${n} ⭐`,
  summary: 'Ваш запис',
  service: 'Послуга',
  specialist: 'Майстер',
  when: 'Коли',
  price: 'Вартість',
  confirm: (price) => `Записатися · ${price}`,
  payDeposit: (stars) => `Записатися й сплатити ${stars} ⭐`,
  holdNote: (minutes, stars) =>
    `Депозит ${stars} ⭐ утримує час ${minutes} хв. Повертається, якщо скасувати вчасно.`,
  booked: 'Ви записані!',
  bookedHint: 'Ми нагадаємо в Telegram за 24 год і за 2 год до візиту.',
  held: 'Час утримується — завершіть оплату, щоб підтвердити.',
  noBookings: 'Майбутніх записів поки немає.',
  pending: 'Очікує депозиту',
  confirmed: 'Підтверджено',
  paid: 'Депозит сплачено',
  cancel: 'Скасувати',
  reschedule: 'Перенести',
  confirmCancel: (free, hours) =>
    free
      ? 'Скасувати цей запис?'
      : `До візиту менше ${hours} год: депозит не повертається. Все одно скасувати?`,
  cancelled: (refund) =>
    refund ? 'Скасовано. Депозит повернемо найближчим часом.' : 'Запис скасовано.',
  rescheduleTo: 'Перенести на цей час',
  rescheduled: 'Запис перенесено.',
  done: 'Готово',
  error: 'Щось пішло не так. Спробуйте ще раз.',
  sessionExpired: 'Сесія застаріла. Відкрийте застосунок з Telegram ще раз.',
};

export const dictionaries: Record<'uk' | 'en', Dict> = { uk, en };
