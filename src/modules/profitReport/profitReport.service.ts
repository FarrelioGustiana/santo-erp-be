import {
  ForbiddenException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectConnection } from '@nestjs/sequelize';
import { QueryTypes } from 'sequelize';
import { Sequelize } from 'sequelize-typescript';
import { DEFAULT_LIMIT } from '../../common/common.contract.js';
import { assertDayRange } from '../../common/dateRange.js';
import { escapeLike, paginate, searchTokens } from '../../common/pagination.js';
import { type SqlErrorRule, writeAsUser } from '../../common/sqlFunction.js';
import type { AuthUser } from '../auth/auth.contract.js';
import type {
  ProfitReportRequest,
  ProfitReportResponse,
} from './profitReport.contract.js';
import {
  type ProfitReportRow,
  type ProfitReportSort,
  type ProfitReportStatus,
  toProfitReportItem,
} from './profitReport.entity.js';

const REPORT_ERRORS: SqlErrorRule[] = [
  {
    messageStartsWith: 'Laporan keuntungan hanya tersedia untuk Owner',
    toException: (message) =>
      new ForbiddenException({ code: 'forbidden', message }),
  },
  {
    sqlState: 'P0001',
    messageStartsWith: 'Rentang tanggal tidak valid',
    toException: (message) =>
      new UnprocessableEntityException({ code: 'validation_error', message }),
  },
];

/** Fixed SQL per option; user text never reaches these. Ties broken by name, then id. */
const ORDER_BY: Record<ProfitReportSort, string> = {
  'profit-desc': 'gross_profit desc nulls last',
  'revenue-desc': 'revenue desc',
  'margin-desc': 'margin_percent desc nulls last',
  name: 'lower(product_name)',
};

const STATUS_FILTER: Record<ProfitReportStatus, string> = {
  all: 'true',
  available: 'cost_available',
  missing: 'not cost_available',
  deleted: 'product_id is null',
};

type ReportQueryRow = {
  count: number;
  summary: {
    product_count: number;
    all_revenue: number | string;
    complete_revenue: number | string;
    incomplete_revenue: number | string;
    gross_profit: number | string;
    incomplete_product_count: number;
  };
  rows: ProfitReportRow[];
};

/**
 * Owner profit report (step 7, round 5). `get_owner_profit_report` runs once, as the owner
 * (strategy A); filtering, sorting, paging and the period totals happen in the same query.
 */
@Injectable()
export class ProfitReportService {
  constructor(@InjectConnection() private readonly sequelize: Sequelize) {}

  async findAll(
    params: ProfitReportRequest,
    user: AuthUser,
  ): Promise<ProfitReportResponse> {
    assertDayRange(params.from, params.to);
    const limit = params.limit ?? DEFAULT_LIMIT;
    const offset = params.offset ?? 0;

    const conditions = [STATUS_FILTER[params.status ?? 'all']];
    const replacements: Record<string, unknown> = {
      from: params.from,
      to: params.to,
      limit,
      offset,
    };
    searchTokens(params.search).forEach((token, index) => {
      conditions.push(`product_name ilike :token${index}`);
      replacements[`token${index}`] = `%${escapeLike(token)}%`;
    });
    const order = `${ORDER_BY[params.sort ?? 'profit-desc']}, lower(product_name), product_name, product_id`;

    const result = await writeAsUser(
      this.sequelize,
      user.id,
      REPORT_ERRORS,
      async (transaction) => {
        const rows = await this.sequelize.query<ReportQueryRow>(
          `with report as materialized (
             select * from public.get_owner_profit_report(
               p_from => cast(:from as date), p_to => cast(:to as date))
           ),
           filtered as (select * from report where ${conditions.join(' and ')}),
           page as (
             select filtered.*, row_number() over (order by ${order}) as rn
               from filtered
              order by rn
              limit :limit offset :offset
           )
           select
             (select count(*)::int from filtered) as count,
             (select json_build_object(
                'product_count', count(*)::int,
                'all_revenue', coalesce(sum(revenue), 0),
                'complete_revenue', coalesce(sum(revenue) filter (where cost_available), 0),
                'incomplete_revenue', coalesce(sum(revenue) filter (where not cost_available), 0),
                'gross_profit', coalesce(sum(gross_profit) filter (where cost_available), 0),
                'incomplete_product_count', (count(*) filter (where not cost_available))::int)
                from report) as summary,
             coalesce((select json_agg(page order by rn) from page), '[]') as rows`,
          { type: QueryTypes.SELECT, replacements, transaction },
        );
        return rows[0];
      },
    );

    const completeRevenue = Number(result.summary.complete_revenue);
    const grossProfit = Number(result.summary.gross_profit);
    return {
      ...paginate(result.count, limit, offset),
      summary: {
        productCount: result.summary.product_count,
        allRevenue: Number(result.summary.all_revenue),
        completeRevenue,
        incompleteRevenue: Number(result.summary.incomplete_revenue),
        grossProfit,
        marginPercent:
          completeRevenue > 0
            ? Math.round((grossProfit / completeRevenue) * 10_000) / 100
            : null,
        incompleteProductCount: result.summary.incomplete_product_count,
      },
      results: result.rows.map(toProfitReportItem),
    };
  }
}
