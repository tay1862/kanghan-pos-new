const events = Object.freeze([
  { cursor: 1, id: 'event-1', location: 'demo-shop', type: 'ORDER_ACCEPTED' },
  { cursor: 2, id: 'event-2', location: 'demo-shop', type: 'READY' },
  { cursor: 3, id: 'event-3', location: 'demo-resort', type: 'READY' },
  { cursor: 4, id: 'event-4', location: 'demo-shop', type: 'READY' },
]);

// Fixed public synthetic fixtures only. Not the production socket or auth.
export default {
  fetch(request) {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('WebSocket required', { status: 426 });
    }
    const pair = new WebSocketPair();
    pair[1].accept();
    pair[1].addEventListener('message', (event) => {
      let message;
      try { message = JSON.parse(event.data); }
      catch { pair[1].close(1008, 'Invalid event request'); return; }
      if (!message || !Number.isSafeInteger(message.after) || message.after < 0 || !Number.isSafeInteger(message.upTo)) {
        pair[1].close(1008, 'Invalid cursor');
        return;
      }
      pair[1].send(JSON.stringify(events.filter(item =>
        item.location === 'demo-shop' && item.cursor > message.after && item.cursor <= message.upTo)));
    });
    return new Response(null, { status: 101, webSocket: pair[0] });
  },
};
