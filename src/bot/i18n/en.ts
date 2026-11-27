/**
 * English dictionary. It is the reference shape: `uk.ts` is typed as `Messages`, so a missing
 * or misspelled key there is a compile error. Values are plain strings or functions with
 * typed parameters. Output is Telegram HTML; callers escape dynamic values.
 */
export const en = {
  locale: 'en',
  languagePrompt: 'Оберіть мову / Choose your language',
  languageSaved: 'Language set to English.',
  welcome: (p: { name: string; business: string }) =>
    `Hi, ${p.name}! This is <b>${p.business}</b>.\nBook a visit in a few taps.`,
  menuBook: 'Book a visit',
  menuMyBookings: 'My bookings',
  menuMiniApp: 'Open app',
  menuLanguage: 'Language',
  menuInfo: 'Contacts',
  info: (p: { business: string; address: string; phone: string }) =>
    `<b>${p.business}</b>\n${p.address}\n${p.phone}`,
  help: 'Use the buttons to book a visit, or:\n/book — new booking\n/my — your bookings\n/language — change language',
  back: '‹ Back',
  mainMenuButton: 'Main menu',

  chooseService: 'Choose a service:',
  serviceButton: (p: { name: string; minutes: number; price: string }) =>
    `${p.name} · ${p.minutes} min · ${p.price}`,
  chooseStaff: (p: { service: string }) => `<b>${p.service}</b>\nWho would you like to see?`,
  anyStaff: 'Any available',
  chooseDate: (p: { service: string; staff: string }) =>
    `<b>${p.service}</b> · ${p.staff}\nPick a day (only days with free time are active):`,
  chooseTime: (p: { service: string; staff: string; date: string }) =>
    `<b>${p.service}</b> · ${p.staff}\n${p.date}\nPick a time:`,
  noSlotsDay: (p: { date: string }) =>
    `No free time on ${p.date}. Join the waitlist and we will message you if something opens up.`,
  joinWaitlist: 'Join the waitlist',
  waitlistJoined: (p: { date: string }) =>
    `You are on the waitlist for ${p.date}. We will message you if a slot frees up.`,
  waitlistAlready: (p: { date: string }) => `You are already on the waitlist for ${p.date}.`,

  confirmCard: (p: {
    service: string;
    staff: string;
    date: string;
    time: string;
    minutes: number;
    price: string;
  }) =>
    `<b>Check your booking</b>\n\n${p.service}\n${p.staff}\n${p.date}, ${p.time} (${p.minutes} min)\nPrice: ${p.price}`,
  depositNote: (p: { stars: number; minutes: number }) =>
    `A deposit of ${p.stars} ⭐ is required. The slot is held for ${p.minutes} min while you pay.`,
  confirmButton: 'Confirm',
  bookingConfirmed: (p: { service: string; staff: string; when: string; address: string }) =>
    `<b>You are booked!</b>\n${p.service} with ${p.staff}\n${p.when}\n${p.address}\n\nWe will remind you before the visit.`,
  bookingHeld: (p: { stars: number; minutes: number }) =>
    `Slot held for ${p.minutes} min. Pay the ${p.stars} ⭐ deposit below to confirm.`,
  invoiceTitle: (p: { service: string }) => `Deposit: ${p.service}`,
  invoiceDescription: (p: { staff: string; when: string }) =>
    `${p.when} with ${p.staff}. Refunded if you cancel in time.`,
  invoiceLabel: 'Deposit',
  paymentConfirmed: 'Deposit received.',
  paymentRefunding:
    'The slot was released before your payment arrived, so the deposit is being refunded. Please pick another time.',
  checkoutHoldExpired: 'This hold has expired. Please book the slot again.',
  checkoutMismatch: 'This invoice is no longer valid.',
  tooManyHolds: 'You already have unpaid bookings. Pay or cancel them first.',

  slotTaken: 'Sorry, someone just took this slot. Please pick another time.',
  slotUnavailable: 'This time is no longer available. Please pick another one.',

  myBookingsTitle: '<b>Your upcoming bookings</b>',
  myBookingsEmpty: 'You have no upcoming bookings.',
  bookingButton: (p: { when: string; service: string }) => `${p.when} · ${p.service}`,
  bookingDetails: (p: {
    service: string;
    staff: string;
    when: string;
    price: string;
    status: string;
  }) => `<b>${p.service}</b>\n${p.staff}\n${p.when}\nPrice: ${p.price}\n${p.status}`,
  statusConfirmed: 'Confirmed',
  statusPending: 'Awaiting deposit payment',
  depositPaid: (p: { stars: number }) => `Deposit paid: ${p.stars} ⭐`,
  cancelButton: 'Cancel booking',
  rescheduleButton: 'Reschedule',
  cancelPrompt: (p: { free: boolean; deposit: boolean; hours: number }) =>
    p.free
      ? `Cancel this booking?${p.deposit ? ' Your deposit will be refunded.' : ''}`
      : `Less than ${p.hours}h left before the visit.${p.deposit ? ' The deposit will not be refunded.' : ''} Cancel anyway?`,
  cancelYes: 'Yes, cancel',
  cancelNo: 'Keep it',
  cancelled: (p: { refund: boolean }) =>
    `Booking cancelled.${p.refund ? ' Your deposit refund is on its way.' : ''}`,
  cancelNotAllowed: 'This booking can no longer be cancelled.',
  rescheduleNotAllowed: (p: { hours: number }) =>
    `Bookings can be moved until ${p.hours}h before the start. Please contact us.`,
  rescheduleChooseDate: (p: { service: string }) =>
    `<b>Reschedule: ${p.service}</b>\nPick a new day:`,
  rescheduleChooseTime: (p: { date: string }) => `<b>Reschedule</b>\n${p.date}\nPick a new time:`,
  rescheduleConfirm: (p: { from: string; to: string }) =>
    `Move your booking?\n\nFrom: ${p.from}\nTo: <b>${p.to}</b>`,
  rescheduled: (p: { when: string }) => `Done! Your booking is moved to <b>${p.when}</b>.`,

  reminder: (p: {
    inWhen: string;
    service: string;
    staff: string;
    time: string;
    address: string;
  }) => `Reminder: ${p.inWhen} at <b>${p.time}</b> — ${p.service} with ${p.staff}.\n${p.address}`,
  reminderTomorrow: 'tomorrow',
  reminderToday: 'today',
  reminderSoon: (p: { hours: number }) => `in ${p.hours}h`,
  waitlistOffer: (p: { service: string; date: string }) =>
    `Good news: a slot for <b>${p.service}</b> opened up on ${p.date}. Book it before someone else does!`,
  waitlistOfferButton: 'See free times',
  holdExpired: (p: { service: string; when: string }) =>
    `The hold for ${p.service} on ${p.when} expired because the deposit was not paid.`,
  depositRefunded: (p: { stars: number }) => `Your deposit of ${p.stars} ⭐ has been refunded.`,

  staffNewBooking: (p: { service: string; when: string; customer: string; staff: string }) =>
    `New booking: <b>${p.when}</b>\n${p.service} · ${p.staff}\nClient: ${p.customer}`,
  staffCancelled: (p: { service: string; when: string; customer: string; staff: string }) =>
    `Cancelled: <b>${p.when}</b>\n${p.service} · ${p.staff}\nClient: ${p.customer}`,
  staffRescheduled: (p: {
    service: string;
    from: string;
    to: string;
    customer: string;
    staff: string;
  }) => `Rescheduled: ${p.from} → <b>${p.to}</b>\n${p.service} · ${p.staff}\nClient: ${p.customer}`,
  cancelledByBusiness: (p: { service: string; when: string; refund: boolean }) =>
    `Unfortunately your booking for ${p.service} on ${p.when} was cancelled by the business.${p.refund ? ' Your deposit will be refunded.' : ''}`,
  agendaTitle: (p: { date: string }) => `<b>Agenda for ${p.date}</b>`,
  agendaNone: 'no bookings',
  agendaLine: (p: { time: string; service: string; customer: string; id: number; mark: string }) =>
    `${p.mark} ${p.time} ${p.service} — ${p.customer} #${p.id}`,
  agendaUsage: 'Usage: /agenda 2026-12-01 (or dd.mm, today, tomorrow)',
  notAuthorized: 'This command is only for staff.',
  ownerOnly: 'This command is only for the owner.',
  blockUsage:
    'Block time:\n<code>/block today 14:00-16:00</code>\n<code>/block 2026-12-01 all</code>\nOwners add a staff id: <code>/block tomorrow 10:00-12:00 oleh dentist</code>\n\nQuick options:',
  blockRestOfToday: (p: { staff: string }) => `${p.staff}: rest of today`,
  blockTomorrow: (p: { staff: string }) => `${p.staff}: all tomorrow`,
  blockDone: (p: { staff: string; from: string; to: string }) =>
    `Blocked ${p.staff}: ${p.from} – ${p.to}.`,
  blockConflicts: (p: { count: number; list: string }) =>
    `Heads up: ${p.count} existing booking(s) overlap this time. Contact the clients or cancel:\n${p.list}`,
  blockInvalid: 'Could not understand that. Check the date and time range.',
  stats: (p: {
    bookings: number;
    cancelled: number;
    revenue: string;
    noShow: string;
    hours: string;
  }) =>
    `<b>This week</b>\nBookings: ${p.bookings}\nCancelled: ${p.cancelled}\nRevenue estimate: ${p.revenue}\nNo-show rate: ${p.noShow}\nBusiest hours: ${p.hours}`,
  noData: 'n/a',
  markedCompleted: 'Marked as completed.',
  markedNoShow: 'Marked as no-show.',

  genericError: 'Something went wrong. Please try again.',
  outdatedButton: 'This button is outdated.',
  tooManyRequests: 'Too many requests, slow down a little.',

  cmdStart: 'Main menu',
  cmdBook: 'Book a visit',
  cmdMy: 'My bookings',
  cmdLanguage: 'Change language',
  cmdHelp: 'Help',
  cmdToday: 'Staff: today’s agenda',
  cmdAgenda: 'Staff: agenda for a date',
  cmdBlock: 'Staff: block time',
  cmdStats: 'Owner: weekly stats',
  miniAppButton: 'Book',
};

/** Shape every language must implement. */
export type Messages = typeof en;
