/**
 * `public.products`, read with parameterised SQL rather than a sequelize-typescript model: the
 * project targets ES2023, whose class fields would shadow Sequelize's attribute getters, and the
 * catalog query picks `buy_price` per caller.
 */
export type ProductRow = {
  id: string;
  name: string;
  image_path: string | null;
  original_image_path: string | null;
  rack_number: string | null;
  /** numeric(12,2) comes back from pg as a string; null when the caller may not see costs. */
  buy_price: string | null;
  sell_price: string;
  workshop_price: string;
  wholesale_price: string;
  wholesale_minimum_quantity: number;
  stock: number;
  minimum_stock: number;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
};

/** Plain product, with numbers as numbers. */
export type ProductProperties = {
  id: string;
  name: string;
  imagePath: string | null;
  originalImagePath: string | null;
  rackNumber: string | null;
  buyPrice: number | null;
  sellPrice: number;
  workshopPrice: number;
  wholesalePrice: number;
  wholesaleMinimumQuantity: number;
  stock: number;
  minimumStock: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
};

/**
 * The columns of the old `product_catalog` view. `buy_price` is only selected when `withCost`
 * (permission `products.view_cost`), as the view did.
 */
export function productColumns(withCost: boolean): string {
  return [
    'p.id',
    'p.name',
    'p.image_path',
    'p.original_image_path',
    'p.rack_number',
    withCost ? 'p.buy_price' : 'cast(null as numeric) as buy_price',
    'p.sell_price',
    'p.workshop_price',
    'p.wholesale_price',
    'p.wholesale_minimum_quantity',
    'p.stock',
    'p.minimum_stock',
    'p.is_active',
    'p.created_at',
    'p.updated_at',
  ].join(', ');
}

export function toProduct(row: ProductRow): ProductProperties {
  return {
    id: row.id,
    name: row.name,
    imagePath: row.image_path,
    originalImagePath: row.original_image_path,
    rackNumber: row.rack_number,
    buyPrice: row.buy_price === null ? null : Number(row.buy_price),
    sellPrice: Number(row.sell_price),
    workshopPrice: Number(row.workshop_price),
    wholesalePrice: Number(row.wholesale_price),
    wholesaleMinimumQuantity: row.wholesale_minimum_quantity,
    stock: row.stock,
    minimumStock: row.minimum_stock,
    isActive: row.is_active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
