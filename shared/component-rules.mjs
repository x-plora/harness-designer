const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const nonempty = (value) => typeof value === "string" && value.trim() !== "";
const positive = (value) => typeof value === "number" && Number.isFinite(value) && value > 0;
const nonnegative = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0;

function validSection(section, unit) {
  return unit === "mm2"
    ? positive(section)
    : unit === "awg" &&
        typeof section === "number" &&
        Number.isInteger(section) &&
        section >= -3 &&
        section <= 40;
}

function directProblem(props) {
  if (
    Object.hasOwn(props, "nominalLengthMm") ||
    Object.hasOwn(props, "outerDiameterMm") ||
    Object.hasOwn(props, "conductors") ||
    Object.hasOwn(props, "connector")
  )
    return "mixed";
  if (
    (props.designationPrefix !== undefined && !nonempty(props.designationPrefix)) ||
    (props.fuseStyle !== undefined && !nonempty(props.fuseStyle))
  )
    return "designation";
  if (!Array.isArray(props.nodes) || !props.nodes.length) return "nodes";
  const nodes = new Set();
  for (const node of props.nodes) {
    if (!nonempty(node) || nodes.has(node)) return "node";
    nodes.add(node);
  }
  if (!Array.isArray(props.pins) || !props.pins.length) return "pins";
  const pinIds = new Set();
  for (const pin of props.pins) {
    if (
      !record(pin) ||
      Object.keys(pin).some((key) => key !== "id" && key !== "x" && key !== "y" && key !== "node") ||
      !nonempty(pin.id) ||
      pinIds.has(pin.id) ||
      !nonnegative(pin.x) ||
      !nonnegative(pin.y) ||
      !nonempty(pin.node) ||
      !nodes.has(pin.node)
    )
      return "pin";
    pinIds.add(pin.id);
  }
  if (!Array.isArray(props.fuseSlots)) return "fuseSlots";
  const slotIds = new Set();
  for (const slot of props.fuseSlots) {
    if (
      !record(slot) ||
      Object.keys(slot).some(
        (key) => key !== "id" && key !== "x" && key !== "y" && key !== "from" && key !== "to",
      ) ||
      !nonempty(slot.id) ||
      slotIds.has(slot.id) ||
      !nonnegative(slot.x) ||
      !nonnegative(slot.y) ||
      !nonempty(slot.from) ||
      !nonempty(slot.to) ||
      !nodes.has(slot.from) ||
      !nodes.has(slot.to) ||
      slot.from === slot.to
    )
      return "fuseSlot";
    slotIds.add(slot.id);
  }
  return null;
}

function cableProblem(props) {
  if (Object.hasOwn(props, "connection") || Object.hasOwn(props, "fuseSlots")) return "mixed";
  if (!positive(props.nominalLengthMm) || !positive(props.outerDiameterMm)) return "cable";
  if (!Array.isArray(props.conductors) || !props.conductors.length) return "conductors";
  const ids = new Set();
  for (const conductor of props.conductors) {
    if (
      !record(conductor) ||
      !nonempty(conductor.id) ||
      !/^[A-Za-z0-9]+$/.test(conductor.id) ||
      !nonempty(conductor.color) ||
      !validSection(conductor.section, conductor.sectionUnit) ||
      typeof conductor.func !== "string"
    )
      return "conductor";
    if (ids.has(conductor.id)) return "duplicateConductor";
    ids.add(conductor.id);
  }
  if (props.connector === undefined) return null;
  if (!record(props.connector) || !nonempty(props.connector.componentId) || !record(props.connector.pins))
    return "connector";
  const entries = Object.entries(props.connector.pins);
  if (
    entries.length !== ids.size ||
    !entries.every(([id, pin]) => ids.has(id) && nonempty(pin) && pin === pin.trim()) ||
    new Set(entries.map(([, pin]) => pin)).size !== entries.length
  )
    return "connectorMapping";
  return null;
}

/** Semantic equipment property rule shared by the catalog verifier and the renderer runtime. */
export function equipmentPropertiesProblem(properties) {
  if (!record(properties)) return "properties";
  return properties.connection === "direct" ? directProblem(properties) : cableProblem(properties);
}

export function validEquipmentProperties(properties) {
  return equipmentPropertiesProblem(properties) === null;
}
