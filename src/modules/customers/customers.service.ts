import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectConnection } from '@nestjs/sequelize';
import { QueryTypes } from 'sequelize';
import { Sequelize } from 'sequelize-typescript';
import { DEFAULT_LIMIT } from '../../common/common.contract.js';
import { escapeLike, paginate, searchTokens } from '../../common/pagination.js';
import type { AuthUser } from '../auth/auth.contract.js';
import type {
  CustomerCreateRequest,
  CustomerFindAllRequest,
  CustomerFindAllResponse,
  CustomerResponse,
  CustomerUpdateRequest,
} from './customers.contract.js';
import {
  CUSTOMER_COLUMNS,
  CUSTOMER_RETURNING,
  type CustomerRow,
  toCustomer,
} from './customers.entity.js';

/**
 * Customers were written straight to the table by the old app (no SQL function, no trigger), so
 * these are plain parameterised statements; the routes check `customers.view` / `customers.manage`.
 */
@Injectable()
export class CustomersService {
  private readonly logger = new Logger(CustomersService.name);

  constructor(@InjectConnection() private readonly sequelize: Sequelize) {}

  /** Active customers first, then by name (old CustomerManagement order). */
  async findAll(
    params: CustomerFindAllRequest,
  ): Promise<CustomerFindAllResponse> {
    const limit = params.limit ?? DEFAULT_LIMIT;
    const offset = params.offset ?? 0;

    const conditions: string[] = ['true'];
    const replacements: Record<string, unknown> = { limit, offset };

    if (params.status === 'active') conditions.push('c.is_active');
    if (params.status === 'inactive') conditions.push('not c.is_active');
    if (params.customerType) {
      conditions.push('c.customer_type = :customerType');
      replacements.customerType = params.customerType;
    }
    searchTokens(params.search).forEach((token, index) => {
      conditions.push(`c.name ilike :token${index}`);
      replacements[`token${index}`] = `%${escapeLike(token)}%`;
    });

    const where = conditions.join(' and ');
    const [countRows, rows] = await Promise.all([
      this.sequelize.query<{ count: number }>(
        `select count(*)::int as count from public.customers c where ${where}`,
        { type: QueryTypes.SELECT, replacements },
      ),
      this.sequelize.query<CustomerRow>(
        `select ${CUSTOMER_COLUMNS}
           from public.customers c
          where ${where}
          order by c.is_active desc, lower(c.name) asc, c.id asc
          limit :limit offset :offset`,
        { type: QueryTypes.SELECT, replacements },
      ),
    ]);

    return {
      ...paginate(countRows[0]?.count ?? 0, limit, offset),
      results: rows.map(toCustomer),
    };
  }

  async findOne(customerId: string): Promise<CustomerResponse> {
    const rows = await this.sequelize.query<CustomerRow>(
      `select ${CUSTOMER_COLUMNS} from public.customers c where c.id = :customerId`,
      { type: QueryTypes.SELECT, replacements: { customerId } },
    );
    if (!rows[0]) throw notFound();
    return toCustomer(rows[0]);
  }

  async create(
    params: CustomerCreateRequest,
    user: AuthUser,
  ): Promise<CustomerResponse> {
    const rows = await this.sequelize.query<CustomerRow>(
      `insert into public.customers (name, customer_type, phone, address, notes, created_by)
       values (:name, :customerType, :phone, :address, :notes, :userId)
       returning ${CUSTOMER_RETURNING}`,
      {
        type: QueryTypes.SELECT,
        replacements: { ...fields(params), userId: user.id },
      },
    );
    this.logger.log('Customer created', {
      customerId: rows[0].id,
      userId: user.id,
    });
    return toCustomer(rows[0]);
  }

  async update(
    customerId: string,
    params: CustomerUpdateRequest,
  ): Promise<CustomerResponse> {
    const rows = await this.sequelize.query<CustomerRow>(
      `update public.customers
          set name = :name, customer_type = :customerType, phone = :phone,
              address = :address, notes = :notes, updated_at = now()
        where id = :customerId
       returning ${CUSTOMER_RETURNING}`,
      {
        type: QueryTypes.SELECT,
        replacements: { ...fields(params), customerId },
      },
    );
    if (!rows[0]) throw notFound();
    return toCustomer(rows[0]);
  }

  /** Inactive customers stay on old sales but are not offered on the sale screen. */
  async setActive(
    customerId: string,
    isActive: boolean,
  ): Promise<CustomerResponse> {
    const rows = await this.sequelize.query<CustomerRow>(
      `update public.customers set is_active = :isActive, updated_at = now()
        where id = :customerId
       returning ${CUSTOMER_RETURNING}`,
      { type: QueryTypes.SELECT, replacements: { customerId, isActive } },
    );
    if (!rows[0]) throw notFound();
    return toCustomer(rows[0]);
  }
}

function fields(params: CustomerCreateRequest): Record<string, unknown> {
  return {
    name: params.name,
    customerType: params.customerType ?? 'umum',
    phone: params.phone || null,
    address: params.address || null,
    notes: params.notes || null,
  };
}

function notFound(): NotFoundException {
  return new NotFoundException({
    code: 'customer_not_found',
    message: 'Pelanggan tidak ditemukan',
  });
}
