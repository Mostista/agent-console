'use strict';
// Fleet registry: vehicles, their class, home branch, odometer and status.

const CLASSES = ['economy', 'compact', 'suv', 'van', 'luxury'];
const STATUSES = ['available', 'maintenance', 'retired'];

class FleetError extends Error {
  constructor(message, code = 'FLEET') {
    super(message);
    this.name = 'FleetError';
    this.code = code;
  }
}

class Fleet {
  constructor() {
    this.vehicles = new Map();
  }

  add({ id, model, vehicleClass, branch, odometerKm = 0, tankLiters = 50, inServiceSince }) {
    if (!/^V\d{3,}$/.test(id || '')) throw new FleetError(`invalid vehicle id ${id}`, 'BAD_ID');
    if (this.vehicles.has(id)) throw new FleetError(`duplicate vehicle ${id}`, 'DUPLICATE');
    if (!CLASSES.includes(vehicleClass)) throw new FleetError(`unknown class ${vehicleClass}`, 'BAD_CLASS');
    if (!branch) throw new FleetError('branch is required', 'NO_BRANCH');
    const v = {
      id, model, vehicleClass, branch, odometerKm, tankLiters,
      inServiceSince: inServiceSince || '2024-01-01',
      status: 'available',
      lastServiceKm: odometerKm,
      lastServiceDate: inServiceSince || '2024-01-01',
    };
    this.vehicles.set(id, v);
    return v;
  }

  get(id) {
    const v = this.vehicles.get(id);
    if (!v) throw new FleetError(`unknown vehicle ${id}`, 'UNKNOWN');
    return v;
  }

  setStatus(id, status) {
    if (!STATUSES.includes(status)) throw new FleetError(`unknown status ${status}`, 'BAD_STATUS');
    const v = this.get(id);
    if (v.status === 'retired') throw new FleetError(`${id} is retired`, 'RETIRED');
    v.status = status;
    return v;
  }

  recordOdometer(id, km) {
    const v = this.get(id);
    if (!Number.isInteger(km) || km < v.odometerKm) throw new FleetError(`odometer cannot go backwards (${v.odometerKm} -> ${km})`, 'BAD_ODOMETER');
    v.odometerKm = km;
    return v;
  }

  find({ vehicleClass, branch, status = 'available' } = {}) {
    return [...this.vehicles.values()]
      .filter((v) => (!vehicleClass || v.vehicleClass === vehicleClass) && (!branch || v.branch === branch) && (!status || v.status === status))
      .sort((a, b) => a.odometerKm - b.odometerKm || a.id.localeCompare(b.id));
  }

  transfer(id, branch) {
    const v = this.get(id);
    if (v.status !== 'available') throw new FleetError(`${id} is not available`, 'NOT_AVAILABLE');
    v.branch = branch;
    return v;
  }
}

module.exports = { Fleet, FleetError, CLASSES, STATUSES };
