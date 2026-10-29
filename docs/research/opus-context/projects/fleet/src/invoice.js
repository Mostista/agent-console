'use strict';
// Final invoice for a completed rental.
//
// Lines (all cents): rental (rates.quoteRental().rental), one-way fee, late fee, fuel fee,
// mileage fee, loyalty discount (negative, only against the rental line).
// Tax: BRANCH_TAX[branch] percent of (rental - loyalty discount + one-way + late + mileage).
// Fuel is NOT taxed (it is a pass-through cost). Tax is rounded once on the taxable sum.
// After the invoice is built the customer earns loyalty points on (rental - loyalty discount).

const rates = require('./rates');
const fees = require('./fees');

const BRANCH_TAX = { SFO: 8.625, LAX: 9.5, JFK: 8.875, ORD: 10.25, DEN: 8.81, SEA: 10.1 };

class InvoiceError extends Error {
  constructor(message) {
    super(message);
    this.name = 'InvoiceError';
  }
}

function buildInvoice({ booking, vehicle, returnedAt, returnFuelEighths, pickupFuelEighths = 8, drivenKm, loyalty = null, redeemPoints = false }) {
  const taxRate = BRANCH_TAX[booking.pickupBranch];
  if (taxRate === undefined) throw new InvoiceError(`no tax rate for branch ${booking.pickupBranch}`);
  const q = rates.quoteRental({ vehicleClass: vehicle.vehicleClass, start: booking.start, end: booking.end, pickupBranch: booking.pickupBranch, returnBranch: booking.returnBranch });
  const late = fees.lateFee(vehicle.vehicleClass, Date.parse(booking.end), Date.parse(returnedAt));
  const fuel = fees.fuelFee(vehicle.tankLiters, pickupFuelEighths, returnFuelEighths);
  const miles = fees.mileageFee(vehicle.vehicleClass, q.days, drivenKm);
  let loyaltyDiscount = 0;
  const member = loyalty && loyalty.isMember(booking.customerId);
  if (member && redeemPoints) loyaltyDiscount = loyalty.redeem(booking.customerId, q.rental).discount;
  const lines = [
    { code: 'RENTAL', amount: q.rental, taxable: true },
    { code: 'ONE_WAY', amount: q.oneWayFee, taxable: true },
    { code: 'LATE', amount: late.amount, taxable: true },
    { code: 'FUEL', amount: fuel.amount, taxable: false },
    { code: 'MILEAGE', amount: miles.amount, taxable: true },
    { code: 'LOYALTY', amount: -loyaltyDiscount, taxable: true },
  ].filter((l) => l.amount !== 0 || l.code === 'RENTAL');
  const taxable = lines.filter((l) => l.taxable).reduce((a, l) => a + l.amount, 0);
  const tax = Math.round((taxable * taxRate) / 100);
  const subtotal = lines.reduce((a, l) => a + l.amount, 0);
  let pointsEarned = 0;
  if (member) {
    const at = Date.parse(returnedAt);
    pointsEarned = loyalty.earn(booking.customerId, q.rental - loyaltyDiscount, at);
    loyalty.recordSpend(booking.customerId, subtotal + tax, at);
  }
  return { bookingId: booking.id, days: q.days, lines, taxRate, tax, subtotal, total: subtotal + tax, pointsEarned };
}

module.exports = { BRANCH_TAX, InvoiceError, buildInvoice };
