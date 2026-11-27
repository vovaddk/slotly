import { DomainError } from './errors.ts';
import type { BusinessConfig, Role, Service, Staff, StaffChoice } from './types.ts';
import { ANY_STAFF } from './types.ts';

/** Read-only lookup over the business configuration. */
export class Catalog {
  readonly config: BusinessConfig;
  private readonly services: Map<string, Service>;
  private readonly staff: Map<string, Staff>;

  constructor(config: BusinessConfig) {
    this.config = config;
    this.services = new Map(config.services.map((s) => [s.id, s]));
    this.staff = new Map(config.staff.map((s) => [s.id, s]));
  }

  get timezone(): string {
    return this.config.business.timezone;
  }

  get rules() {
    return this.config.booking;
  }

  listServices(): Service[] {
    return this.config.services;
  }

  listStaff(): Staff[] {
    return this.config.staff;
  }

  findService(id: string): Service | undefined {
    return this.services.get(id);
  }

  findStaff(id: string): Staff | undefined {
    return this.staff.get(id);
  }

  service(id: string): Service {
    const s = this.services.get(id);
    if (!s) throw new DomainError('unknown_service', `Unknown service: ${id}`);
    return s;
  }

  staffMember(id: string): Staff {
    const s = this.staff.get(id);
    if (!s) throw new DomainError('unknown_staff', `Unknown staff: ${id}`);
    return s;
  }

  staffForService(serviceId: string): Staff[] {
    return this.config.staff.filter((s) => s.serviceIds.includes(serviceId));
  }

  /** Resolves a staff choice ("*" or an id) to the concrete candidates for a service. */
  candidates(serviceId: string, choice: StaffChoice): Staff[] {
    this.service(serviceId);
    if (choice === ANY_STAFF) return this.staffForService(serviceId);
    const staff = this.staffMember(choice);
    if (!staff.serviceIds.includes(serviceId)) {
      throw new DomainError('staff_does_not_provide_service');
    }
    return [staff];
  }

  roleOf(telegramId: number): Role {
    if (this.config.owners.includes(telegramId)) return { kind: 'owner' };
    const staff = this.config.staff.find((s) => s.telegramId === telegramId);
    if (staff) return { kind: 'staff', staffId: staff.id };
    return { kind: 'customer' };
  }

  /** Telegram IDs that should hear about bookings of this staff member: the member and all owners. */
  notificationRecipients(staffId: string): number[] {
    const ids = new Set<number>(this.config.owners);
    const member = this.staff.get(staffId);
    if (member?.telegramId) ids.add(member.telegramId);
    return [...ids];
  }
}
