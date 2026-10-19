import { describe, expect, it } from 'vitest';
import {
  areaEditOps,
  areaSnapshot,
  groupOps,
  moveOps,
  ungroupOps,
  updateAreaOp,
  nextOrdinal,
  templateAreaOps,
} from './area-ops';
import { AREA_BILLING, AREA_CRM, CUSTOMERS, ORDERS, SECRET, fixtureModel } from './model-fixture';

const model = fixtureModel();
const billing = model.objects.area[AREA_BILLING];
if (billing === undefined) throw new Error('fixture');

describe('group', () => {
  const area = { id: 'new', name: 'Area 1', color: 'area-3', ordinal: 2 };

  it('is one batch: create the area, then point each table at it with its version', () => {
    const ops = groupOps(model, [ORDERS, CUSTOMERS], area);
    expect(ops).toEqual([
      {
        op: 'create',
        type: 'area',
        object: { ...area, engineProps: {} },
      },
      {
        op: 'update',
        type: 'entity',
        id: ORDERS,
        expectedVersion: 1,
        patch: { areaId: 'new' },
      },
      {
        op: 'update',
        type: 'entity',
        id: CUSTOMERS,
        expectedVersion: 1,
        patch: { areaId: 'new' },
      },
    ]);
  });

  it('never writes a stub: the API would refuse it and the viewer cannot see it', () => {
    const ops = groupOps(model, [SECRET, ORDERS], area);
    expect(ops.map((op) => (op.op === 'update' ? op.id : op.op))).toEqual(['create', ORDERS]);
  });
});

describe('move', () => {
  it('writes only the tables whose area actually changes', () => {
    const ops = moveOps(model, [ORDERS, CUSTOMERS], AREA_BILLING);
    expect(ops.map((op) => op.id)).toEqual([CUSTOMERS]);
  });

  it('leaves every area with areaId null', () => {
    const ops = moveOps(model, [ORDERS], null);
    expect(ops).toHaveLength(1);
    expect(ops[0]?.patch).toEqual({ areaId: null });
  });

  it('is empty when nothing changes, so no batch and no revision', () => {
    expect(moveOps(model, [ORDERS], AREA_BILLING)).toEqual([]);
    expect(moveOps(model, [], null)).toEqual([]);
  });
});

describe('ungroup', () => {
  it('releases each member, keeps the tables, and deletes the area last', () => {
    const ops = ungroupOps(model, billing);
    expect(ops).toEqual([
      {
        op: 'update',
        type: 'entity',
        id: ORDERS,
        expectedVersion: 1,
        patch: { areaId: null },
      },
      { op: 'delete', type: 'area', id: AREA_BILLING, expectedVersion: billing.version },
    ]);
  });

  it('does not touch another area’s tables', () => {
    const crm = model.objects.area[AREA_CRM];
    if (crm === undefined) throw new Error('fixture');
    expect(ungroupOps(model, crm).map((op) => op.id)).toEqual([CUSTOMERS, AREA_CRM]);
  });
});

describe('area edits', () => {
  it('rename and recolour carry the version they were rendered from', () => {
    expect(updateAreaOp(billing, { name: 'Money' })).toEqual({
      op: 'update',
      type: 'area',
      id: AREA_BILLING,
      expectedVersion: billing.version,
      patch: { name: 'Money' },
    });
    expect(updateAreaOp(billing, { color: 'area-4' }).patch).toEqual({ color: 'area-4' });
  });

  it('a new area goes last in the legend', () => {
    expect(nextOrdinal([])).toBe(0);
    expect(nextOrdinal(Object.values(model.objects.area))).toBe(2);
  });
});

describe('undo and redo (areaEditOps)', () => {
  const crm = model.objects.area[AREA_CRM];
  if (crm === undefined) throw new Error('fixture');
  const fresh = { id: 'new', name: 'Area 3', color: 'area-3', ordinal: 2 };

  it('undoes a group: tables back to their old areas, then the new area deleted', () => {
    const grouped = fixtureModel();
    grouped.objects.area.new = { ...billing, ...fresh, version: 1 };
    for (const id of [ORDERS, CUSTOMERS]) {
      const e = grouped.objects.entity[id];
      if (e !== undefined) grouped.objects.entity[id] = { ...e, areaId: 'new', version: 7 };
    }
    const edit = {
      label: 'Group into area',
      tables: [
        { id: ORDERS, before: AREA_BILLING, after: 'new' },
        { id: CUSTOMERS, before: AREA_CRM, after: 'new' },
      ],
      area: { before: null, after: fresh },
    };
    expect(areaEditOps(grouped, edit, 'before')).toEqual([
      {
        op: 'update',
        type: 'entity',
        id: ORDERS,
        expectedVersion: 7,
        patch: { areaId: AREA_BILLING },
      },
      {
        op: 'update',
        type: 'entity',
        id: CUSTOMERS,
        expectedVersion: 7,
        patch: { areaId: AREA_CRM },
      },
      { op: 'delete', type: 'area', id: 'new', expectedVersion: 1 },
    ]);
    // Redo against the undone model recreates the same area.
    expect(areaEditOps(model, edit, 'after')[0]).toEqual({
      op: 'create',
      type: 'area',
      object: { ...fresh, engineProps: {} },
    });
  });

  it('undoes an ungroup by recreating the area with its id and members', () => {
    const ungrouped = fixtureModel();
    ungrouped.objects.area = Object.fromEntries(
      Object.entries(ungrouped.objects.area).filter(([id]) => id !== AREA_CRM),
    );
    const e = ungrouped.objects.entity[CUSTOMERS];
    if (e !== undefined) ungrouped.objects.entity[CUSTOMERS] = { ...e, areaId: null };
    const ops = areaEditOps(
      ungrouped,
      {
        label: 'Ungroup area',
        tables: [{ id: CUSTOMERS, before: AREA_CRM, after: null }],
        area: { before: areaSnapshot(crm), after: null },
      },
      'before',
    );
    expect(ops.map((op) => (op as { op: string }).op)).toEqual(['create', 'update']);
    expect(ops[0]).toMatchObject({ object: { id: AREA_CRM, name: 'CRM' } });
  });

  it('undoes a rename with only the changed attribute, and skips stubs and no-ops', () => {
    const before = areaSnapshot(billing);
    const renamed = fixtureModel();
    renamed.objects.area[AREA_BILLING] = { ...billing, name: 'Money', version: 4 };
    expect(
      areaEditOps(
        renamed,
        { label: 'Rename area', tables: [], area: { before, after: { ...before, name: 'Money' } } },
        'before',
      ),
    ).toEqual([updateAreaOp({ ...billing, version: 4 }, { name: 'Billing' })]);
    expect(
      areaEditOps(
        model,
        {
          label: 'Add to area',
          tables: [
            { id: SECRET, before: null, after: AREA_CRM },
            { id: ORDERS, before: null, after: AREA_BILLING },
          ],
        },
        'after',
      ),
    ).toEqual([]);
  });
});

describe('template areas (12b)', () => {
  it('is one batch over the tables it finds, skipping missing names and empty areas', () => {
    let n = 0;
    const ops = templateAreaOps(
      model,
      [
        { name: 'Sales', color: 'area-3', tables: ['orders', 'nope', 'customers'] },
        { name: 'Ghost', color: 'area-4', tables: ['nope'] },
      ],
      () => `t${String(++n)}`,
    );
    expect(ops.map((op) => (op.op === 'create' ? op.object.name : op.id))).toEqual([
      'Sales',
      ORDERS,
      CUSTOMERS,
    ]);
    expect(ops[0]).toMatchObject({ object: { id: 't1', color: 'area-3', ordinal: 0 } });
  });
});
