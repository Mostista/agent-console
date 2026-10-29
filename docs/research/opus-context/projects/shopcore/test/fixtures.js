'use strict';
const { Catalog } = require('../src/catalog');
const { Inventory } = require('../src/inventory');
const { EventBus } = require('../src/events');
const { OrderService } = require('../src/orders');
const { Cart } = require('../src/cart');

function makeCatalog() {
  const c = new Catalog();
  c.addProduct({
    sku: 'TSHIRT-01', name: 'Basic Tee', price: 1999, category: 'Apparel', weightGrams: 200, tags: ['cotton', 'summer'],
    variants: [{ code: 'S' }, { code: 'M' }, { code: 'L' }, { code: 'XL', priceDelta: 300, weightDelta: 50, label: 'Extra Large' }],
  });
  c.addProduct({ sku: 'MUG-01', name: 'Coffee Mug', price: 1250, category: 'Kitchen', weightGrams: 400, tags: ['ceramic'] });
  c.addProduct({ sku: 'BEANS-1KG', name: 'Coffee Beans 1kg', price: 2400, category: 'Grocery', weightGrams: 1000, tags: ['coffee'] });
  c.addProduct({ sku: 'LAMP-01', name: 'Desk Lamp', price: 4999, category: 'Home', weightGrams: 1800 });
  c.addProduct({ sku: 'BOOK-01', name: 'Novel', price: 1599, category: 'Books', weightGrams: 500 });
  c.addProduct({ sku: 'SOCKS-3', name: 'Socks 3-pack', price: 899, category: 'Apparel', weightGrams: 150 });
  return c;
}

function makeWorld({ region = 'US-CA', postalCode = '94105', method = 'standard', now } = {}) {
  const bus = new EventBus();
  const catalog = makeCatalog();
  const inventory = new Inventory({ bus });
  for (const sku of ['TSHIRT-01', 'MUG-01', 'BEANS-1KG', 'LAMP-01', 'BOOK-01', 'SOCKS-3']) {
    inventory.receive(sku, 'WH-SFO-01', 50);
    inventory.receive(sku, 'WH-JFK-01', 30);
  }
  let t = Date.parse('2026-10-29T12:00:00Z');
  const clock = () => (now ? now() : t++);
  const orders = new OrderService({ inventory, bus, clock });
  const cart = () => new Cart(catalog, { region, postalCode, method, now: () => Date.parse('2026-10-29T12:00:00Z') });
  return { bus, catalog, inventory, orders, cart };
}

module.exports = { makeCatalog, makeWorld };
