export type EquipmentPropertiesProblem =
  | "properties"
  | "mixed"
  | "designation"
  | "nodes"
  | "node"
  | "pins"
  | "pin"
  | "fuseSlots"
  | "fuseSlot"
  | "cable"
  | "conductors"
  | "conductor"
  | "duplicateConductor"
  | "connector"
  | "connectorMapping";

export function equipmentPropertiesProblem(properties: unknown): EquipmentPropertiesProblem | null;
export function validEquipmentProperties(properties: unknown): boolean;
