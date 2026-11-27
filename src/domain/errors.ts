export type DomainErrorCode =
  | 'not_found'
  | 'forbidden'
  | 'unknown_service'
  | 'unknown_staff'
  | 'staff_does_not_provide_service'
  | 'slot_unavailable'
  | 'slot_taken'
  | 'cancel_not_allowed'
  | 'reschedule_not_allowed'
  | 'hold_expired'
  | 'payment_mismatch'
  | 'too_many_holds'
  | 'invalid_input';

/** Expected business-rule failure. Handlers translate the code into a user-facing message. */
export class DomainError extends Error {
  readonly code: DomainErrorCode;

  constructor(code: DomainErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'DomainError';
    this.code = code;
  }
}

export function isDomainError(err: unknown, code?: DomainErrorCode): err is DomainError {
  return err instanceof DomainError && (code === undefined || err.code === code);
}
