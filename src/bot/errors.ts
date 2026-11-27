import type { DomainError } from '../domain/errors.ts';
import type { Messages } from './i18n/index.ts';

export function domainErrorText(t: Messages, err: DomainError): string {
  switch (err.code) {
    case 'slot_taken':
      return t.slotTaken;
    case 'slot_unavailable':
      return t.slotUnavailable;
    case 'cancel_not_allowed':
      return t.cancelNotAllowed;
    case 'reschedule_not_allowed':
      return t.cancelNotAllowed;
    case 'hold_expired':
      return t.checkoutHoldExpired;
    case 'payment_mismatch':
      return t.checkoutMismatch;
    case 'too_many_holds':
      return t.tooManyHolds;
    case 'forbidden':
      return t.notAuthorized;
    case 'not_found':
    case 'unknown_service':
    case 'unknown_staff':
    case 'staff_does_not_provide_service':
    case 'invalid_input':
      return t.outdatedButton;
  }
}
