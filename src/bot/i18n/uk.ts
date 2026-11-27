import type { Messages } from './en.ts';

export const uk: Messages = {
  locale: 'uk',
  languagePrompt: 'Оберіть мову / Choose your language',
  languageSaved: 'Мову змінено на українську.',
  welcome: (p) =>
    `Вітаємо, ${p.name}! Це <b>${p.business}</b>.\nЗапишіться на візит у кілька дотиків.`,
  menuBook: 'Записатися',
  menuMyBookings: 'Мої записи',
  menuMiniApp: 'Відкрити застосунок',
  menuLanguage: 'Мова',
  menuInfo: 'Контакти',
  info: (p) => `<b>${p.business}</b>\n${p.address}\n${p.phone}`,
  help: 'Користуйтеся кнопками, або:\n/book — новий запис\n/my — ваші записи\n/language — змінити мову',
  back: '‹ Назад',
  mainMenuButton: 'Головне меню',

  chooseService: 'Оберіть послугу:',
  serviceButton: (p) => `${p.name} · ${p.minutes} хв · ${p.price}`,
  chooseStaff: (p) => `<b>${p.service}</b>\nДо кого бажаєте записатися?`,
  anyStaff: 'Будь-хто вільний',
  chooseDate: (p) =>
    `<b>${p.service}</b> · ${p.staff}\nОберіть день (активні лише дні з вільним часом):`,
  chooseTime: (p) => `<b>${p.service}</b> · ${p.staff}\n${p.date}\nОберіть час:`,
  noSlotsDay: (p) =>
    `На ${p.date} вільного часу немає. Станьте в чергу очікування — ми напишемо, якщо щось звільниться.`,
  joinWaitlist: 'Стати в чергу',
  waitlistJoined: (p) => `Ви в черзі очікування на ${p.date}. Напишемо, щойно звільниться час.`,
  waitlistAlready: (p) => `Ви вже в черзі очікування на ${p.date}.`,

  confirmCard: (p) =>
    `<b>Перевірте запис</b>\n\n${p.service}\n${p.staff}\n${p.date}, ${p.time} (${p.minutes} хв)\nВартість: ${p.price}`,
  depositNote: (p) =>
    `Потрібен депозит ${p.stars} ⭐. Час утримується ${p.minutes} хв, поки ви оплачуєте.`,
  confirmButton: 'Підтвердити',
  bookingConfirmed: (p) =>
    `<b>Ви записані!</b>\n${p.service}, майстер ${p.staff}\n${p.when}\n${p.address}\n\nМи нагадаємо перед візитом.`,
  bookingHeld: (p) =>
    `Час утримується ${p.minutes} хв. Оплатіть депозит ${p.stars} ⭐ нижче, щоб підтвердити запис.`,
  invoiceTitle: (p) => `Депозит: ${p.service}`,
  invoiceDescription: (p) => `${p.when}, майстер ${p.staff}. Повертається, якщо скасувати вчасно.`,
  invoiceLabel: 'Депозит',
  paymentConfirmed: 'Депозит отримано.',
  paymentRefunding:
    'Час було звільнено до надходження оплати, тому депозит повертається. Будь ласка, оберіть інший час.',
  checkoutHoldExpired: 'Час утримання минув. Будь ласка, запишіться ще раз.',
  checkoutMismatch: 'Цей рахунок більше не дійсний.',
  tooManyHolds: 'У вас уже є неоплачені записи. Спершу оплатіть або скасуйте їх.',

  slotTaken: 'На жаль, цей час щойно зайняли. Оберіть, будь ласка, інший.',
  slotUnavailable: 'Цей час уже недоступний. Оберіть, будь ласка, інший.',

  myBookingsTitle: '<b>Ваші найближчі записи</b>',
  myBookingsEmpty: 'У вас немає майбутніх записів.',
  bookingButton: (p) => `${p.when} · ${p.service}`,
  bookingDetails: (p) =>
    `<b>${p.service}</b>\n${p.staff}\n${p.when}\nВартість: ${p.price}\n${p.status}`,
  statusConfirmed: 'Підтверджено',
  statusPending: 'Очікує оплати депозиту',
  depositPaid: (p) => `Депозит сплачено: ${p.stars} ⭐`,
  cancelButton: 'Скасувати запис',
  rescheduleButton: 'Перенести',
  cancelPrompt: (p) =>
    p.free
      ? `Скасувати цей запис?${p.deposit ? ' Депозит буде повернено.' : ''}`
      : `До візиту менше ${p.hours} год.${p.deposit ? ' Депозит не повертається.' : ''} Все одно скасувати?`,
  cancelYes: 'Так, скасувати',
  cancelNo: 'Залишити',
  cancelled: (p) => `Запис скасовано.${p.refund ? ' Депозит повернемо найближчим часом.' : ''}`,
  cancelNotAllowed: 'Цей запис уже не можна скасувати.',
  rescheduleNotAllowed: (p) =>
    `Перенести запис можна не пізніше ніж за ${p.hours} год до початку. Зв’яжіться з нами.`,
  rescheduleChooseDate: (p) => `<b>Перенесення: ${p.service}</b>\nОберіть новий день:`,
  rescheduleChooseTime: (p) => `<b>Перенесення</b>\n${p.date}\nОберіть новий час:`,
  rescheduleConfirm: (p) => `Перенести запис?\n\nБуло: ${p.from}\nСтане: <b>${p.to}</b>`,
  rescheduled: (p) => `Готово! Запис перенесено на <b>${p.when}</b>.`,

  reminder: (p) =>
    `Нагадування: ${p.inWhen} о <b>${p.time}</b> — ${p.service}, майстер ${p.staff}.\n${p.address}`,
  reminderTomorrow: 'завтра',
  reminderToday: 'сьогодні',
  reminderSoon: (p) => `через ${p.hours} год`,
  waitlistOffer: (p) =>
    `Гарна новина: на ${p.date} звільнився час для «${p.service}». Встигніть записатися!`,
  waitlistOfferButton: 'Переглянути вільний час',
  holdExpired: (p) =>
    `Утримання часу для «${p.service}» (${p.when}) скасовано: депозит не сплачено.`,
  depositRefunded: (p) => `Депозит ${p.stars} ⭐ повернено.`,

  staffNewBooking: (p) =>
    `Новий запис: <b>${p.when}</b>\n${p.service} · ${p.staff}\nКлієнт: ${p.customer}`,
  staffCancelled: (p) =>
    `Скасовано: <b>${p.when}</b>\n${p.service} · ${p.staff}\nКлієнт: ${p.customer}`,
  staffRescheduled: (p) =>
    `Перенесено: ${p.from} → <b>${p.to}</b>\n${p.service} · ${p.staff}\nКлієнт: ${p.customer}`,
  cancelledByBusiness: (p) =>
    `На жаль, ваш запис «${p.service}» (${p.when}) скасовано закладом.${p.refund ? ' Депозит буде повернено.' : ''}`,
  agendaTitle: (p) => `<b>Розклад на ${p.date}</b>`,
  agendaNone: 'записів немає',
  agendaLine: (p) => `${p.mark} ${p.time} ${p.service} — ${p.customer} #${p.id}`,
  agendaUsage: 'Формат: /agenda 2026-12-01 (або дд.мм, today, tomorrow)',
  notAuthorized: 'Ця команда лише для персоналу.',
  ownerOnly: 'Ця команда лише для власника.',
  blockUsage:
    'Заблокувати час:\n<code>/block today 14:00-16:00</code>\n<code>/block 2026-12-01 all</code>\nВласник додає id майстра: <code>/block tomorrow 10:00-12:00 oleh стоматолог</code>\n\nШвидкі варіанти:',
  blockRestOfToday: (p) => `${p.staff}: решта дня`,
  blockTomorrow: (p) => `${p.staff}: весь завтрашній день`,
  blockDone: (p) => `Заблоковано ${p.staff}: ${p.from} – ${p.to}.`,
  blockConflicts: (p) =>
    `Увага: ${p.count} запис(ів) перетинаються з цим часом. Зв’яжіться з клієнтами або скасуйте:\n${p.list}`,
  blockInvalid: 'Не вдалося розібрати команду. Перевірте дату та час.',
  stats: (p) =>
    `<b>Цей тиждень</b>\nЗаписів: ${p.bookings}\nСкасовано: ${p.cancelled}\nОрієнтовний дохід: ${p.revenue}\nНеявки: ${p.noShow}\nНайзавантаженіші години: ${p.hours}`,
  noData: 'н/д',
  markedCompleted: 'Позначено як виконаний.',
  markedNoShow: 'Позначено як неявку.',

  genericError: 'Щось пішло не так. Спробуйте ще раз.',
  outdatedButton: 'Ця кнопка застаріла.',
  tooManyRequests: 'Забагато запитів, трохи повільніше.',

  cmdStart: 'Головне меню',
  cmdBook: 'Записатися',
  cmdMy: 'Мої записи',
  cmdLanguage: 'Змінити мову',
  cmdHelp: 'Допомога',
  cmdToday: 'Персонал: розклад на сьогодні',
  cmdAgenda: 'Персонал: розклад на дату',
  cmdBlock: 'Персонал: заблокувати час',
  cmdStats: 'Власник: статистика тижня',
  miniAppButton: 'Запис',
};
