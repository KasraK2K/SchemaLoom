import type { Area, Id, SchemaModel } from '@schemaloom/schema-model';

/**
 * The writes behind the area gestures (docs/phase23/AREA-CARDS.md §3). Each builder returns
 * ONE ops batch, so a gesture is one transaction and one revision in History, and every
 * entity patch carries the version it was rendered from (C7). The server sorts creates
 * before updates before deletes (§8.6 rule 7), so the order here is for the reader.
 *
 * A stub (`restricted`) is never written: the API would refuse it, and the viewer cannot
 * see what they would be moving.
 */
type Objects = SchemaModel['objects'];

export interface NewArea {
  readonly id: Id;
  readonly name: string;
  readonly color: string;
  readonly ordinal: number;
}

export function entityPatchOp(model: { objects: Objects }, entityId: Id, areaId: Id | null) {
  const entity = model.objects.entity[entityId];
  if (entity === undefined || entity.restricted === true || entity.areaId === areaId) return [];
  return [
    {
      op: 'update',
      type: 'entity',
      id: entity.id,
      expectedVersion: entity.version,
      patch: { areaId },
    } as const,
  ];
}

/** `create area` plus `update entity { areaId }` per table. */
export function groupOps(model: { objects: Objects }, entityIds: readonly Id[], area: NewArea) {
  return [
    {
      op: 'create',
      type: 'area',
      object: { ...area, engineProps: {} },
    } as const,
    ...entityIds.flatMap((id) => entityPatchOp(model, id, area.id)),
  ];
}

/** Join a card, or leave every card with `areaId: null`. */
export function moveOps(model: { objects: Objects }, entityIds: readonly Id[], areaId: Id | null) {
  return entityIds.flatMap((id) => entityPatchOp(model, id, areaId));
}

/** `update entity { areaId: null }` per visible member, then `delete area`. */
export function ungroupOps(model: { objects: Objects }, area: Area) {
  const members = Object.values(model.objects.entity).filter((e) => e.areaId === area.id);
  return [
    ...members.flatMap((e) => entityPatchOp(model, e.id, null)),
    { op: 'delete', type: 'area', id: area.id, expectedVersion: area.version } as const,
  ];
}

export function updateAreaOp(area: Area, patch: { name?: string; color?: string }) {
  return {
    op: 'update',
    type: 'area',
    id: area.id,
    expectedVersion: area.version,
    patch,
  } as const;
}

/**
 * What one area gesture changed, so Ctrl/Cmd+Z can put it back. Pure data: the ops are built
 * from the model at undo time (`areaEditOps`), so every patch carries the current version.
 * A grant on an area that Ungroup deleted is not restored; the area comes back unshared.
 */
export interface AreaEdit {
  readonly label: string;
  /** each visible table the gesture moved, with its area before and after */
  readonly tables: readonly {
    readonly id: Id;
    readonly before: Id | null;
    readonly after: Id | null;
  }[];
  /** the area itself; `null` on the side where it did not exist (group creates, ungroup deletes) */
  readonly area?: { readonly before: NewArea | null; readonly after: NewArea | null };
}

export type EditSide = 'before' | 'after';

export const areaSnapshot = (area: Area): NewArea => ({
  id: area.id,
  name: area.name,
  color: area.color,
  ordinal: area.ordinal,
});

/** ONE batch that brings the model to `side` of `edit`: create, update and delete as needed. */
export function areaEditOps(model: { objects: Objects }, edit: AreaEdit, side: EditSide) {
  const target = edit.area?.[side] ?? null;
  const areaId = edit.area?.before?.id ?? edit.area?.after?.id;
  const current = areaId === undefined ? undefined : model.objects.area[areaId];
  const ops: unknown[] = [];
  if (target !== null && current === undefined)
    ops.push({ op: 'create', type: 'area', object: { ...target, engineProps: {} } } as const);
  if (target !== null && current !== undefined) {
    const patch = {
      ...(current.name === target.name ? {} : { name: target.name }),
      ...(current.color === target.color ? {} : { color: target.color }),
    };
    if (Object.keys(patch).length > 0) ops.push(updateAreaOp(current, patch));
  }
  ops.push(...edit.tables.flatMap((t) => entityPatchOp(model, t.id, t[side])));
  if (edit.area !== undefined && target === null && current !== undefined)
    ops.push({
      op: 'delete',
      type: 'area',
      id: current.id,
      expectedVersion: current.version,
    } as const);
  return ops;
}

export const nextOrdinal = (areas: readonly Area[]): number =>
  areas.reduce((max, a) => Math.max(max, a.ordinal + 1), 0);

/**
 * Phase 12b — a template's areas as ONE batch over the freshly imported model: `groupOps`
 * per area, matched by table name. A name that isn't there is skipped, and so is an area
 * left with no table (an empty card has nothing to draw around).
 */
export function templateAreaOps(
  model: { objects: Objects },
  areas: readonly { name: string; color: string; tables: readonly string[] }[],
  newId: () => Id = () => crypto.randomUUID(),
) {
  const byName = new Map(Object.values(model.objects.entity).map((e) => [e.name, e.id]));
  return areas.flatMap((area, ordinal) => {
    const ids = area.tables.flatMap((name) => byName.get(name) ?? []);
    if (ids.length === 0) return [];
    return groupOps(model, ids, { id: newId(), name: area.name, color: area.color, ordinal });
  });
}
