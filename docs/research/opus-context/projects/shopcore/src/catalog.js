'use strict';
// Product catalog: products with variants, categories, tags and simple search.

const { toCents } = require('./money');

class CatalogError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CatalogError';
  }
}

function normalizeCategory(category) {
  if (typeof category !== 'string' || !category.trim()) throw new CatalogError('category is required');
  return category.trim().toLowerCase().replace(/\s+/g, '-');
}

function normalizeSku(sku) {
  if (typeof sku !== 'string' || !/^[A-Za-z0-9-]{3,32}$/.test(sku)) throw new CatalogError(`invalid sku ${sku}`);
  return sku.toUpperCase();
}

class Catalog {
  constructor() {
    this.products = new Map(); // sku -> product
    this.byCategory = new Map(); // category -> Set(sku)
  }

  addProduct({ sku, name, price, category, weightGrams = 0, tags = [], variants = [] }) {
    const key = normalizeSku(sku);
    if (this.products.has(key)) throw new CatalogError(`duplicate sku ${key}`);
    if (typeof name !== 'string' || !name.trim()) throw new CatalogError('name is required');
    const priceCents = Number.isInteger(price) ? price : toCents(price);
    if (priceCents < 0) throw new CatalogError('price must be >= 0');
    if (!Number.isInteger(weightGrams) || weightGrams < 0) throw new CatalogError('weightGrams must be a non-negative integer');
    const product = {
      sku: key,
      name: name.trim(),
      priceCents,
      category: normalizeCategory(category),
      weightGrams,
      tags: [...new Set(tags.map((t) => String(t).toLowerCase()))],
      variants: new Map(),
      active: true,
    };
    for (const v of variants) this._addVariant(product, v);
    this.products.set(key, product);
    if (!this.byCategory.has(product.category)) this.byCategory.set(product.category, new Set());
    this.byCategory.get(product.category).add(key);
    return product;
  }

  _addVariant(product, { code, priceDelta = 0, weightDelta = 0, label }) {
    if (typeof code !== 'string' || !code) throw new CatalogError('variant code is required');
    const c = code.toUpperCase();
    if (product.variants.has(c)) throw new CatalogError(`duplicate variant ${c} for ${product.sku}`);
    product.variants.set(c, { code: c, priceDelta, weightDelta, label: label || c });
  }

  addVariant(sku, variant) {
    const p = this.get(sku);
    this._addVariant(p, variant);
    return p.variants.get(variant.code.toUpperCase());
  }

  has(sku) {
    try {
      return this.products.has(normalizeSku(sku));
    } catch {
      return false;
    }
  }

  get(sku) {
    const p = this.products.get(normalizeSku(sku));
    if (!p) throw new CatalogError(`unknown sku ${sku}`);
    return p;
  }

  // Resolve a line reference like "TSHIRT-01" or "TSHIRT-01:XL" to a concrete priced item.
  resolve(ref) {
    const [sku, variantCode] = String(ref).split(':');
    const p = this.get(sku);
    if (!p.active) throw new CatalogError(`product ${p.sku} is not active`);
    if (!variantCode) {
      return { sku: p.sku, variant: null, name: p.name, unitPrice: p.priceCents, weightGrams: p.weightGrams, category: p.category };
    }
    const v = p.variants.get(variantCode.toUpperCase());
    if (!v) throw new CatalogError(`unknown variant ${variantCode} for ${p.sku}`);
    return {
      sku: p.sku,
      variant: v.code,
      name: `${p.name} (${v.label})`,
      unitPrice: p.priceCents + v.priceDelta,
      weightGrams: p.weightGrams + v.weightDelta,
      category: p.category,
    };
  }

  deactivate(sku) {
    this.get(sku).active = false;
  }

  listCategory(category) {
    const set = this.byCategory.get(normalizeCategory(category));
    return set ? [...set].map((s) => this.products.get(s)) : [];
  }

  search(query, { category, tag, activeOnly = true } = {}) {
    const q = String(query || '').toLowerCase().trim();
    const out = [];
    for (const p of this.products.values()) {
      if (activeOnly && !p.active) continue;
      if (category && p.category !== normalizeCategory(category)) continue;
      if (tag && !p.tags.includes(String(tag).toLowerCase())) continue;
      if (q && !p.name.toLowerCase().includes(q) && !p.sku.toLowerCase().includes(q)) continue;
      out.push(p);
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  size() {
    return this.products.size;
  }
}

module.exports = { Catalog, CatalogError, normalizeCategory, normalizeSku };
