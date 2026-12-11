import type { JoseKey } from "@atproto/jwk-jose";

/**
 * Seconds subtracted from the "iat" claim of the JWTs signed with our OAuth
 * client key (the private_key_jwt client assertion).
 *
 * The library sets iat to the current second, and some authorization servers
 * (e.g. self-hosted PDS such as eurosky.social) reject any iat that is ahead of
 * their own clock, without tolerance. A server running a fraction of a second
 * late then rejects the assertion with:
 *   "iat" claim timestamp check failed (it should be in the past)
 * Backdating a few seconds absorbs that drift; exp (now + 60 s) is untouched,
 * and servers accept assertions up to one minute old.
 */
export const CLIENT_ASSERTION_IAT_BACKDATE_SECONDS = 5;

/**
 * Makes every JWT signed by this key carry an iat a few seconds in the past.
 * The key is only used for client assertions (DPoP proofs use their own keys).
 */
export function backdateIssuedAt<K extends JoseKey>(
  key: K,
  seconds: number = CLIENT_ASSERTION_IAT_BACKDATE_SECONDS,
): K {
  const sign = key.createJwt.bind(key);
  key.createJwt = (header, payload) =>
    sign(
      header,
      typeof payload.iat === "number"
        ? { ...payload, iat: payload.iat - seconds }
        : payload,
    );
  return key;
}
