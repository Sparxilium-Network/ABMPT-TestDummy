// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Name of the non-enumerable property on a click event that holds the original NBT
 * tag of a custom click payload (see attachPayloads in text.ts). Not enumerable, so
 * includeJson output shows only what the server sent.
 */
export const PAYLOAD_NBT = 'payloadNbt';
