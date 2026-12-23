const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export const isDangerousKey = (key: string): boolean => DANGEROUS_KEYS.has(key);
