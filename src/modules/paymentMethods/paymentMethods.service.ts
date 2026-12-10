import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectConnection } from '@nestjs/sequelize';
import { QueryTypes } from 'sequelize';
import { Sequelize } from 'sequelize-typescript';
import { type SqlErrorRule, writeAsUser } from '../../common/sqlFunction.js';
import type { AuthUser } from '../auth/auth.contract.js';
import { PERMISSION } from '../auth/permission.constant.js';
import { hasPermission } from '../auth/permission.policy.js';
import type {
  PaymentMethodResponse,
  PaymentMethodStatus,
} from './paymentMethods.contract.js';
import {
  PAYMENT_METHOD_COLUMNS,
  type PaymentMethodRow,
  toPaymentMethod,
} from './paymentMethods.entity.js';

const conflict = (code: string) => (message: string) =>
  new ConflictException({ code, message });
const nameTaken = () =>
  new ConflictException({
    code: 'payment_method_name_taken',
    message: 'Nama metode pembayaran sudah dipakai',
  });

/** The payment-method functions' `raise exception` messages → HTTP. Unmatched → logged 500. */
const WRITE_ERRORS: SqlErrorRule[] = [
  {
    messageStartsWith: 'Pengguna tidak memiliki akses',
    toException: (message) =>
      new ForbiddenException({ code: 'forbidden', message }),
  },
  {
    messageStartsWith: 'Metode pembayaran tidak ditemukan',
    toException: (message) =>
      new NotFoundException({ code: 'payment_method_not_found', message }),
  },
  // Cash and QRIS: "Cash dan QRIS tidak dapat dihapus" / "Metode bawaan tidak dapat diubah".
  {
    messageStartsWith: 'Cash dan QRIS',
    toException: conflict('payment_method_system'),
  },
  {
    messageStartsWith: 'Metode bawaan',
    toException: conflict('payment_method_system'),
  },
  {
    messageStartsWith: 'Nonaktifkan metode pembayaran terlebih dahulu',
    toException: conflict('payment_method_active'),
  },
  // "… tidak dapat dihapus" (delete) and "… tidak dapat diubah" (rename).
  {
    messageStartsWith: 'Metode yang sudah dipakai transaksi',
    toException: conflict('payment_method_in_use'),
  },
  {
    sqlState: '23505',
    messageIncludes: 'payment_methods_name_key',
    toException: nameTaken,
  },
  {
    sqlState: '23505',
    messageIncludes: 'payment_methods_name_ci',
    toException: nameTaken,
  },
  {
    sqlState: 'P0001',
    messageStartsWith: 'Nama metode pembayaran',
    toException: (message) =>
      new UnprocessableEntityException({
        code: 'validation_error',
        message,
        errors: [],
      }),
  },
];

@Injectable()
export class PaymentMethodsService {
  private readonly logger = new Logger(PaymentMethodsService.name);

  constructor(@InjectConnection() private readonly sequelize: Sequelize) {}

  /**
   * Same rule as the old row policy: every signed-in user sees active methods (the sale screen),
   * only `users.manage` sees inactive ones too. Ordered by name.
   */
  async findAll(
    status: PaymentMethodStatus | undefined,
    user: AuthUser,
  ): Promise<PaymentMethodResponse[]> {
    const includeInactive =
      status === 'all' && hasPermission(user, PERMISSION.USERS_MANAGE);
    const rows = await this.sequelize.query<PaymentMethodRow>(
      `select ${PAYMENT_METHOD_COLUMNS}
         from public.payment_methods m
        where m.is_active or :includeInactive
        order by lower(m.name), m.id`,
      { type: QueryTypes.SELECT, replacements: { includeInactive } },
    );
    return rows.map(toPaymentMethod);
  }

  async create(name: string, user: AuthUser): Promise<PaymentMethodResponse> {
    const id = await writeAsUser(
      this.sequelize,
      user.id,
      WRITE_ERRORS,
      async (transaction) => {
        const rows = await this.sequelize.query<{ id: string }>(
          'select public.create_payment_method(p_name => :name) as id',
          { type: QueryTypes.SELECT, transaction, replacements: { name } },
        );
        return rows[0].id;
      },
    );
    this.logger.log('Payment method created', {
      paymentMethodId: id,
      userId: user.id,
    });
    return this.findOne(id);
  }

  /** System methods and methods already used by a sale cannot be renamed (409). */
  async rename(
    paymentMethodId: string,
    name: string,
    user: AuthUser,
  ): Promise<PaymentMethodResponse> {
    await writeAsUser(this.sequelize, user.id, WRITE_ERRORS, (transaction) =>
      this.sequelize.query(
        `select public.update_payment_method(
           p_method_id => cast(:paymentMethodId as uuid), p_name => :name)`,
        {
          type: QueryTypes.SELECT,
          transaction,
          replacements: { paymentMethodId, name },
        },
      ),
    );
    return this.findOne(paymentMethodId);
  }

  async setActive(
    paymentMethodId: string,
    isActive: boolean,
    user: AuthUser,
  ): Promise<PaymentMethodResponse> {
    await writeAsUser(this.sequelize, user.id, WRITE_ERRORS, (transaction) =>
      this.sequelize.query(
        `select public.set_payment_method_active(
           p_method_id => cast(:paymentMethodId as uuid), p_is_active => :isActive)`,
        {
          type: QueryTypes.SELECT,
          transaction,
          replacements: { paymentMethodId, isActive },
        },
      ),
    );
    return this.findOne(paymentMethodId);
  }

  /** Only inactive, unused, non-system methods (409 otherwise). */
  async delete(paymentMethodId: string, user: AuthUser): Promise<void> {
    await writeAsUser(this.sequelize, user.id, WRITE_ERRORS, (transaction) =>
      this.sequelize.query(
        'select public.delete_payment_method(p_method_id => cast(:paymentMethodId as uuid))',
        {
          type: QueryTypes.SELECT,
          transaction,
          replacements: { paymentMethodId },
        },
      ),
    );
    this.logger.log('Payment method deleted', {
      paymentMethodId,
      userId: user.id,
    });
  }

  private async findOne(
    paymentMethodId: string,
  ): Promise<PaymentMethodResponse> {
    const rows = await this.sequelize.query<PaymentMethodRow>(
      `select ${PAYMENT_METHOD_COLUMNS} from public.payment_methods m where m.id = :paymentMethodId`,
      { type: QueryTypes.SELECT, replacements: { paymentMethodId } },
    );
    if (!rows[0]) {
      throw new NotFoundException({
        code: 'payment_method_not_found',
        message: 'Metode pembayaran tidak ditemukan',
      });
    }
    return toPaymentMethod(rows[0]);
  }
}
