function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** JSON serialization with recursively sorted keys and the usual JSON value semantics. */
export function canonicalJson(input) {
  return JSON.stringify(input, (_key, value) =>
    object(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, value[key]]),
        )
      : value,
  );
}

export function hasRevisionRelease(input) {
  return object(input) && object(input.revisionInfo) && Object.hasOwn(input.revisionInfo, "release");
}

/** The digest covers all saved JSON fields except the digest field itself. */
export function revisionChecksumPayload(input) {
  if (!hasRevisionRelease(input) || !object(input.revisionInfo.release)) {
    throw new Error("Missing revision release metadata");
  }
  const release = { ...input.revisionInfo.release };
  delete release.checksum;
  return canonicalJson({ ...input, revisionInfo: { ...input.revisionInfo, release } });
}

export function validRevisionId(id) {
  return typeof id === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(id) && !id.endsWith(".");
}

function nonEmpty(value) {
  return typeof value === "string" && value.length > 0 && value.trim() === value;
}

export function validReleaseMetadata(input) {
  if (!hasRevisionRelease(input) || !object(input.revisionInfo.release)) return false;
  const { projectId, parentId, release } = input.revisionInfo;
  return (
    nonEmpty(projectId) &&
    validRevisionId(release.id) &&
    release.id === input.meta?.revision &&
    (parentId === undefined || (validRevisionId(parentId) && parentId !== release.id)) &&
    nonEmpty(release.author) &&
    typeof release.approvedAt === "string" &&
    Number.isFinite(Date.parse(release.approvedAt)) &&
    new Date(release.approvedAt).toISOString() === release.approvedAt &&
    typeof release.locale === "string" &&
    /^[A-Za-z0-9-]{1,64}$/.test(release.locale) &&
    typeof release.checksum === "string" &&
    /^[a-f0-9]{64}$/.test(release.checksum)
  );
}
