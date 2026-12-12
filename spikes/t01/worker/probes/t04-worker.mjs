import { DurableObject } from 'cloudflare:workers';

// The local fixture keeps WebSockets owned by one Durable Object across requests.
export class T04SocketFixture extends DurableObject {
  events = [];
  sockets = new Set();
  cursor = 0;

  view(after) {
    return {
      cursor: this.cursor,
      items: this.events.filter((item) => item.location === 'demo-shop' && item.cursor > after),
    };
  }

  fetch(request) {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/snapshot') {
      return Response.json(this.view(0));
    }

    if (request.method === 'POST') {
      if (url.pathname === '/fixture/disconnect') {
        for (const socket of this.sockets) socket.close(4001, 'Fixture interruption');
        this.sockets.clear();
        return Response.json({ cursor: this.cursor });
      }
      if (url.pathname === '/fixture/shop' || url.pathname === '/fixture/resort') {
        const location = url.pathname === '/fixture/shop' ? 'demo-shop' : 'demo-resort';
        this.cursor += 1;
        const event = { cursor: this.cursor, id: `event-${this.cursor}`, location, type: 'READY' };
        this.events.push(event);

        if (location === 'demo-shop') {
          const data = JSON.stringify({ cursor: this.cursor, items: [event] });
          for (const socket of this.sockets) {
            if (socket.readyState === WebSocket.OPEN) socket.send(data);
          }
        }
        return Response.json(event, { status: 201 });
      }
    }

    if (request.method !== 'GET' || url.pathname !== '/realtime') {
      return new Response('Fixture route not found', { status: 404 });
    }
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('WebSocket required', { status: 426 });
    }

    const value = url.searchParams.get('after');
    const after = Number(value);
    if (!value || !/^\d+$/.test(value) || !Number.isSafeInteger(after) || after > this.cursor) {
      return new Response('Invalid cursor', { status: 400 });
    }

    const pair = new WebSocketPair();
    const socket = pair[1];
    socket.accept();
    this.sockets.add(socket);
    const forget = () => this.sockets.delete(socket);
    socket.addEventListener('close', forget, { once: true });
    socket.addEventListener('error', forget, { once: true });
    socket.send(JSON.stringify(this.view(after)));
    return new Response(null, { status: 101, webSocket: pair[0] });
  }
}

export default {
  fetch(request, env) {
    const id = env.WSS_FIXTURE.idFromName('t04-loopback');
    return env.WSS_FIXTURE.get(id).fetch(request);
  },
};
