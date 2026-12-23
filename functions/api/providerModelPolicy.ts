export const PROVIDER_MODEL_ID_PATTERN = /^[\w./:@-]{1,200}$/;
const RETIRED_MODEL_PATTERN = new RegExp(["g", "pt"].join(""), "i");

/** Model IDs from the retired vendor family are never allowed at runtime. */
export function isBannedProviderModelId(value: unknown): boolean {
  return typeof value === "string" && RETIRED_MODEL_PATTERN.test(value);
}

/** One shared model-ID grammar for the chat proxy, catalog proxy and provider payloads. */
export function isValidProviderModelId(value: unknown): value is string {
  return typeof value === "string" &&
    PROVIDER_MODEL_ID_PATTERN.test(value) &&
    !isBannedProviderModelId(value);
}
