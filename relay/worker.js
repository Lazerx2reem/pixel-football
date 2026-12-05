// The Floodlight Fives relay's Worker entry (wrangler.jsonc main): the fetch handler and the
// Room Durable Object class, from relay/room.js with the Workers runtime's own WebSocketPair,
// WebSocketRequestResponsePair, Request, Response and Headers. See room.js for what it does.

import { createRelay } from './room.js';

const relay = createRelay(globalThis);

export default {
  fetch(request, env) { return relay.fetch(request, env); },
};

export class Room extends relay.Room {}
